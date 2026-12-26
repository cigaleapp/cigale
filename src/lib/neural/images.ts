import type { DecodeJpegOptions } from '@jimp/js-jpeg';
import type { CenteredBoundingBox } from '#lib/boundingboxes.ts';
import type { Tuple } from '#lib/utils.ts';

import { Jimp } from 'jimp';
import * as ort from 'onnxruntime-web';

import { coordsScaler, toTopLeftCoords } from '#lib/boundingboxes.ts';

type LoadImageToTensorSettings = {
	height: number;
	width: number;
	crop?: CenteredBoundingBox;
	normalized?: boolean;
	abortSignal?: AbortSignal | undefined;
	mean: Tuple<number, 3> | undefined;
	stddev: Tuple<number, 3> | undefined;
};

export const imageLimits = {
	maxMemoryUsageInMB: 1024,
	maxResolutionInMP: 100,
} as const satisfies DecodeJpegOptions;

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
		mean,
		stddev,
	}: LoadImageToTensorSettings
): Promise<ort.TypedTensor<'float32'>> {
	const float32Data = new Float32Array(targetWidth * targetHeight * 3 * buffers.length);

	for (let n = 0; n < buffers.length; n++) {
		abortSignal?.throwIfAborted();

		const buffer = buffers[n];

		const image = await Jimp.fromBuffer(buffer, {
			'image/jpeg': imageLimits,
		});

		if (crop) {
			const scaler = coordsScaler({ x: image.width, y: image.height });
			const { x, y, height: h, width: w } = toTopLeftCoords(scaler(crop));
			abortSignal?.throwIfAborted();
			try {
				image.crop({ x, y, w, h });
			} catch (error) {
				throw new Error(
					`Could not crop image of size ${image.width}×${image.height} with crop box ${JSON.stringify({ x, y, w, h })}. Check that your crop metadata is correct.`,
					{ cause: error }
				);
			}
		}

		abortSignal?.throwIfAborted();
		image.resize({ w: targetWidth, h: targetHeight });

		const bitmap = image.bitmap.data;
		const pixelcount = Math.ceil(bitmap.length / 4);

		/** total number of elements for a single item in the batch */
		const itemsize = pixelcount * 3;
		const offset = n * itemsize;

		for (let p = 0; p < pixelcount; p++) {
			abortSignal?.throwIfAborted();

			for (const c of [0, 1, 2] as const) {
				let pixelValue = bitmap[p * 4 + c];

				if (normalized) pixelValue /= 255;
				if (mean?.[c]) pixelValue -= mean[c];
				if (stddev?.[c]) pixelValue /= stddev[c];

				float32Data[offset + c * pixelcount + p] = pixelValue;
			}
		}

		abortSignal?.throwIfAborted();
	}

	abortSignal?.throwIfAborted();
	const tensor = new ort.Tensor('float32', float32Data, [
		buffers.length,
		3,
		targetWidth,
		targetHeight,
	]);

	return tensor;
}
