import type { HTTPRequest } from '#lib/database.js';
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
import { accessBytes } from '#lib/storage/utils.ts';
import { fetchHttpRequest, progressSplitter } from '#lib/utils.ts';

import { loadClassmapping } from './classmapping';

// nombre de threads pour wasm
ort.env.wasm.numThreads = 1;

ort.env.webgpu.profiling = { mode: 'default' };
ort.env.wasm.wasmPaths = {
	// @ts-expect-error nécéssaire sinon ça casse
	'ort-wasm-simd-threaded.wasm': '/ort-wasm-simd-threaded.wasm',
};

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
	protocolId,
	metadataId,
	alreadyLoadedSessions = new Set(),
	/** Try using web gpu EP */
	enableWebGPU,
	/** called everytime the progress changes */
	onProgress,
	/** signal to abort the loading */
	abortSignal,
}: {
	protocolId: string;
	onProgress: (p: number) => void;
	abortSignal: AbortSignal;
	db: DatabaseHandle;
	swarpc: SwarpcClient<typeof PROCEDURES>;
	metadataId: NamespacedMetadataID;
	enableWebGPU: boolean;
	alreadyLoadedSessions: Set<string>;
	selector: (typeof NeuralModelSelector)['infer'];
}): Promise<string | undefined> {
	onProgress ??= () => {};
	const splitProgress = progressSplitter('model', 0.8, 'classmapping', 0.1, 'loading');
	const metadata = await db.get('Metadata', metadataId);
	if (!metadata) return;
	if (!metadata.infer) return;
	if (!('neural' in metadata.infer)) return;

	const task =
		metadata.type === 'boundingbox' ? ('detection' as const) : ('classification' as const);

	if (selector.kind === 'disabled') return;

	const config =
		selector.kind === 'protocol'
			? metadata.infer.neural[selector.i]
			: selector.kind === 'custom'
				? await db.get('CustomNeuralNetwork', selector.id)
				: undefined;

	if (!config) return;

	if (config.requirements) {
		await assertHardwareRequirements(HardwareRequirements.assert(config.requirements));
	}

	const id = inferenceModelId(protocolId, config);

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

	if (existingSession.every((loadedSession) => loadedSession === id)) {
		console.debug(`Model ${task} already loaded with ID ${id} on all nodes`);
		return id;
	}

	const model =
		'source' in config && config.source === 'local'
			? await accessBytes('CustomNeuralNetwork', config).then((buf) => new Uint8Array(buf))
			: await fetchHttpRequest('model' in config ? config.model : config.url, {
					signal: abortSignal,
					cacheAs: 'model',
					onProgress({ transferred, total }) {
						onProgress(splitProgress('model', transferred / total));
					},
				})
					.then((response) => response.arrayBuffer())
					.then((buffer) => new Uint8Array(buffer));

	let classmapping: Array<string | null> | undefined = undefined;
	if ('classmapping' in config && Array.isArray(config.classmapping)) {
		// Custom models store the classmapping as a plain string[] (one entry
		// per output neuron), so it can be used directly without fetching.
		classmapping = config.classmapping;
	} else if (
		('classmapping' in config && config.classmapping) ||
		('classes' in config && config.classes)
	) {
		classmapping = await loadClassmapping(databaseHandle(), metadataId, config, {
			onProgress(done, total) {
				onProgress(splitProgress('classmapping', done / total));
			},
		});
	}

	const loaded = await swarpc.loadModel.broadcast.once.orThrow({
		task,
		model,
		classmapping,
		enableWebGPU: Boolean(enableWebGPU && config.webgpuReady),
		inferenceSessionId: id,
	});

	if (!loaded.every(Boolean)) {
		throw new Error(`Failed to load model for task ${task}`);
	}

	onProgress(splitProgress('loading', 1));

	return id;
}

export function inferenceModelId(
	protocolId: string,
	request: { model: DB.HTTPRequest } | { id: string }
): string {
	/** @type {Array<string|undefined>} */
	let components: Array<string | undefined> = [protocolId];

	if ('id' in request) {
		components = [...components, 'custom', request.id];
	} else {
		if (typeof request.model === 'string') {
			components = [...components, 'GET', request.model];
		} else {
			components = [
				...components,
				request.model.method,
				request.model.url,
				...Object.entries(request.model.headers ?? {})
					.sort(([a], [b]) => a.localeCompare(b))
					.map(([k, v]) => `${k}:${v}`),
			];
		}
	}

	return components.filter(Boolean).join('|');
}

if (import.meta.vitest) {
	const { test, expect } = import.meta.vitest;

	test('inferenceModelId', () => {
		const id1 = inferenceModelId('protocol1', {
			model: 'http://example.com/model.onnx',
		});
		const id2 = inferenceModelId('protocol1', {
			model: {
				url: 'http://example.com/model.onnx',
				method: 'GET',
				headers: { Authorization: 'Bearer token' },
			},
		});
		const id3 = inferenceModelId('protocol1', {
			model: {
				url: 'http://example.com/model.onnx',
				method: 'GET',
				headers: { 'X-Custom-Header': 'value', Authorization: 'Bearer token' },
			},
		});
		const id4 = inferenceModelId('protocol2', {
			id: 'feur',
		});

		expect(id1).toBe('protocol1|GET|http://example.com/model.onnx');
		expect(id2).toBe('protocol1|GET|http://example.com/model.onnx|Authorization:Bearer token');
		expect(id3).toBe(
			'protocol1|GET|http://example.com/model.onnx|Authorization:Bearer token|X-Custom-Header:value'
		);
		expect(id4).toBe('protocol2|custom|feur');
	});
}

export async function runModel<O extends ort.Tensor.Type>({
	model,
	input,
	layers,
	debug,
}: {
	model: ort.InferenceSession;
	input: ort.TypedTensor;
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
