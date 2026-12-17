import type * as DB from '#lib/database.js';
import type { DatabaseHandle } from '#lib/idb.svelte.js';
import type { NamespacedMetadataID } from '#lib/schemas/common.js';
import type { NeuralModelSelector } from '#lib/schemas/sessions.js';
import type { PROCEDURES } from '#worker/procedures.ts';
import type { SwarpcClient } from 'swarpc';

import * as ort from 'onnxruntime-web';

import { assertHardwareRequirements } from '#lib/hardware-requirements.ts';
import { databaseHandle } from '#lib/idb.svelte.js';
import { HardwareRequirements } from '#lib/schemas/constraints.js';
import { ModelSettings } from '#lib/schemas/neural.js';
import { accessBytes } from '#lib/storage/utils.ts';
import { fetchHttpRequest, progressSplitter, switchValue } from '#lib/utils.ts';

import { loadClassmapping } from './classmapping';

// nombre de threads pour wasm
ort.env.wasm.numThreads = 1;

ort.env.webgpu.profiling = { mode: 'default' };
ort.env.wasm.wasmPaths = {
	// @ts-expect-error nécéssaire sinon ça casse
	'ort-wasm-simd-threaded.wasm': '/ort-wasm-simd-threaded.wasm',
};

export type InferenceTask = 'detection' | 'classification';

/* 
il est thecniquement possible d'utiliser le webgpu, mais c'est pas encore implémenté, 
de plus ça se lance que sur chrome, avec la commande linux mettant les flags : 
 google-chrome-stable --enable-unsafe-webgpu --enable-features=Vulkan
*/

/**
 * @returns  ID of the inference session
 */
export async function loadModel({
	db,
	swarpc,
	selector,
	metadataId,
	task,
	alreadyLoadedSessions = new Set(),
	/** Try using web gpu EP */
	enableWebGPU,
	/** called everytime the progress changes */
	onProgress,
	/** signal to abort the loading */
	abortSignal,
}: {
	onProgress: (p: number) => void;
	abortSignal: AbortSignal;
	db: DatabaseHandle;
	task: InferenceTask;
	swarpc: SwarpcClient<typeof PROCEDURES>;
	enableWebGPU: boolean;
	metadataId: NamespacedMetadataID;
	alreadyLoadedSessions: Set<string>;
	selector: (typeof NeuralModelSelector)['infer'];
}): Promise<string | undefined> {
	onProgress ??= () => {};
	const splitProgress = progressSplitter('model', 0.8, 'classmapping', 0.1, 'loading');
	const config = await modelSettings(db, selector);

	abortSignal?.throwIfAborted();

	if (!config) return;

	if (config.requirements) {
		await assertHardwareRequirements(config.requirements);
	}

	abortSignal?.throwIfAborted();

	const id = await inferenceModelId(db, selector);

	abortSignal?.throwIfAborted();

	if (alreadyLoadedSessions.has(id)) return;

	const existingSession = await swarpc.inferenceSessionId.broadcast.once
		.orThrow(task)
		.catch((e) => {
			console.error(e);
			if (e instanceof AggregateError) {
				console.error('Aggregate error occurred:', e.errors);
			}
			throw new Error(`Failed to get existing inference session for task ${task}: ${e}`);
		});

	abortSignal?.throwIfAborted();

	if (existingSession.every((loadedSession) => loadedSession === id)) {
		console.debug(`Model ${task} already loaded with ID ${id} on all nodes`);
		return id;
	}

	const model = await downloadModel(db, selector, {
		signal: abortSignal,
		cacheAs: 'model',
		onProgress({ transferred, total }) {
			onProgress(splitProgress('model', transferred / total));
		},
	});

	let classmapping: Array<string | null> | undefined = undefined;
	if (
		config.purpose === 'classification' ||
		(config.purpose === 'detection' && config.input.type === 'audio')
	) {
		classmapping = await loadClassmapping(databaseHandle(), metadataId, config, {
			signal: abortSignal,
			onProgress(done, total) {
				onProgress(splitProgress('classmapping', done / total));
			},
		});
	} else {
		onProgress(splitProgress('classmapping', 1));
	}

	return new Promise<string>(async (resolve, reject) => {
		abortSignal?.addEventListener('abort', () => {
			reject(abortSignal!.reason);
		});

		const loaded = await swarpc.loadModel.broadcast.once.orThrow({
			task,
			model,
			classmapping,
			selector: $state.snapshot(selector),
			inferenceSessionId: id,
			enableWebGPU,
		});

		if (!loaded.every(Boolean)) {
			throw new Error(`Failed to load model for task ${task}`);
		}

		onProgress(splitProgress('loading', 1));

		resolve(id);
	});
}

export async function inferenceModelId(
	db: DatabaseHandle,
	selector: typeof NeuralModelSelector.infer
): Promise<string> {
	/** @type {Array<string|undefined>} */
	let components: Array<string | undefined> = [];

	switch (selector.kind) {
		case 'protocol': {
			const metadata = await db.get('Metadata', selector.metadataId);
			if (!metadata?.infer || !('neural' in metadata.infer)) {
				throw new Error(`Invalid metadata ${selector.metadataId} for neural inference`);
			}

			const settings = metadata.infer.neural[selector.i];
			if (!settings) throw new Error(`Metadata has no model #${selector.i + 1}`);

			// Include name cuz two different models could have the same
			// source but a different classmapping config
			// simply adding the classmapping url doesnt work
			// cuz two models could have the same classmapping url
			// but a different postprocess()
			components = [selector.metadataId, settings.name];

			if (typeof settings.model === 'string') {
				components = [...components, 'GET', settings.model];
			} else {
				components = [
					...components,
					settings.model.method,
					settings.model.url,
					...Object.entries(settings.model.headers ?? {})
						.sort(([a], [b]) => a.localeCompare(b))
						.map(([k, v]) => `${k}:${v}`),
				];
			}

			break;
		}

		case 'custom': {
			const custom = await db.get('CustomNeuralNetwork', selector.id);
			if (!custom) throw new Error(`Custom neural network ${selector.id} not found`);

			components = ['custom', custom.id];
			break;
		}

		case 'disabled': {
			throw new Error(`Cannot compute model ID for disabled selector`);
		}
	}

	return components.filter(Boolean).join('|');
}

export async function runModel<
	O extends ort.Tensor.Type,
	I extends ort.Tensor.Type = ort.Tensor.Type,
>({
	model,
	input,
	layers,
	debug,
}: {
	model: ort.InferenceSession;
	input: ort.TypedTensor<I>;
	layers?: {
		input?: { name?: string | undefined } | undefined;
		output?: { name?: string | undefined } | undefined;
	};
	debug?: boolean;
}): Promise<ort.TypedTensor<O>> {
	const inputName = layers?.input?.name ?? model.inputNames[0];
	const outputName = layers?.output?.name ?? model.outputNames[0];

	// TODO figure out a way to use the abortSignal while running the inference
	const outputTensor = await model.run({ [inputName]: input });

	// TODO once we fixed the output name for all models, remove the ??
	const output = outputTensor[outputName] ?? outputTensor[model.outputNames[0]];

	if (debug) {
		console.debug(`Finished inference, output is`, output.data);
	}

	return output as ort.TypedTensor<O>;
}

export async function modelSettings(
	db: DatabaseHandle,
	selector: typeof NeuralModelSelector.infer
): Promise<undefined | typeof ModelSettings.infer> {
	switch (selector.kind) {
		case 'protocol': {
			const metadata = await db.get('Metadata', selector.metadataId);
			if (!metadata) throw new Error(`Métadonnée ${selector.metadataId} introuvable`);

			switch (metadata.type) {
				case 'boundingbox': {
					const settings = metadata.infer?.neural?.[selector.i];
					if (!settings) return;

					return ModelSettings.from({ purpose: 'detection', ...settings });
				}
				case 'enum': {
					const settings = metadata.infer?.neural?.[selector.i];
					if (!settings) return;

					return ModelSettings.from({ purpose: 'classification', ...settings });
				}
			}

			throw new Error(
				`L'inférence neuronale n'existe pas sur les métadonnées de type ${metadata.type} (${metadata.label || metadata.id})`
			);
		}

		case 'custom': {
			const custom = await db.get('CustomNeuralNetwork', selector.id);
			if (!custom) throw new Error(`Custom neural network ${selector.id} not found`);

			return ModelSettings.from(custom);
		}

		case 'disabled': {
			return undefined;
		}
	}
}

export async function downloadModel(
	db: DatabaseHandle,
	selector: typeof NeuralModelSelector.infer,
	fetchSettings: {
		signal?: AbortSignal | undefined;
		cacheAs?: 'model';
		onProgress: (info: { transferred: number; total: number }) => void;
	}
): Promise<Uint8Array> {
	switch (selector.kind) {
		case 'protocol': {
			const metadata = await db.get('Metadata', selector.metadataId);
			if (!metadata?.infer || !('neural' in metadata.infer)) {
				throw new Error(`Invalid metadata ${selector.metadataId} for neural inference`);
			}

			const config = metadata.infer.neural[selector.i];
			if (!config) {
				throw new Error(
					`Metadata ${selector.metadataId} has no neural model #${selector.i + 1}`
				);
			}

			return fetchHttpRequest(config.model, fetchSettings)
				.then((response) => response.arrayBuffer())
				.then((buffer) => new Uint8Array(buffer));
		}

		case 'custom': {
			const custom = await db.get('CustomNeuralNetwork', selector.id);
			if (!custom) throw new Error(`Custom neural network ${selector.id} not found`);

			switch (custom.source) {
				case 'local': {
					return accessBytes('CustomNeuralNetwork', selector.id).then(
						(buffer) => new Uint8Array(buffer)
					);
				}

				case 'remote': {
					return fetchHttpRequest(custom.url, fetchSettings)
						.then((response) => response.arrayBuffer())
						.then((buffer) => new Uint8Array(buffer));
				}
			}
		}

		case 'disabled': {
			throw new Error(`Cannot download model for disabled neural selector`);
		}
	}
}
