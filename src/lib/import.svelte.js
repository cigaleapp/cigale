/**
 * @import { DimensionsInput } from '#lib/database.js';
 * @import { ExifFieldKey } from '#lib/exiffields.js';
 */
import * as dates from 'date-fns';

import { toRelativeCoords } from '#lib/BoundingBoxes.svelte.js';
import { processExifData } from '#lib/exif.js';
import { databaseHandle, tables } from '#lib/idb.svelte.js';
import {
	errorMessageImageTooLarge,
	imageId,
	resizeToMaxSize,
	storeImageBytes,
} from '#lib/images.js';
import { toasts } from '#lib/toasts.svelte.js';
import { uiState } from '#lib/uistate.svelte.js';

import { setExifFields } from './exif.js';
import { imageLimits } from './inference_utils.js';
import { serializeMetadataValues } from './metadata/index.js';
import { newObservation } from './observations.js';
import {
	isRawImage,
	processRawMetadata,
	RAW_IMAGE_FILE_EXTENSIONS,
	RAW_IMAGE_MEDIA_TYPES,
	transcodeRawPhotoToJPEG,
} from './raw.js';
import { NeuralBoundingBoxInference } from './schemas/neural.js';
import { ACCEPTED_SIDECAR_TYPES, processSidecars } from './sidecars.js';
import { binaryStorage } from './storage/index.js';

export const ACCEPTED_IMPORT_TYPES = [
	'image/jpeg',
	'application/zip',
	'image/png',
	'image/tiff',
	...RAW_IMAGE_MEDIA_TYPES,
	...RAW_IMAGE_FILE_EXTENSIONS,
	// Sidecar files
	...ACCEPTED_SIDECAR_TYPES,
];

/**
 * @param {object} param0
 * @param {File} param0.file
 * @param {string} param0.id new, free ImageFile id to use
 * @param {File[]} param0.sidecars
 * @param {{[K in ExifFieldKey]?: string | number | Array<[number, number]>}} [param0.extraExif] additional exif fields, to be processed as if they were on the photo file
 */
export async function processImageFile({ file, id: fileId, sidecars, extraExif }) {
	if (!uiState.currentProtocol) {
		toasts.error(null, 'Aucun protocole sélectionné');
		return;
	}

	if (!uiState.currentSession) {
		toasts.error(null, 'Aucun session active');
		return;
	}

	console.debug('[debug] initialize storage');
	await binaryStorage.resolvePath({
		area: 'ImageFile',
		sessionId: uiState.currentSession.id,
		name: file.name,
	});
	console.debug('[debug] storage initialized');

	let originalBytes = await file.arrayBuffer();
	console.debug('[debug] import bytes', file.name, originalBytes.byteLength);

	if (originalBytes.byteLength > imageLimits.maxMemoryUsageInMB * Math.pow(2, 20)) {
		toasts.error(null, errorMessageImageTooLarge());
		return;
	}

	let original = file;
	let transcoded = file;
	/** @type {import('libraw-wasm').Metadata | undefined} */
	let rawMetadata = undefined;

	if (isRawImage(file)) {
		const transcoding = await transcodeRawPhotoToJPEG(originalBytes);
		originalBytes = transcoding.bytes;
		rawMetadata = transcoding.metadata;
		transcoded = new File([originalBytes], `${file.name}.jpeg`, {
			type: 'image/jpeg',
		});
	}

	if (transcoded.type === 'image/jpeg') {
		originalBytes = setExifFields(originalBytes, { Orientation: 1 }).buffer;
		transcoded = new File([originalBytes], transcoded.name, { type: transcoded.type });
		console.debug('[debug] exif rewritten', originalBytes.byteLength);
	}

	console.debug('[debug] before resize', transcoded.type, transcoded.size);
	const [[width, height], resizedBytes] = await resizeToMaxSize({ source: transcoded });
	console.debug('[debug] after resize', width, height, resizedBytes.byteLength);

	const actualFilename = await storeImageBytes({
		id: fileId,
		resizedBytes,
		originalBytes,
		contentType: transcoded.type,
		filename: transcoded.name,
		width,
		height,
	});
	console.debug('[debug] after store', actualFilename);

	const image = await tables.Image.set({
		id: imageId(fileId, 0),
		sessionId: uiState.currentSession.id,
		filename: actualFilename,
		addedAt: dates.formatISO(Date.now()),
		contentType: transcoded.type,
		dimensions: { width, height },
		fileId: fileId,
		metadata: {},
	});

	await tables.Observation.add(newObservation(image, uiState.currentSession));

	// We have to remove the file from the processing files list once the Image database object has been created
	uiState.processing.removeFile(fileId);

	// Process sidecars first since they can create new images!
	// If we do EXIF extraction first, images created via sidecars processing won't get their EXIF-infered metadata
	await processSidecars({
		db: databaseHandle(),
		sessionId: uiState.currentSession.id,
		cropMetadataId: uiState.cropMetadataId,
		file: original,
		imageFileId: fileId,
		sidecars,
	}).catch((e) => {
		console.error(e);
		toasts.error(
			null,
			`Erreur lors du traitement du/des fichiers annexes associés à ${original.name}`
		);
	});

	if (rawMetadata) {
		await processRawMetadata(uiState.currentSession.id, fileId, rawMetadata).catch((e) => {
			console.error(e);
			toasts.error(
				null,
				`Erreur lors de l'extraction des métadonnées du fichier RAW ${original.name}`
			);
		});
	}

	await processExifData({
		sessionId: uiState.currentSession.id,
		imageFileId: fileId,
		imageBytes: originalBytes,
		file: original,
		extra: extraExif ?? {},
	}).catch((error) => {
		console.error(error);
		toasts.error(
			null,
			`Erreur lors de l'extraction des métadonnées EXIF pour ${original.name}`
		);
	});
}

/**
 * @param {import('swarpc').SwarpcClient<typeof import('#worker//procedures.js').PROCEDURES>} swarpc
 * @param {undefined | Map<string, import("swarpc").CancelablePromise["cancel"]>} cancellers
 * @param {string} fileId
 * @returns {Promise<void>}
 */
export async function inferBoundingBoxes(swarpc, cancellers, fileId) {
	if (!uiState.currentProtocol) {
		toasts.error(null, 'Aucun protocole sélectionné');
		return;
	}

	const inferenceSettings = $state.snapshot(uiState.selectedCropModelSettings);

	if (!inferenceSettings) {
		console.warn(
			`Not infering bounding box for ${fileId} since there's no selected crop model settings`
		);
		return;
	}

	if (!NeuralBoundingBoxInference.pick('input', 'output').allows(inferenceSettings)) {
		throw new Error(`Invalid neural bounding box config, `, {
			cause: NeuralBoundingBoxInference.pick('input', 'output')(inferenceSettings),
		});
	}

	const image = await tables.Image.get(imageId(fileId, 0));
	if (!image) {
		throw new Error(`Image ${fileId} not found in database`);
	}
	if (!image.fileId) {
		throw new Error(`Image ${fileId} has no associated ImageFile in database`);
	}

	const inference = swarpc.inferBoundingBoxes.cancelable({
		fileId: image.fileId,
		taskSettings: inferenceSettings,
	});

	cancellers?.set(image.fileId, inference.cancel);

	const { boxes, scores } = await inference.request.catch((error) => {
		if (/(maxMemoryUsageInMB|maxResolutionInMP) limit exceeded/.test(error?.toString())) {
			return Promise.reject(new Error(errorMessageImageTooLarge()));
		}

		return Promise.reject(error);
	});

	let [firstBoundingBox] = boxes;
	let [firstScore] = scores;

	if (!firstBoundingBox || !firstScore) {
		await tables.Image.update(image.id, 'boundingBoxesAnalyzed', true);
		return;
	}

	/**
	 * @param {[number, number, number, number]} param0
	 */
	const toCropBox = ([x, y, w, h]) =>
		inferenceSettings.output?.normalized
			? { x, y, w, h }
			: toRelativeCoords(inferenceSettings.input)({ x, y, w, h });

	for (let i = 0; i < boxes.length; i++) {
		const serializedBox = JSON.stringify(toCropBox(boxes[i]));

		await tables.Image.set({
			...image,
			id: imageId(image.fileId, i),
			addedAt: dates.formatISO(i === 0 ? image.addedAt : Date.now()),
			boundingBoxesAnalyzed: true,
			metadata: {
				...serializeMetadataValues(image.metadata),
				[uiState.cropMetadataId]: {
					value: serializedBox,
					confidence: scores[i],
					confidences: { [serializedBox]: scores[i] },
					manuallyModified: false,
				},
			},
		});
	}
}
