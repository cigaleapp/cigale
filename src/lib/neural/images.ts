import type { DecodeJpegOptions } from '@jimp/js-jpeg';
import type { CenteredBoundingBox } from '#lib/boundingboxes.ts';

import { Jimp } from 'jimp';
import * as ort from 'onnxruntime-web';

import { coordsScaler, toTopLeftCoords } from '#lib/boundingboxes.ts';
import { range } from '#lib/utils.ts';

type LoadImageToTensorSettings = {
	height: number;
	width: number;
	crop?: CenteredBoundingBox;
	normalized?: boolean;
	abortSignal?: AbortSignal | undefined;
};

export const imageLimits = {
	maxMemoryUsageInMB: 1024,
	maxResolutionInMP: 100,
} as const satisfies DecodeJpegOptions;

export async function preprocessTensor<T extends 'float32' | 'int32'>(
	tensor: ort.TypedTensor<T>,
	settings: {
		width: number;
		height: number;
		pixelValues: '0-1' | '0-255';
		mean: number[] | undefined;
		stddev: number[] | undefined;
		abortSignal?: AbortSignal | undefined;
	}
): Promise<ort.TypedTensor<T>> {
	const { width, height, pixelValues, mean, stddev, abortSignal } = settings;
	let c = tensor;

	if (mean && stddev) {
		// c = await normalizeTensor(c, mean, stddev, !normalized, abortSignal);
		c = await normalizeTensor(c, {
			mean,
			stddev: stddev,
			abortSignal,
			pixelValues,
		});
	}

	c = await resizeTensor(c, width, height, abortSignal);

	return c;
}

/**
 * _If you need to get back the actual image the model ran on, see commit 682e3fb8849ac3f96005f71a486eefa3c932753a_
 */
export async function loadImagesToTensor(
	buffers: ArrayBuffer[],
	{
		width: targetWidth,
		height: targetHeight,
		crop,
		normalized,
		abortSignal,
	}: LoadImageToTensorSettings
): Promise<ort.TypedTensor<'float32'>> {
	/*
    charge les images et les resize
    -------input------- :
        files : liste de fichiers
        targetWidth : largeur cible
        targetHeight : hauteur cible
    
    -------output------- :
        tensor : tenseur contenant les images
            forme : [files.length, 3, targetHeight, targetWidth]
    */

	var float32Data = new Float32Array(targetWidth * targetHeight * 3 * buffers.length);
	for (let f = 0; f < buffers.length; f++) {
		abortSignal?.throwIfAborted();

		let buffer = buffers[f];

		const imageTensor = await Jimp.fromBuffer(buffer, {
			'image/jpeg': imageLimits,
		});

		if (crop) {
			const scaler = coordsScaler({ x: imageTensor.width, y: imageTensor.height });
			const { x, y, height: h, width: w } = toTopLeftCoords(scaler(crop));
			abortSignal?.throwIfAborted();
			try {
				imageTensor.crop({ x, y, w, h });
			} catch (error) {
				throw new Error(
					`Could not crop image of size ${imageTensor.width}×${imageTensor.height} with crop box ${JSON.stringify({ x, y, w, h })}. Check that your crop metadata is correct.`,
					{ cause: error }
				);
			}
		}

		abortSignal?.throwIfAborted();
		imageTensor.resize({ w: targetWidth, h: targetHeight });

		var imageBufferData = imageTensor.bitmap.data;

		const [redArray, greenArray, blueArray] = new Array(new Array(), new Array(), new Array());
		for (let i = 0; i < imageBufferData.length; i += 4) {
			abortSignal?.throwIfAborted();
			redArray.push(imageBufferData[i]);
			greenArray.push(imageBufferData[i + 1]);
			blueArray.push(imageBufferData[i + 2]);
		}

		const transposedData = redArray.concat(greenArray).concat(blueArray);
		const l = transposedData.length;

		for (let i = 0; i < l; i++) {
			abortSignal?.throwIfAborted();
			float32Data[f * l + i] = transposedData[i] / (normalized ? 255.0 : 1); // convert to float
		}
	}

	abortSignal?.throwIfAborted();
	var tensor = new ort.Tensor('float32', float32Data, [
		buffers.length,
		3,
		targetWidth,
		targetHeight,
	]);

	return tensor;
}

async function normalizeTensor<T extends 'float32' | 'int32'>(
	tensor: ort.TypedTensor<T>,
	{
		mean,
		stddev,
		pixelValues,
		abortSignal,
	}: {
		/** Unshift by this mean (RGB values) */
		mean: number[];
		/** Divide by this std deviation (RGB values) */
		stddev: number[];
		/** Scale back to 255 or not */
		pixelValues: '0-1' | '0-255';
		abortSignal?: AbortSignal | undefined;
	}
): Promise<ort.TypedTensor<T>> {
	abortSignal?.throwIfAborted();
	const data = await tensor.getData();
	const [width, height, channels] = tensor.dims;

	let i = -1;
	for (const x of range(width)) {
		for (const y of range(height)) {
			for (const c of range(channels)) {
				i++;
				abortSignal?.throwIfAborted();

				// @ts-ignore
				data[i] = (data[i] - mean[c]) / stddev[c];

				if (pixelValues === '0-255') {
					// @ts-ignore
					data[i] = Math.min(data[i] * 255, 255);
				}
			}
		}
	}

	abortSignal?.throwIfAborted();
	const newTensor = new ort.Tensor(tensor.type, data, tensor.dims);
	tensor.dispose();

	return newTensor;
}

async function resizeTensor<T extends 'float32' | 'int32'>(
	tensor: ort.TypedTensor<T>,
	targetWidth: number,
	targetHeight: number,
	abortSignal?: AbortSignal
): Promise<ort.TypedTensor<T>> {
	// resize using nearest neighbor interpolation
	abortSignal?.throwIfAborted();
	const data = await tensor.getData();
	const dims = tensor.dims;

	const resizedData = new Float32Array(targetWidth * targetHeight * 3);
	const resizedDims = [1, 3, targetWidth, targetHeight];

	const widthRatio = dims[3] / targetWidth;
	const heightRatio = dims[2] / targetHeight;

	for (let x = 0; x < targetWidth; x++) {
		for (let y = 0; y < targetHeight; y++) {
			for (let c = 0; c < 3; c++) {
				abortSignal?.throwIfAborted();

				const i = c * targetHeight * targetWidth + y * targetWidth + x;

				const j =
					c * dims[2] * dims[3] +
					Math.floor(y * heightRatio) * dims[3] +
					Math.floor(x * widthRatio);
				// @ts-ignore
				resizedData[i] = data[j];
			}
		}
	}

	abortSignal?.throwIfAborted();
	const resizedTensor = new ort.Tensor(tensor.type, resizedData, resizedDims);
	return resizedTensor;
}
