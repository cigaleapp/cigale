import type { ScoredClass } from './classification';
import type * as DB from '#lib/database.js';
import type { ModelDetectionOutputShapes } from '#lib/database.js';
import type { RuntimeValue } from '#lib/schemas/metadata.js';

import { match } from 'arktype';
import { chunk, zip } from 'es-toolkit';
import * as ort from 'onnxruntime-web';

import { coordsNormalizer, domainFromDimensions, toCenteredCoords } from '#lib/boundingboxes.ts';
import { ModelInputAudio, ModelOutputEnum } from '#lib/schemas/neural.js';

import { loadAudioFileToTensors } from './audio';
import { mapClassificationScores } from './classification';
import { loadImagesToTensor } from './images';
import { runModel } from './models';

const NUMCONF = 0.437; // seuil de confiance pour la détection

/**
 * [x,y,w,h]
 */
type BB = [number, number, number, number];

type Candidate = { box: BB; score: number };

export async function* inferAudioBoundingBoxes({
	input,
	output,
	audioFile,
	model,
	abortSignal,
	classmapping,
	debug = false,
}: {
	input: typeof ModelInputAudio.inferIn;
	output?: typeof ModelOutputEnum.inferIn | undefined;
	audioFile: DB.AudioFile;
	model: ort.InferenceSession;
	abortSignal?: AbortSignal | undefined;
	classmapping: Array<string | null>;
	debug?: undefined | boolean;
}) {
	const normalizeBox = coordsNormalizer(
		domainFromDimensions({
			width: audioFile.dimensions.duration,
			height: 1,
		})
	);

	const settings = ModelInputAudio.from(input);

	let currentBox: null | {
		coords: RuntimeValue<'boundingbox'>;
		/** Recorded so that we know if we can extend the last box instead of creating a new one, if the class of the segment is the same as the last box */
		classes: ScoredClass[];
	} = null;

	for await (const { tensor, startTimes } of loadAudioFileToTensors(audioFile, {
		abortSignal,
		crop: undefined,
		sampleRate: settings.samplerate,
		chunkDuration: settings.duration,
		maxChunks: 16,
	})) {
		const result = await runModel<'float32'>({
			model,
			input: tensor,
			layers: { input, output },
			debug,
		});

		tensor.dispose();

		const values = await result.getData();

		const [batchsize] = result.dims;

		for (const [scores, timestamp] of zip(chunk([...values], batchsize), startTimes)) {
			const results = await mapClassificationScores({
				scores,
				classmapping,
				settings: output,
				abortSignal,
			});

			const classification = results.at(0)?.key ?? null;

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
					width: settings.duration,
				})
			);

			if (currentBox?.classes[0].key === classification) {
				// This audio segment has the same class as the previous box: both segments probably contain the same sound, extend the previous box to include this segment too instead of creating a new one
				currentBox.coords.w += coords.w;
				continue;
			}

			if (currentBox) yield currentBox;
			currentBox = {
				classes: results,
				coords,
			};
		}

		result.dispose();
	}

	if (currentBox) yield currentBox;
}

export async function inferImageBoundingBoxes({
	buffers,
	session,
	abortSignal,
	debug = false,
	sequence = false,
	webgpu = true,
	input,
	output,
	...taskSettings
}: {
	/** Log the raw output from the neural network */
	debug?: undefined | boolean;
	input: { width: number; height: number; name: string; normalized: boolean };
	output: {
		name: string;
		shape: ModelDetectionOutputShapes;
		layout?: 'box-major' | 'attribute-major';
	};
	abortSignal?: AbortSignal | undefined;
	buffers: ArrayBuffer[];
	session: import('onnxruntime-web').InferenceSession;
	sequence?: boolean;
	webgpu?: boolean;
}): Promise<[BB[][], number[][], number, ort.Tensor]> {
	/*Effectue une inférence de détection sur une ou plusieurs images. 
    -------------inputs----------------
        files : liste de fichiers images
        model : modèle ONNX de détection
            in : [batch,3,640,640]
            out : [batch * 5 (x,y,w,h,conf) * 8400 (le nb de bouding boxes)]
                l'out est sous la forme [xxxxxx,yyyyyy,wwwwww,hhhhhh,confconfconf, (et recommence pr le prochain batch)]
        img_proceed : objet contenant les informations sur l'avancement de l'inférence
            forme : {state : "string", nb : int, time : float}
        sequence : booléen, si il est faux, alors on affiche les informations sur l'inférence,
            sinon, on pars du principe que le programme qui l'appel (inferSequentialy) s'occupe de l'affichage
        webgpu : booléen, si vrai, on utilise l'execution provider webgpu, sinon, on utilise wasm

    -------------outputs----------------
        boundingboxes : liste de bounding boxes 
            forme : [each image [each box [x,y,w,h]]]
        bestScores : liste des meilleurs scores pour chaque box 
            forme : [each image [each box score]]
        start : temps de départ de l'inférence
        inputTensor : tensor d'entrée de l'inférence 
            (pour pouvoir l'utiliser plus tard et pas avoir à load 35 fois les images)
    */

	if (webgpu) {
		console.warn('webgpu not implemented yet, using wasm');
	}
	if (!session) {
		throw new Error('Model not loaded');
	}
	let start = -1;
	if (!sequence) {
		start = Date.now();
	}

	const inputTensor = await loadImagesToTensor(buffers, {
		...input,
		abortSignal,
	});

	const result = await runModel<'float32'>({
		model: session,
		input: inputTensor,
		layers: taskSettings,
		debug,
	});

	const bbs = mapToBoxes(await result.getData(), {
		shape: output.shape,
		layout: output.layout ?? 'box-major',
		batchsize: buffers.length,
		minConfidence: NUMCONF,
		abortSignal,
	});

	const [boundingboxes, bestScores] = bbs;

	return [boundingboxes, bestScores, start, inputTensor];
}

export function mapToBoxes(
	output: Float32Array,
	{
		shape,
		layout,
		batchsize,
		minConfidence,
		abortSignal,
	}: {
		shape: ModelDetectionOutputShapes;
		layout: 'box-major' | 'attribute-major';
		batchsize: number;
		minConfidence: number;
		abortSignal?: AbortSignal | undefined;
	}
): [BB[][], number[][]] {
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
	const resolveBoundingBoxShape = boundingBoxShapeResolver(shape);

	let bestBoxes: BB[][] = [];
	let bestScores: number[][] = [];

	const numAtoms = shape.length;

	// Attribute-major layout: [batch, numAtoms, numCandidates], e.g. a raw
	// ultralytics YOLO export [1, 5, 8400] with shape [cx, cy, w, h, score].
	// Each attribute (cx, cy, w, h, score) is a contiguous row of numCandidates
	// values, so a single box's atoms are NOT contiguous in the flat array.
	if (layout === 'attribute-major') {
		const numCandidates = output.length / (batchsize * numAtoms);
		for (let k = 0; k < batchsize; k++) {
			abortSignal?.throwIfAborted();
			const blockStart = k * numAtoms * numCandidates;

			let candidates: Candidate[] = [];
			// Reused across candidates to avoid allocating one array per box
			const suboutput = new Array(numAtoms);

			for (let j = 0; j < numCandidates; j++) {
				abortSignal?.throwIfAborted();
				for (let a = 0; a < numAtoms; a++) {
					suboutput[a] = output[blockStart + a * numCandidates + j];
				}
				const { score, x, y, w, h } = resolveBoundingBoxShape(0, suboutput);
				if (score > minConfidence) {
					candidates.push({ box: [x, y, w, h], score });
				}
			}

			// The raw export has no NMS baked in, so deduplicate overlapping boxes
			const kept = nms(candidates, 0.5);
			bestBoxes.push(kept.map(({ box }) => box));
			bestScores.push(kept.map(({ score }) => score));
		}
		return [bestBoxes, bestScores];
	}

	// Box-major layout (default): [batch, numCandidates, numAtoms], e.g.
	// [1, 300, 6] with shape [sx, sy, ex, ey, score, _]. Each box's atoms are
	// contiguous, and the tail is zero-padded (all-zero box marks the end).
	const suboutputSize = numAtoms;
	let boundingBoxesCount = output.length / suboutputSize;

	for (let k = 0; k < batchsize; k++) {
		let bestPerImageBoxes: BB[] = [];
		let bbScores: number[] = [];

		let suboutput = output.slice(
			k * boundingBoxesCount * suboutputSize,
			(k + 1) * boundingBoxesCount * suboutputSize
		);

		for (let i = 0; i < suboutput.length; i += suboutputSize) {
			abortSignal?.throwIfAborted();

			const { score, x, y, w, h } = resolveBoundingBoxShape(i, suboutput);

			if (x == 0 && y == 0 && w == 0 && h == 0) {
				break;
			}

			if (score > minConfidence) {
				bestPerImageBoxes.push([x, y, w, h]);
				bbScores.push(score);
			}
		}

		bestBoxes.push(bestPerImageBoxes);
		bestScores.push(bbScores);
	}
	return [bestBoxes, bestScores];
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
	let x1 = Math.max(bb1[0], bb2[0]);
	let y1 = Math.max(bb1[1], bb2[1]);
	let x2 = Math.min(bb1[0] + bb1[2], bb2[0] + bb2[2]);
	let y2 = Math.min(bb1[1] + bb1[3], bb2[1] + bb2[3]);

	let intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
	let union = bb1[2] * bb1[3] + bb2[2] * bb2[3] - intersection;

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
		const [cx, cy, w, h] = candidate.box;
		const suppressed = kept.some((k) => {
			const [kcx, kcy, kw, kh] = k.box;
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
				{ box: [10, 10, 20, 20], score: 0.9 },
				{ box: [11, 11, 20, 20], score: 0.8 }, // overlaps the first
				{ box: [100, 100, 20, 20], score: 0.7 }, // far away
			],
			0.5
		);
		expect(kept).toEqual([
			{ box: [10, 10, 20, 20], score: 0.9 },
			{ box: [100, 100, 20, 20], score: 0.7 },
		]);
	});
}
