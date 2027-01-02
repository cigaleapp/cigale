import type { ScoredClass } from './classification.js';
import type { CenteredBoundingBox } from '#lib/boundingboxes.ts';
import type * as DB from '#lib/database.js';
import type { ModelDetectionOutputShapes } from '#lib/database.js';
import type { RuntimeValue } from '#lib/schemas/metadata.js';

import { match } from 'arktype';
import { millisecondsToSeconds } from 'date-fns';
import { chunk, zip } from 'es-toolkit';
import * as ort from 'onnxruntime-web';

import {
	coordsNormalizer,
	domainFromDimensions,
	toCenteredCoords,
	toRelativeCoords,
} from '#lib/boundingboxes.js';
import {
	ModelInputAudio,
	ModelInputImage,
	ModelOutputClassification,
	ModelOutputDetection,
} from '#lib/schemas/neural.js';
import { range } from '#lib/utils.js';

import { loadAudioFileToTensors } from './audio.js';
import { mapClassificationScores } from './classification.js';
import { loadImagesToTensor } from './images.js';
import { runModel } from './models.js';

const NUMCONF = 0.437; // seuil de confiance pour la détection

/**
 * [x,y,w,h]
 */
type BB = [number, number, number, number];

type Candidate = { box: CenteredBoundingBox; score: number };

export async function* inferAudioBoundingBoxes({
	input,
	output,
	audioFile,
	model,
	abortSignal,
}: {
	input: typeof ModelInputAudio.infer;
	output?: typeof ModelOutputClassification.infer | undefined;
	audioFile: DB.AudioFile;
	model: ort.InferenceSession;
	abortSignal?: AbortSignal | undefined;
	debug?: undefined | boolean;
}): AsyncIterable<{ bufferIndex: 0; coords: RuntimeValue<'boundingbox'>; score: number }> {
	const normalizeBox = coordsNormalizer(
		domainFromDimensions({
			width: millisecondsToSeconds(audioFile.dimensions.duration),
			height: 1,
		})
	);

	let currentBox: null | {
		coords: RuntimeValue<'boundingbox'>;
		/** Recorded so that we know if we can extend the last box instead of creating a new one, if the class of the segment is the same as the last box */
		classes: ScoredClass[];
		score: number;
		bufferIndex: 0;
	} = null;

	for await (const { tensor, startTimes } of loadAudioFileToTensors(audioFile, {
		abortSignal,
		crop: undefined,
		sampleRate: input.samplerate,
		chunkDuration: input.duration,
		maxChunks: 16,
	})) {
		const result = await runModel<'float32'>({
			model,
			input: tensor,
			layers: { input, output },
			// XXX: DONT MERGE
			debug: true,
		});

		tensor.dispose();

		const values = await result.getData();

		const [, chunksize] = result.dims;

		for (const [scores, timestamp] of zip(chunk([...values], chunksize), startTimes)) {
			const results = await mapClassificationScores({
				scores,
				classmapping: range(scores.length).map(String),
				settings: output,
				abortSignal,
			});

			const selected = results.filter((o) => o.selected);

			const classification = selected.at(0) ?? null;

			if (!classification) {
				if (currentBox) yield currentBox;
				currentBox = null;
				continue;
			}

			const coords = toCenteredCoords(
				normalizeBox({
					y: 0,
					height: 1,
					x: timestamp,
					width: input.duration,
				})
			);

			if (currentBox?.classes[0].key === classification.key) {
				// This audio segment has the same class as the previous box: both segments probably contain the same sound, extend the previous box to include this segment too instead of creating a new one
				currentBox.coords.w += coords.w;
				currentBox.score = Math.max(currentBox.score, classification.score);
				continue;
			}

			if (currentBox) yield currentBox;
			currentBox = {
				classes: selected,
				coords,
				score: classification.score,
				bufferIndex: 0,
			};
		}

		result.dispose();
	}

	if (currentBox) yield currentBox;
}

export async function* inferImageBoundingBoxes({
	buffers,
	session,
	abortSignal,
	debug = false,
	webgpu = true,
	input,
	output,
	...taskSettings
}: {
	/** Log the raw output from the neural network */
	debug?: undefined | boolean;
	input: typeof ModelInputImage.infer;
	output: typeof ModelOutputDetection.infer;
	abortSignal?: AbortSignal | undefined;
	buffers: ArrayBuffer[];
	session: import('onnxruntime-web').InferenceSession;
	sequence?: boolean;
	webgpu?: boolean;
}): AsyncIterable<{ bufferIndex: number; coords: RuntimeValue<'boundingbox'>; score: number }> {
	if (webgpu) {
		console.warn('webgpu not implemented yet, using wasm');
	}
	if (!session) {
		throw new Error('Model not loaded');
	}

	const tensor = await loadImagesToTensor(buffers, {
		...input,
		abortSignal,
	});

	const result = await runModel<'float32'>({
		model: session,
		input: tensor,
		layers: taskSettings,
		debug,
	});

	yield* mapToBoxes(await result.getData(), {
		output: ModelOutputDetection.from(output),
		input: ModelInputImage.from(input),
		batchsize: buffers.length,
		minConfidence: NUMCONF,
		abortSignal,
	});
}

function* mapToBoxes(
	result: Float32Array,
	{
		input,
		output,
		batchsize,
		minConfidence,
		abortSignal,
	}: {
		input: typeof ModelInputImage.infer;
		output: typeof ModelOutputDetection.infer;
		batchsize: number;
		minConfidence: number;
		abortSignal?: AbortSignal | undefined;
	}
): Iterable<{ bufferIndex: number; coords: RuntimeValue<'boundingbox'>; score: number }> {
	/*reshape les bounding boxes obtenues par le modèle d'inférence
    -------input------- :
        outputShape : forme de chaque boîte (ex: [cx, cy, w, h, score])
        output : valeurs plates de la couche de sortie du modèle
        layout : 'box-major' (défaut) ou 'attribute-major'
        numImages : nombre d'images sur lesquelles on a fait l'inférence
        minConfidence : seuil de confiance minimum pour considérer une bounding box

    -------output------- :
        bestBoxes : liste de bounding boxes après suppression des doublons
            forme : [each img [each box [x, y, w, h]]]
        bestScore : liste des meilleurs scores pour chaque image
            forme : [each img [each box score]]
    */

	// TODO(perf): move this to only do it once per protocol instead of on every inference
	const resolveBoundingBoxShape = boundingBoxShapeResolver(output.shape);

	const bestBoxes: CenteredBoundingBox[][] = [];
	const bestScores: number[][] = [];

	const numAtoms = output.shape.length;
	switch (output.layout) {
		case 'attribute-major': {
			// Attribute-major layout: [batch, numAtoms, numCandidates], e.g. a raw
			// ultralytics YOLO export [1, 5, 8400] with shape [cx, cy, w, h, score].
			// Each attribute (cx, cy, w, h, score) is a contiguous row of numCandidates
			// values, so a single box's atoms are NOT contiguous in the flat array.
			const numCandidates = result.length / (batchsize * numAtoms);
			for (let k = 0; k < batchsize; k++) {
				abortSignal?.throwIfAborted();
				const blockStart = k * numAtoms * numCandidates;

				const candidates: Candidate[] = [];
				// Reused across candidates to avoid allocating one array per box
				const suboutput = new Array(numAtoms);

				for (let j = 0; j < numCandidates; j++) {
					abortSignal?.throwIfAborted();
					for (let a = 0; a < numAtoms; a++) {
						suboutput[a] = result[blockStart + a * numCandidates + j];
					}
					const { score, ...box } = resolveBoundingBoxShape(0, suboutput);

					if (score > minConfidence) {
						candidates.push({ box, score });
					}
				}

				// The raw export has no NMS baked in, so deduplicate overlapping boxes
				const kept = nms(candidates, 0.5);
				bestBoxes.push(kept.map(({ box }) => box));
				bestScores.push(kept.map(({ score }) => score));
			}

			break;
		}

		case 'box-major': {
			// Box-major layout (default): [batch, numCandidates, numAtoms], e.g.
			// [1, 300, 6] with shape [sx, sy, ex, ey, score, _]. Each box's atoms are
			// contiguous, and the tail is zero-padded (all-zero box marks the end).
			const suboutputSize = numAtoms;
			const boundingBoxesCount = result.length / suboutputSize;

			for (let k = 0; k < batchsize; k++) {
				const bestPerImageBoxes: CenteredBoundingBox[] = [];
				const bbScores: number[] = [];

				const suboutput = result.slice(
					k * boundingBoxesCount * suboutputSize,
					(k + 1) * boundingBoxesCount * suboutputSize
				);

				for (let i = 0; i < suboutput.length; i += suboutputSize) {
					abortSignal?.throwIfAborted();

					if (suboutput.every((value) => value === 0)) {
						break;
					}

					const { score, ...coords } = resolveBoundingBoxShape(i, suboutput);

					if (score > minConfidence) {
						bestPerImageBoxes.push(coords);
						bbScores.push(score);
					}
				}

				bestBoxes.push(bestPerImageBoxes);
				bestScores.push(bbScores);
			}

			break;
		}
	}

	for (const [i, [boxes, scores]] of zip(bestBoxes, bestScores).entries()) {
		for (const [box, score] of zip(boxes, scores)) {
			yield {
				bufferIndex: i,
				score,
				coords: output.normalized ? box : toRelativeCoords(input)(box),
			};
		}
	}
}

/**
 * Returns a function that computes the standard bounding box coordinates from a model's output tensor.
 */
export function boundingBoxShapeResolver(outputShape: ModelDetectionOutputShapes) {
	// Get center point x coord and width
	const horizontal = match
		.case({ cx: 'number', ex: 'number' }, ({ cx, ex }) => [cx, 2 * (ex - cx)])
		.case({ cx: 'number', sx: 'number' }, ({ sx, cx }) => [cx, 2 * (cx - sx)])
		.case({ cx: 'number', w: 'number' }, ({ cx, w }) => [cx, w])
		.case({ ex: 'number', sx: 'number' }, ({ sx, ex }) => [(sx + ex) / 2, ex - sx])
		.case({ ex: 'number', w: 'number' }, ({ ex, w }) => [ex - w / 2, w])
		.case({ sx: 'number', w: 'number' }, ({ sx, w }) => [sx + w / 2, w])
		.default((atoms) => {
			throw new Error(
				`Could not get center point x coord and width. Check your output shape definition: ${outputShape}. Available atoms: ${JSON.stringify(atoms)}`
			);
		});

	const vertical = match
		.case({ cy: 'number', ey: 'number' }, ({ cy, ey }) => [cy, 2 * (ey - cy)])
		.case({ cy: 'number', sy: 'number' }, ({ sy, cy }) => [cy, 2 * (cy - sy)])
		.case({ cy: 'number', h: 'number' }, ({ cy, h }) => [cy, h])
		.case({ ey: 'number', sy: 'number' }, ({ sy, ey }) => [(sy + ey) / 2, ey - sy])
		.case({ ey: 'number', h: 'number' }, ({ ey, h }) => [ey - h / 2, h])
		.case({ sy: 'number', h: 'number' }, ({ sy, h }) => [sy + h / 2, h])
		.default((atoms) => {
			throw new Error(
				`Could not get center point y coord and height. Check your output shape definition: ${outputShape}. Available atoms: ${JSON.stringify(atoms)}`
			);
		});

	return (start: number, layer: number[] | Float32Array) => {
		/**
		 * Get a data point ("atom") for this bounding box for this model.
		 * If the protocol's inference detection output shape does not include the atom, return undefined.
		 * Otherwise, grab the data point from the suboutput using the index of the atom in the output shape.
		 * For example, if the output shape is `['sx', '_', '_', 'sy']`, we can get the 'sy' atom using `suboutput[i + 3]`.
		 */
		const atom = (atom: ModelDetectionOutputShapes[number]) =>
			outputShape.includes(atom) ? layer[start + outputShape.indexOf(atom)] : undefined;

		// All possible data points ("atoms") for this bounding box
		const atoms = {
			sx: atom('sx'),
			sy: atom('sy'),
			ex: atom('ex'),
			ey: atom('ey'),
			cx: atom('cx'),
			cy: atom('cy'),
			w: atom('w'),
			h: atom('h'),
			score: atom('score'),
		};

		const [x, w] = horizontal(atoms);
		const [y, h] = vertical(atoms);

		if (atoms.score === undefined) {
			throw new Error(
				"Could not get score. Check your protocol's inference.detection.output.shape."
			);
		}

		return { x, y, w, h, score: atoms.score };
	};
}

function iou(bb1: BB, bb2: BB): number {
	// Intersection over Union
	// bb1 et bb2 sont des bounding boxes de la forme : [x, y, w, h]
	const x1 = Math.max(bb1[0], bb2[0]);
	const y1 = Math.max(bb1[1], bb2[1]);
	const x2 = Math.min(bb1[0] + bb1[2], bb2[0] + bb2[2]);
	const y2 = Math.min(bb1[1] + bb1[3], bb2[1] + bb2[3]);

	const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
	const union = bb1[2] * bb1[3] + bb2[2] * bb2[3] - intersection;

	return intersection / union;
}

if (import.meta.vitest) {
	const { test, expect } = import.meta.vitest;
	test('IoU', () => {
		expect(iou([0, 0, 10, 10], [5, 5, 10, 10])).toBe(0.14285714285714285);
		expect(iou([0, 0, 10, 10], [15, 15, 10, 10])).toBe(0);
		expect(iou([0, 0, 10, 10], [5, 5, 5, 5])).toBe(0.25);
	});
}

/**
 * Non-Maximum Suppression: keep the highest-scoring box and drop any box that
 * overlaps an already-kept box above the IoU threshold.
 * Boxes are center-based `[cx, cy, w, h]`; they are converted to top-left
 * coordinates before the IoU computation (which expects `[x, y, w, h]`).
 */
function nms(candidates: Candidate[], iouThreshold: number): Candidate[] {
	const sorted = [...candidates].sort((a, b) => b.score - a.score);
	const kept: Candidate[] = [];
	for (const candidate of sorted) {
		const { x: cx, y: cy, w, h } = candidate.box;
		const suppressed = kept.some((k) => {
			const { x: kcx, y: kcy, w: kw, h: kh } = k.box;
			return (
				iou([cx - w / 2, cy - h / 2, w, h], [kcx - kw / 2, kcy - kh / 2, kw, kh]) >
				iouThreshold
			);
		});
		if (!suppressed) kept.push(candidate);
	}
	return kept;
}

if (import.meta.vitest) {
	const { test, expect } = import.meta.vitest;
	test('nms keeps the highest-scoring box and drops overlapping ones', () => {
		const kept = nms(
			[
				{ box: { x: 10, y: 10, w: 20, h: 20 }, score: 0.9 },
				{ box: { x: 11, y: 11, w: 20, h: 20 }, score: 0.8 }, // overlaps the first
				{ box: { x: 100, y: 100, w: 20, h: 20 }, score: 0.7 }, // far away
			],
			0.5
		);
		expect(kept).toEqual([
			{ box: { x: 10, y: 10, w: 20, h: 20 }, score: 0.9 },
			{ box: { x: 100, y: 100, w: 20, h: 20 }, score: 0.7 },
		]);
	});
}
