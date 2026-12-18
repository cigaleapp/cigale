/**
 * @import { ExifFieldKey } from '#lib/exiffields.js';
 */
import * as dates from 'date-fns';

import { processExifData, setExifFields } from '#lib/exif.js';
import { databaseHandle, tables } from '#lib/idb.svelte.js';
import {
	errorMessageImageTooLarge,
	imageId,
	resizeToMaxSize,
	storeImageBytes,
} from '#lib/images.js';
import { imageLimits } from '#lib/neural/images.js';
import { newObservation } from '#lib/observations.js';
import {
	isRawImage,
	processRawMetadata,
	RAW_IMAGE_FILE_EXTENSIONS,
	RAW_IMAGE_MEDIA_TYPES,
	transcodeRawPhotoToJPEG,
} from '#lib/raw.js';
import { processSidecars } from '#lib/sidecars.js';
import { toasts } from '#lib/toasts.svelte.js';
import { uiState } from '#lib/uistate.svelte.js';

export const ACCEPTED_IMPORT_TYPES = [
	'image/jpeg',
	'image/png',
	'image/tiff',
	...RAW_IMAGE_MEDIA_TYPES,
	...RAW_IMAGE_FILE_EXTENSIONS,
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

	let originalBytes = await file.arrayBuffer();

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
	}

	const [[width, height], resizedBytes] = await resizeToMaxSize({ source: transcoded });

	const actualFilename = await storeImageBytes({
		id: fileId,
		resizedBytes,
		originalBytes,
		contentType: transcoded.type,
		filename: transcoded.name,
		width,
		height,
	});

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

	await tables.Observation.add(newObservation({ image }, uiState.currentSession));

	// We have to remove the file from the processing files list once the Image database object has been created
	uiState.processing.removeFile(fileId);

	// Process sidecars first since they can create new images!
	// If we do EXIF extraction first, images created via sidecars processing won't get their EXIF-infered metadata
	await processSidecars({
		db: databaseHandle(),
		sessionId: uiState.currentSession.id,
		cropMetadataId: uiState.cropMetadataId,
		file: original,
		fileId: fileId,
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
