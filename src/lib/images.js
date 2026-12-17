import { ulid } from 'ulid';

import { toTopLeftCoords } from '#lib/boundingboxes.js';
import { errorMessage, humanFormatName } from '#lib/i18n.js';
import * as idb from '#lib/idb.svelte.js';
import { tables } from '#lib/idb.svelte.js';
import { imageLimits } from '#lib/neural/images.js';
import { removeFromObservation } from '#lib/observations.js';
import { RAW_IMAGE_MEDIA_TYPES } from '#lib/raw.js';
import {
	accessBytes,
	accessImages,
	createBytes,
	deleteObjectWithBytes,
} from '#lib/storage/utils.js';
import { uiState } from '#lib/uistate.svelte.js';
import { clamp, throwError } from '#lib/utils.js';

/**
 * @import { Image, Protocol } from './database.js';
 * @import { IDBTransactionWithAtLeast } from './idb.svelte';
 * @import * as DB from './database.js';
 */

/**
 * Used for tests
 * @param {string} id
 * @param {string} fileId
 * @returns {DB.Image}
 */
const sampleImage = (id, fileId) => ({
	_table: 'Image',
	id,
	fileId,
	sessionId: 'testing',
	addedAt: new Date(667),
	dimensions: { width: 100, height: 100, aspectRatio: 1 },
	filename: 'gurt: syubau.jpeg',
	boundingBoxesAnalyzed: false,
	contentType: 'image/jpeg',
	metadata: {},
	metadataErrors: {},
});

/**
 * Retourne un id d'image
 * @example "01ARZ3NDEKTSV4RRFFQ69G5FAV_000001"
 * @param {string} fileId
 * @param {number} subindex
 */
export function imageId(fileId, subindex = 0) {
	return `${fileId}_${subindex.toString().padStart(6, '0')}`;
}

/**
 * Retourne un id d'un ImageFile
 * @example "01ARZ3NDEKTSV4RRFFQ69G5FAV"
 */
export function imageFileId() {
	return ulid();
}

if (import.meta.vitest) {
	const { test, expect } = import.meta.vitest;
	test('imageId', () => {
		const id = imageFileId();
		expect(imageId(id)).toBe(id + '_000000');
		expect(imageId(id, 2)).toBe(id + '_000002');
		expect(imageId(id, 1234567)).toBe(id + '_1234567');
	});
}

/**
 * @param {string} id
 */
function isValidImageId(id) {
	return /^[0-9A-Z]{26}_\d+$/.test(id);
}

if (import.meta.vitest) {
	const { test, expect, describe } = import.meta.vitest;
	describe('isValidImageId', () => {
		test('imageId() generates a valid ID', () => {
			expect(isValidImageId(imageId(imageFileId(), 0))).toBe(true);
		});
		test('imageFileId() is not a valid image ID by itself', () => {
			expect(isValidImageId(imageFileId())).toBe(false);
		});
	});
}

/**
 * @param {string} id
 */
function invalidImageIdError(id) {
	return new Error(
		`Identifiant d'image invalide (le format correct est aaaaaaaaaaaaaaaaaaaaaaaaaa_nnnnnn) : ${id}`
	);
}

/**
 * Retourne l'id d'un objet ImageFile associé à l'objet Image
 * @template {string|undefined} T
 * @param {T} id
 * @returns {T}
 */
export function imageIdToFileId(id) {
	if (id === undefined) return id;

	if (!isValidImageId(id)) {
		throw invalidImageIdError(id);
	}
	// @ts-expect-error
	return id?.replace(/(_\d+)+$/, '');
}

if (import.meta.vitest) {
	const { test, expect } = import.meta.vitest;
	test('imageIdToFileId', () => {
		const id = '0001KVE9TGKVKZ3GG307YQ70CZ';
		expect(imageIdToFileId(`${id}_000000`)).toBe(id);
		expect(imageIdToFileId(`${id}_1234567`)).toBe(id);
		expect(() => imageIdToFileId(`${id}_${id}_123456`)).toThrowErrorMatchingInlineSnapshot(
			`[Error: Identifiant d'image invalide (le format correct est aaaaaaaaaaaaaaaaaaaaaaaaaa_nnnnnn) : 0001KVE9TGKVKZ3GG307YQ70CZ_0001KVE9TGKVKZ3GG307YQ70CZ_123456]`
		);
		expect(imageIdToFileId(undefined)).toBeUndefined();
		expect(() => imageIdToFileId('000001')).toThrowErrorMatchingInlineSnapshot(
			`[Error: Identifiant d'image invalide (le format correct est aaaaaaaaaaaaaaaaaaaaaaaaaa_nnnnnn) : 000001]`
		);
	});
}

/**
 * @param {Protocol|undefined} protocol
 * @param {string|null} fileId
 */
export function mediaIsAnalyzed(protocol, fileId) {
	if (!protocol) return false;
	if (!fileId) return false;
	if (uiState.erroredMedia.has(fileId)) return true;
	return (
		tables.Image.state.some((img) => img.fileId === fileId && img.boundingBoxesAnalyzed) ||
		tables.Sound.state.some((snd) => snd.fileId === fileId && snd.boundingBoxesAnalyzed)
	);
}

/**
 * @param {DB.Image|DB.Sound} image
 */
export function mediaIsClassified(media) {
	const metadataIds = uiState.enabledClassificationMetadata.map((metadata) => metadata.id);

	if (metadataIds.length === 0) {
		return false;
	}

	return metadataIds.every(
		(metadataId) =>
			media.metadata[metadataId] ||
			media.metadataErrors?.[metadataId]?.length ||
			uiState.erroredMedia.has(media.id)
	);
}

/**
 * @param {DB.Image|DB.Sound} image
 */
export function mediaBufferWasSaved(image) {
	return Boolean(image.fileId || uiState.erroredMedia.has(image.id));
}

/**
 *
 * @param {string} id ImageFile ID
 * @param {IDBTransactionWithAtLeast<["Image", "ImageFile", "ImagePreviewFile"]>} [tx]
 * @param {boolean} [notFoundOk=true]
 */
export async function deleteImageOrAudioFile(id, tx, notFoundOk = true) {
	const table = (await idb.get('ImageFile', id)) ? 'ImageFile' : 'AudioFile';

	await idb.openTransaction(
		['Image', 'Sound', 'ImageFile', 'AudioFile', 'ImagePreviewFile', 'Observation'],
		{ tx, session: uiState.currentSession?.id },
		async (tx) => {
			try {
				const imagesOfFile = await tx.objectStore('Image').index('fileId').getAll(id);
				const soundsOfFile = await tx.objectStore('Sound').index('fileId').getAll(id);

				for (const image of imagesOfFile) {
					tx.objectStore('Image').delete(image.id);

					const observations = await tx
						.objectStore('Observation')
						.index('images')
						.getAll(image.id);

					for (const obs of observations) {
						await removeFromObservation({
							tx,
							observation: obs.id,
							images: [image.id],
						});
					}
				}

				for (const sound of soundsOfFile) {
					tx.objectStore('Sound').delete(sound.id);

					const observations = await tx
						.objectStore('Observation')
						.index('sounds')
						.getAll(sound.id);

					for (const obs of observations) {
						await removeFromObservation({
							tx,
							observation: obs.id,
							sounds: [sound.id],
						});
					}
				}
			} catch (error) {
				if (!notFoundOk) return Promise.reject(error);
			}
		}
	);

	await deleteObjectWithBytes(idb.databaseHandle(), table, id);
	if (table === 'ImageFile') {
		await deleteObjectWithBytes(idb.databaseHandle(), 'ImagePreviewFile', id);
	}

	uiState.erroredMedia.delete(id);
	uiState.loadingMedia.delete(id);
	uiState.queuedImages.delete(id);
	if (uiState.imageOpenedInCropper === id) {
		uiState.imageOpenedInCropper = '';
	}

	const previewURL = uiState.getPreviewURL(id);
	if (previewURL) {
		URL.revokeObjectURL(previewURL);
		uiState.previewURLs.delete(id);
	}
}

// TODO: increase perf: this function calls deleteImageOrAudioFile, which in turn lists itself all images/sounds of the file to clean up, theres surely a simpler way to do all of this.

/**
 * Delete an image and clean up dangling image files afterwards
 * @param {string} id Image ID
 * @param {IDBTransactionWithAtLeast<["Image", "ImageFile", "ImagePreviewFile"]>} [tx]
 * @param {boolean} [notFoundOk=true]
 */
export async function deleteImageOrSound(id, tx, notFoundOk = true) {
	await idb.openTransaction(
		['Image', 'ImageFile', 'ImagePreviewFile', 'Observation', 'Sound', 'AudioFile'],
		{ tx, session: uiState.currentSessionId },
		async (tx) => {
			try {
				await tx
					.objectStore('Image')
					.delete(id)
					.catch(() => {});

				await tx
					.objectStore('Sound')
					.delete(id)
					.catch(() => {});

				const otherImages = await tx
					.objectStore('Image')
					.index('fileId')
					.count(imageIdToFileId(id));

				const otherSounds = await tx
					.objectStore('Sound')
					.index('fileId')
					.count(imageIdToFileId(id));

				if (otherImages === 0) {
					console.debug(
						`Deleting image ${id}: image file ${imageIdToFileId(id)} is now empty, deleting it too`
					);
					await deleteImageOrAudioFile(imageIdToFileId(id), tx, notFoundOk);
				}

				if (otherSounds === 0) {
					console.debug(
						`Deleting sound ${id}: audio file ${imageIdToFileId(id)} is now empty, deleting it too`
					);
					await deleteImageOrAudioFile(imageIdToFileId(id), tx, notFoundOk);
				}

				const imageObservations = await tx
					.objectStore('Observation')
					.index('images')
					.getAll(id);

				for (const observation of imageObservations) {
					await removeFromObservation({
						tx,
						observation: observation.id,
						images: [id],
					});
				}

				const soundObservations = await tx
					.objectStore('Observation')
					.index('sounds')
					.getAll(id);

				for (const observation of soundObservations) {
					await removeFromObservation({
						tx,
						observation: observation.id,
						sounds: [id],
					});
				}
			} catch (e) {
				if (notFoundOk) return;
				throw e;
			}
		}
	);
}

/**
 *
 * @param {object} param0
 * @param {string} param0.id id of the ImageFile to create
 * @param {ArrayBuffer} param0.originalBytes the image data
 * @param {ArrayBuffer} param0.resizedBytes resized image data
 * @param {string} param0.contentType the content type of the image
 * @param {string} param0.filename the filename of the image
 * @param {number} param0.width the width of the image
 * @param {number} param0.height the height of the image
 * @param {IDBTransactionWithAtLeast<['Image', 'ImageFile', 'ImagePreviewFile']>} [param0.tx] transaction to use
 * @param {string} [param0.sessionId] session ID to associate the image with
 * @returns the actual filename used (can differ from the one given due to duplicates handling)
 */
export async function storeImageBytes({
	id,
	sessionId: sessionIdOverride,
	originalBytes,
	resizedBytes,
	contentType,
	filename,
	width,
	height,
	tx,
}) {
	const sessionId =
		sessionIdOverride ?? uiState.currentSessionId ?? throwError('No current session');

	const file = await createBytes('ImageFile', {
		filename,
		sessionId,
		bytes: originalBytes,
		type: contentType,
	});

	const previewfile = await createBytes('ImagePreviewFile', {
		filename,
		sessionId,
		bytes: resizedBytes,
		type: contentType,
	});

	await idb.openTransaction(['ImageFile', 'ImagePreviewFile'], { tx }, async (tx) => {
		await tx.objectStore('ImageFile').put({
			id,
			contentType,
			dimensions: { width, height },
			...file,
		});
		await tx.objectStore('ImagePreviewFile').put({
			id,
			contentType,
			dimensions: { width, height },
			...previewfile,
		});
		const preview = new Blob([resizedBytes], { type: contentType });
		uiState.setPreviewURL(id, URL.createObjectURL(preview));
	});

	return file.filename;
}

/**
 * Loads a imageFileId preview into uiState.previewURLs
 * @param {string} id
 * @param {'global' | 'session'} [scope] whether to load into global or session preview URLs
 */
export async function loadPreviewImage(id, scope = 'session') {
	const file = await idb.get('ImagePreviewFile', id);
	if (file) {
		console.debug(`loading preview image ${id}`, file);
		const bytes = await accessBytes('ImagePreviewFile', file);
		const blob = new Blob([bytes], { type: file.contentType });
		uiState.setPreviewURL(id, URL.createObjectURL(blob), scope === 'global');
		return;
	} else {
		const file = await idb.get('AudioFile', id);
		if (!file) return;
		console.debug('loading preview img for ', file);
		const bytes = await accessImages('AudioFile', file, 'preview');
		console.debug('loading preview img bytes is ', bytes);
		const blob = new Blob([bytes], { type: 'image/png' });
		uiState.setPreviewURL(id, URL.createObjectURL(blob), scope === 'global');
	}
}

// ATTENTION: Changer aussi dans la validation des définitions de protocoles (Ctrl-F pour 1024 dans tout le projet pour être sûr·e de rien louper) si jamais on change ça
const MAXWIDTH = 1024;
/**
 * @param {object} param0
 * @param {number} param0.width
 * @param {number} param0.height
 */
const MAXHEIGHT = ({ width, height }) => Math.round((MAXWIDTH * height) / width);

const ALWAYS_SUPPORTED_TYPES = ['image/jpeg', 'image/png'];
const SUPPORT_PLANNED_TYPES = [...RAW_IMAGE_MEDIA_TYPES];

export function errorMessageImageTooLarge() {
	return `L'image est trop grande pour être traitée. Elle doit faire moins de ${imageLimits.maxResolutionInMP} Megapixels et ${imageLimits.maxMemoryUsageInMB} Mo`;
}

/**
 * Resize an image to fit within the given dimensions
 * @param {object} param0
 * @param {Blob} param0.source
 * @param {number} [param0.maxWidth] MAXWIDTH by default
 * @param {number} [param0.maxHeight] keep aspect ratio if not given
 * @returns {Promise<[[number, number], ArrayBuffer]>} [[original width, original height], resized image data]
 */
export async function resizeToMaxSize({ source, maxWidth = MAXWIDTH, maxHeight }) {
	// For some reason top-level import fails
	const { resize } = await import('pica-gpu');
	const originalImage = await createImageBitmap(source).catch((error) => {
		throw new Error(
			ALWAYS_SUPPORTED_TYPES.includes(source.type)
				? errorMessage(error)
				: SUPPORT_PLANNED_TYPES.includes(source.type)
					? `Les fichiers ${humanFormatName(source.type)} ne sont pas encore supportés`
					: `Le format de fichier ${humanFormatName(source.type)} n'est pas supporté`
		);
	});
	const { width, height } = originalImage;

	maxHeight ??= Math.round((maxWidth * height) / width);

	if (width * height > imageLimits.maxResolutionInMP * 1e6) {
		throw new Error(errorMessageImageTooLarge());
	}

	// If we're on the UI thread, we have access to document canvases and we can use pica-gpu

	if ('document' in self) {
		const originalCanvas = document.createElement('canvas');
		originalCanvas.width = width;
		originalCanvas.height = height;
		originalCanvas.getContext('2d')?.drawImage(originalImage, 0, 0);

		const resizedCanvas = document.createElement('canvas');
		resizedCanvas.width = maxWidth;
		resizedCanvas.height = maxHeight;
		resize(originalCanvas, resizedCanvas, {
			targetWidth: maxWidth,
			targetHeight: maxHeight,
			filter: 'mks2013',
		});
		return new Promise((resolve) => {
			resizedCanvas.toBlob((blob) => {
				if (!blob) throw new Error('Failed to resize image');
				blob.arrayBuffer().then((buf) => resolve([[width, height], buf]));
			}, source.type);
		});
	}

	const original = new OffscreenCanvas(width, height);
	original.getContext('2d')?.putImageData(originalImage, 0, 0);

	const resized = new OffscreenCanvas(maxWidth, maxHeight);
	const ctx = resized.getContext('2d');
	if (!ctx) throw new Error('Couldnt create 2D context on target canvas');

	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(original, 0, 0, resized.width, resized.height);

	const blob = await resized.convertToBlob({ type: 'image/png' });

	return [[width, height], await blob.arrayBuffer()];
}

/**
 *
 * @param {string} fileId
 * @param {(DB.Image | DB.Sound)[]} [medias] look for medias in this array instead of the database
 * @returns {(DB.Image|DB.Sound)[]}
 */
export function mediasOfFile(fileId, medias = undefined) {
	return (medias ?? [...tables.Image.state, ...tables.Sound.state]).filter(
		(img) => img.fileId === fileId
	);
}

if (import.meta.vitest) {
	const { _tablesState } = await import('./idb.svelte');
	const { test, expect } = import.meta.vitest;

	test('imagesOfImageFile', () => {
		const images = [sampleImage('1', '1'), sampleImage('2', '1'), sampleImage('3', '2')];
		const [img1, img2] = images;

		_tablesState.Sound = [];

		expect(mediasOfFile('1', images)).toEqual([img1, img2]);

		_tablesState.Image = [];
		expect(mediasOfFile('1')).toEqual([]);

		_tablesState.Image = images;
		expect(mediasOfFile('1')).toEqual([img1, img2]);
	});
}

/**
 * @param {string} imageId
 * @returns {{ fileId: string; subindex: number|null }}
 */
export function parseImageId(imageId) {
	if (!isValidImageId(imageId) && !isValidImageId(`${imageId}_000000`)) {
		throw invalidImageIdError(imageId);
	}

	const [fileId, subindex] = imageId.split('_', 2);
	const subindexNumber = Number.parseInt(subindex, 10);
	return {
		fileId,
		subindex: Number.isNaN(subindexNumber) ? null : subindexNumber,
	};
}

if (import.meta.vitest) {
	const { test, expect, describe } = import.meta.vitest;
	describe('parseImageId', () => {
		test('parses regular IDs', () => {
			const id = '0001KVE9TGKVKZ3GG307YQ70CZ';
			expect(parseImageId(`${id}_000000`)).toEqual({ fileId: id, subindex: 0 });
			expect(parseImageId(`${id}_1234567`)).toEqual({ fileId: id, subindex: 1234567 });
		});
		test('parses ImageFile IDs', () => {
			const id = '0001KVE9TGKVKZ3GG307YQ70CZ';
			expect(parseImageId(id)).toEqual({ fileId: id, subindex: null });
		});
		test('throws on malformed IDs', () => {
			expect(() => parseImageId('coming in hot!!!')).toThrowErrorMatchingInlineSnapshot(
				`[Error: Identifiant d'image invalide (le format correct est aaaaaaaaaaaaaaaaaaaaaaaaaa_nnnnnn) : coming in hot!!!]`
			);
		});

		test('roundtrip', () => {
			const id = imageFileId();
			expect(parseImageId(imageId(id, 1234567))).toStrictEqual({
				fileId: id,
				subindex: 1234567,
			});
		});
	});
}

/**
 * @param {ArrayBuffer} bytes image bytes
 * @param {string} contentType content type of the image
 * @param {import('./schemas/metadata.js').RuntimeValue<'boundingbox'>} centeredBoundingBox
 * @param {string} [padding] padding to add around the bounding box when cropping images. string of the form "npx" or "n%"
 * @returns {Promise<{ cropped: ArrayBuffer, original: ArrayBuffer }>}
 */
export async function cropImage(bytes, contentType, centeredBoundingBox, padding = '0px') {
	const bitmap = await createImageBitmap(new Blob([bytes], { type: contentType }));

	const { x, y, width, height } = parseCropPadding(padding).apply(bitmap, centeredBoundingBox);

	try {
		const croppedBitmap = await createImageBitmap(bitmap, x, y, width, height);

		const canvas = new OffscreenCanvas(croppedBitmap.width, croppedBitmap.height);
		canvas.getContext('2d')?.drawImage(croppedBitmap, 0, 0);
		const croppedBytes = await canvas
			.convertToBlob({
				type: ['image/png', 'image/jpeg'].includes(contentType) ? contentType : 'image/png',
			})
			.then((blob) => blob.arrayBuffer());

		// @ts-ignore
		return { cropped: croppedBytes, original: bytes };
	} catch (error) {
		throw new Error(
			`Couldn't crop with ${JSON.stringify({ centeredBoundingBox, padding })}: ${error}`,
			{
				cause: error,
			}
		);
	} finally {
		bitmap.close();
	}
}

/**
 *
 * @param {string} padding
 * @returns {{ withUnit: string, unitless: number, unit: 'px' | '%', inPixels: (basis: number) => number, apply: (dimensions: {width: number, height: number}, cropbox: import('./boundingboxes.js').CenteredBoundingBox) => import('./boundingboxes.js').TopLeftBoundingBox}}
 */
export function parseCropPadding(padding) {
	const match = padding.match(/(\d+)(px|%)/);
	if (!match) throw new Error(`Invalid crop padding: ${padding}`);
	const [value, unit] = [Number.parseInt(match[1], 10), /** @type {'%'|'px'} */ (match[2])];
	return {
		withUnit: padding,
		unitless: value,
		unit,
		inPixels: (axis) => (unit === 'px' ? value : Math.round((axis * value) / 100)),
		apply({ width, height }, { w, h, ...xy }) {
			const { x, y } = toTopLeftCoords({ w, h, ...xy });

			return {
				x: clamp(x * width - this.inPixels(width), 0, width),
				y: clamp(y * height - this.inPixels(height), 0, height),
				width: clamp(w * width + this.inPixels(width) * 2, 1, width),
				height: clamp(h * height + this.inPixels(height) * 2, 1, height),
			};
		},
	};
}

if (import.meta.vitest) {
	const { test, expect, describe } = import.meta.vitest;

	describe('parseCropPadding', () => {
		test('parses px padding and applies it', () => {
			const padding = parseCropPadding('12px');

			expect(padding).toMatchObject({
				withUnit: '12px',
				unitless: 12,
				unit: 'px',
			});

			expect(padding.inPixels(200)).toBe(12);
			expect(
				padding.apply({ width: 200, height: 100 }, { x: 0.5, y: 0.5, w: 0.25, h: 0.25 })
			).toEqual({
				x: 63,
				y: 25.5,
				width: 74,
				height: 49,
			});
		});

		test('parses percent padding', () => {
			const padding = parseCropPadding('10%');

			expect(padding.inPixels(200)).toBe(20);
			expect(padding.inPixels(99)).toBe(10);
		});

		test('throws on invalid padding', () => {
			expect(() => parseCropPadding('12')).toThrowErrorMatchingInlineSnapshot(
				`[Error: Invalid crop padding: 12]`
			);
		});
	});
}
