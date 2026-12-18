import type * as DB from '#lib/database.js';
import type { RuntimeValue } from '#lib/schemas/metadata.js';
import type { ModelInputImage } from '#lib/schemas/neural.js';
import type { Tuple } from '#lib/utils.js';

import * as ort from 'onnxruntime-web';

import { ModelInputAudio, ModelOutputClassification } from '#lib/schemas/neural.js';
import { avg, compareBy, range, zip } from '#lib/utils.js';

import { loadAudioFileToTensors } from './audio.js';
import { loadImagesToTensor, preprocessTensor } from './images.js';
import { runModel } from './models.js';

// TODO(#2349): dont hardcode
const STD: Tuple<number, 3> = [0.229, 0.224, 0.225]; // valeurs de normalisation pour la classification
const MEAN: Tuple<number, 3> = [0.485, 0.456, 0.406]; // valeurs de normalisation pour la classification

export type ScoredClass = { key: string; score: number };

/**
 * @returns  scores for each class in each image
 */
export async function* classifyImages({
	input,
	output,
	images,
	model,
	abortSignal,
	classmapping,
	debug = false,
}: {
	input: typeof ModelInputImage.infer & { crop: RuntimeValue<'boundingbox'> };
	output?: typeof ModelOutputClassification.infer | undefined;
	images: ArrayBuffer[];
	model: ort.InferenceSession;
	abortSignal?: AbortSignal | undefined;
	classmapping: Array<string | null>;
	debug?: undefined | boolean;
}): AsyncIterable<ScoredClass[]> {
	let tensor = await loadImagesToTensor(images, input);

	try {
		tensor = await preprocessTensor(tensor, {
			...input,
			mean: MEAN,
			stddev: STD,
			abortSignal,
			pixelValues: input.normalized ? '0-1' : '0-255',
		});

		const result = await runModel<'float32'>({
			model,
			input: tensor,
			layers: { input, output },
			debug,
		});

		abortSignal?.throwIfAborted();

		const data = await result.getData();
		const scoresCount = Math.ceil(result.size / images.length);

		for (const i of range(images.length)) {
			yield mapClassificationScores({
				scores: [...data.slice(i, i * scoresCount)],
				settings: output,
				classmapping,
				abortSignal,
			});
		}
	} finally {
		tensor.dispose();
	}
}

export async function classifyAudio({
	input,
	output,
	audioFile,
	model,
	abortSignal,
	classmapping,
	debug = false,
}: {
	input: typeof ModelInputAudio.infer & { crop: RuntimeValue<'boundingbox'> };
	output?: typeof ModelOutputClassification.infer | undefined;
	audioFile: DB.AudioFile;
	model: ort.InferenceSession;
	abortSignal?: AbortSignal | undefined;
	classmapping: Array<string | null>;
	debug?: undefined | boolean;
}) {
	/** one scores array for every chunk */
	const scores = [] as Array<number[]>;

	for await (const { tensor } of loadAudioFileToTensors(audioFile, {
		abortSignal,
		crop: input.crop,
		sampleRate: input.samplerate,
		chunkDuration: input.duration,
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

		const [, chunksize] = result.dims;

		for (let i = 0; i < result.size; i += chunksize) {
			scores.push([...values.slice(i, i + chunksize)]);
		}

		result.dispose();
	}

	const averageScores = [...zip(...scores).map((neuron) => avg(neuron))];

	return mapClassificationScores({
		scores: averageScores,
		classmapping,
		settings: output,
		abortSignal,
	});
}

export async function mapClassificationScores({
	scores,
	classmapping,
	settings,
	abortSignal,
}: {
	scores: number[];
	classmapping: Array<string | null>;
	settings: typeof ModelOutputClassification.infer | undefined;
	abortSignal?: AbortSignal | undefined;
}): Promise<ScoredClass[]> {
	const results = scores
		?.map((score, i) => ({
			score,
			key: classmapping[i],
		}))
		.filter((r): r is ScoredClass => Boolean(r.key))
		.sort(compareBy('score'))
		.reverse()
		.slice(0, 100);

	abortSignal?.throwIfAborted();

	if (!results?.length) {
		throw new Error("Le modèle de classification n'a retourné aucun résultat");
	}

	if (!settings?.select) {
		return results;
	}

	const selector = settings.select;

	const selection = await selector.evaluate({ neurons: results });

	console.debug(`Applied output.select to result of inference`, {
		selector: selector.toJSON(),
		selection,
	});

	if (!selection) throw new Error("La sélection (output.select) n'a pas renvoyé de résultat");

	return results.filter((result) => selection.includes(result.key));
}
