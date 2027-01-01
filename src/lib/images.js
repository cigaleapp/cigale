// @ts-expect-error exif-parser does not ship type declarations
import * as exifParser from 'exif-parser';
import { Jimp } from 'jimp';
import { ulid } from 'ulid';

import { uiState } from '#lib/uistate.svelte.js';

import { toTopLeftCoords } from './BoundingBoxes.svelte.js';
import { errorMessage, humanFormatName } from './i18n.js';
import * as db from './idb.svelte.js';
import { tables } from './idb.svelte.js';
import { imageLimits } from './inference_utils.js';
import { removeImagesFromObservation } from './observations.js';
import { RAW_IMAGE_MEDIA_TYPES } from './raw.js';
import { accessBytes, createBytes } from './storage/utils.js';
import { clamp, throwError } from './utils.js';

/**
 * @import { Image, Protocol } from './database.js';
 * @import { IDBTransactionWithAtLeast } from './idb.svelte';
 */

/**
 * Used for tests
 * @param {string} id
 * @param {string} fileId
 * @returns {Image}
 */
const sampleImage = (id, fileId) => ({
	id,
	fileId,
	sessionId: 'testing',
	addedAt: new Date(667),
	dimensions: { width: 100, height: 100, aspectRatio: 1 },
	filename: 'gurt: syubau.jpeg',
	boundingBoxesAnalyzed: false,
	contentType: 'image/jpeg',
	metadata: {},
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
 * @param {string|null} imageFileId
 */
export function imageIsAnalyzed(protocol, imageFileId) {
	if (!protocol) return false;
	if (!imageFileId) return false;
	if (uiState.erroredImages.has(imageFileId)) return true;
	return tables.Image.state.some(
		(img) => img.fileId === imageFileId && img.boundingBoxesAnalyzed
	);
}

/**
 * @param {Image} image
 */
export function imageIsClassified(image) {
	const metadataIds = uiState.enabledClassificationMetadata.map((metadata) => metadata.id);

	if (metadataIds.length === 0) {
		return false;
	}

	return metadataIds.every(
		(metadataId) =>
			image.metadata[metadataId] ||
			image.metadataErrors?.[metadataId]?.length ||
			uiState.erroredImages.has(image.id)
	);
}

/**
 * @param {Image} image
 */
export function imageBufferWasSaved(image) {
	return Boolean(image.fileId || uiState.erroredImages.has(image.id));
}

/**
 *
 * @param {string} id ImageFile ID
 * @param {IDBTransactionWithAtLeast<["Image", "ImageFile", "ImagePreviewFile"]>} [tx]
 * @param {boolean} [notFoundOk=true]
 */
export async function deleteImageFile(id, tx, notFoundOk = true) {
	await db.openTransaction(
		['Image', 'ImageFile', 'ImagePreviewFile', 'Observation'],
		{ tx, session: uiState.currentSession?.id },
		async (tx) => {
			try {
				const imagesOfFile = await tx.objectStore('Image').index('fileId').getAll(id);

				tx.objectStore('ImageFile').delete(id);
				tx.objectStore('ImagePreviewFile').delete(id);

				for (const image of imagesOfFile) {
					tx.objectStore('Image').delete(image.id);

					const observations = await tx
						.objectStore('Observation')
						.index('images')
						.getAll(image.id);

					for (const obs of observations) {
						await removeImagesFromObservation({
							tx,
							observation: obs.id,
							images: [image.id],
						});
					}
				}
			} catch (error) {
				if (!notFoundOk) return Promise.reject(error);
			}
		}
	);

	uiState.erroredImages.delete(id);
	uiState.loadingImages.delete(id);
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

/**
 * Delete an image and clean up dangling image files afterwards
 * @param {string} id Image ID
 * @param {IDBTransactionWithAtLeast<["Image", "ImageFile", "ImagePreviewFile"]>} [tx]
 * @param {boolean} [notFoundOk=true]
 */
export async function deleteImage(id, tx, notFoundOk = true) {
	await db.openTransaction(
		['Image', 'ImageFile', 'ImagePreviewFile', 'Observation'],
		{ tx, session: uiState.currentSessionId },
		async (tx) => {
			try {
				await tx.objectStore('Image').delete(id);

				const otherImages = await tx
					.objectStore('Image')
					.index('fileId')
					.count(imageIdToFileId(id));

				if (otherImages === 0) {
					console.debug(
						`Deleting image ${id}: image file ${imageIdToFileId(id)} is now empty, deleting it too`
					);
					await deleteImageFile(imageIdToFileId(id), tx, notFoundOk);
				}

				const observations = await tx.objectStore('Observation').index('images').getAll(id);

				for (const observation of observations) {
					await removeImagesFromObservation({
						tx,
						observation: observation.id,
						images: [id],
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

	await db.openTransaction(['ImageFile', 'ImagePreviewFile'], { tx }, async (tx) => {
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
	const file = await db.get('ImagePreviewFile', id);
	if (!file) return;
	console.debug(`loading preview image ${id}`, file);
	const bytes = await accessBytes('ImagePreviewFile', file);
	const blob = new Blob([bytes], { type: file.contentType });
	uiState.setPreviewURL(id, URL.createObjectURL(blob), scope === 'global');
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
 * Resize an image to fit within MAXWIDTH and MAXHEIGHT
 * @param {object} param0
 * @param {Blob} param0.source
 * @returns {Promise<[[number, number], ArrayBuffer]>} [[original width, original height], resized image data]
 */
export async function resizeToMaxSize({ source }) {
	/** @param {unknown} error */
	const onError = (error) => {
		throw new Error(
			ALWAYS_SUPPORTED_TYPES.includes(source.type)
				? errorMessage(error)
				: SUPPORT_PLANNED_TYPES.includes(source.type)
					? `Les fichiers ${humanFormatName(source.type)} ne sont pas encore supportés`
					: `Le format de fichier ${humanFormatName(source.type)} n'est pas supporté`
		);
	};

	console.debug('[debug] resize start', source.type, source.size);
	const { width, height, bitmap: originalBitmap } = await readOriginalImage(source, onError);
	console.debug('[debug] dimensions', width, height, Boolean(originalBitmap));

	if (width * height > imageLimits.maxResolutionInMP * 1e6) {
		originalBitmap?.close();
		throw new Error(errorMessageImageTooLarge());
	}

	try {
		// For unrotated JPEGs, let the browser downscale while decoding. This avoids
		// allocating a full-resolution canvas and GPU textures in WebKit. Other
		// images use the temporary bitmap returned by readOriginalImage instead.
		console.debug('[debug] native bitmap start', Boolean(originalBitmap));
		const image =
			originalBitmap ??
			(await createImageBitmap(source, {
				resizeWidth: MAXWIDTH,
				resizeHeight: MAXHEIGHT({ width, height }),
			}));
		console.debug('[debug] native bitmap done');

		try {
			const resizedCanvas = document.createElement('canvas');
			resizedCanvas.width = MAXWIDTH;
			resizedCanvas.height = MAXHEIGHT({ width, height });
			resizedCanvas
				.getContext('2d')
				?.drawImage(image, 0, 0, resizedCanvas.width, resizedCanvas.height);

			return [[width, height], await canvasToArrayBuffer(resizedCanvas, source.type)];
		} finally {
			image.close();
		}
	} catch (error) {
		console.debug('[debug] native bitmap failed', error);
		// WebKit can run out of memory decoding large JPEGs even with resize
		// options. Jimp uses its own decoder and works in the inference pipeline.
		if (source.type === 'image/jpeg') {
			try {
				console.debug('[debug] Jimp fallback start');
				return await resizeJpegWithJimp(source, width, height);
			} catch (fallbackError) {
				onError(fallbackError);
			}
		}
		onError(error);
	}
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {string} type
 * @returns {Promise<ArrayBuffer>}
 */
function canvasToArrayBuffer(canvas, type) {
	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => {
			if (!blob) {
				reject(new Error('Failed to resize image'));
				return;
			}
			blob.arrayBuffer().then(resolve, reject);
		}, type);
	});
}

/**
 * @param {Blob} source
 * @param {number} width
 * @param {number} height
 * @returns {Promise<[[number, number], ArrayBuffer]>}
 */
async function resizeJpegWithJimp(source, width, height) {
	const image = await Jimp.fromBuffer(await source.arrayBuffer(), {
		'image/jpeg': imageLimits,
	});
	console.debug('[debug] Jimp decoded', image.width, image.height);
	image.resize({ w: MAXWIDTH, h: MAXHEIGHT({ width, height }) });
	console.debug('[debug] Jimp resized', image.width, image.height);

	const canvas = document.createElement('canvas');
	canvas.width = image.width;
	canvas.height = image.height;
	const context = canvas.getContext('2d');
	if (!context) throw new Error('Failed to resize image');
	const imageData = context.createImageData(image.width, image.height);
	imageData.data.set(image.bitmap.data);
	context.putImageData(imageData, 0, 0);

	return [[width, height], await canvasToArrayBuffer(canvas, source.type)];
}

/**
 * Read the original image, using the JPEG header when orientation doesn't require
 * a full decode. The caller owns and must close the returned bitmap, if present.
 * @param {Blob} source
 * @param {(error: unknown) => never} onError
 * @returns {Promise<{ width: number; height: number; bitmap: ImageBitmap | undefined }>}
 */
async function readOriginalImage(source, onError) {
	if (source.type === 'image/jpeg') {
		try {
			const result = exifParser.create(await source.arrayBuffer()).parse();
			const dimensions = result.getImageSize();
			const orientation = result.tags.Orientation;
			console.debug('[debug] JPEG metadata', dimensions, orientation);
			if (dimensions && (orientation === undefined || orientation === 1)) {
				return { ...dimensions, bitmap: undefined };
			}
		} catch {
			// Let the browser decoder report malformed images with the usual error.
		}
	}

	const bitmap = await createImageBitmap(source).catch(onError);
	return { width: bitmap.width, height: bitmap.height, bitmap };
}

/**
 *
 * @param {string} imageFileId
 * @param {Image[]} [images] look for images in this array instead of the database
 * @returns {Image[]}
 */
export function imagesOfImageFile(imageFileId, images = undefined) {
	return (images ?? tables.Image.state).filter((img) => img.fileId === imageFileId);
}

if (import.meta.vitest) {
	const { _tablesState } = await import('./idb.svelte');
	const { test, expect } = import.meta.vitest;

	test('imagesOfImageFile', () => {
		const images = [sampleImage('1', '1'), sampleImage('2', '1'), sampleImage('3', '2')];
		const [img1, img2] = images;

		expect(imagesOfImageFile('1', images)).toEqual([img1, img2]);

		_tablesState.Image = [];
		expect(imagesOfImageFile('1')).toEqual([]);

		_tablesState.Image = images;
		expect(imagesOfImageFile('1')).toEqual([img1, img2]);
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
 * @returns {{ withUnit: string, unitless: number, unit: 'px' | '%', inPixels: (basis: number) => number, apply: (dimensions: {width: number, height: number}, cropbox: import('./BoundingBoxes.svelte.js').CenteredBoundingBox) => import('./BoundingBoxes.svelte.js').TopLeftBoundingBox}}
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
