/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import type { PROCEDURES } from './procedures.js';

import * as ort from 'onnxruntime-web/webgpu';

import { FULL_IMAGE_CROPBOX } from '#lib/boundingboxes.js';
import { Schemas } from '#lib/database.js';
import { imageId } from '#lib/images.js';
import {
	getMetadataValue,
	serializeMetadataValue,
	storeMetadataValue,
} from '#lib/metadata/index.js';
import { inferImageBoundingBoxes } from '#lib/neural/boundingboxes.js';
import { classifyImages } from '#lib/neural/classification.js';
import { loadImagesToTensor } from '#lib/neural/images.js';
import { ModelOutputEnum } from '#lib/schemas/neural.js';
import { resolveObjectWithBytes } from '#lib/storage/utils.js';
import { compareBy, throwError } from '#lib/utils.js';
import { supportsWebGPU } from '#lib/webgpu.js';

import { openDatabase, swarp } from './index.js';

interface InferenceSession {
	onnx: import('onnxruntime-web/webgpu').InferenceSession;
	id: string;
	task: string;
	classmapping?: Array<string | null>;
}

type InferenceTask = (typeof PROCEDURES.loadModel.input.infer)['task'];

/**
 * Keyed by inferenceSessionId
 */
const inferenceSessions = new Map<string, InferenceSession>();

/**
 * Map from task to latest inferenceSessionId
 */
const latestSessionIdByTask = new Map<InferenceTask, string>();

swarp.loadModel(async ({ task, model, classmapping, inferenceSessionId: id, enableWebGPU }) => {
	// If the worker already has a session with this id, treat the request as a no-op.
	// This makes loadModel idempotent and avoids reloading the same model on
	// repeated client requests (e.g., when components remount on tab switches).
	if (inferenceSessions.has(id)) {
		latestSessionIdByTask.set(task, id);
		return true;
	}

	const onnx = await ort.InferenceSession.create(model, {
		// logSeverityLevel: 0,
		executionProviders:
			enableWebGPU && (await supportsWebGPU()) ? ['webgpu', 'wasm'] : ['wasm'],
	});

	if (!onnx) throw new Error('Impossible de charger le modèle ONNX');

	const session: InferenceSession = { id, task, onnx };

	if (classmapping) {
		session.classmapping = classmapping;
	}

	inferenceSessions.set(id, session);
	latestSessionIdByTask.set(task, id);
	return true;
});

swarp.inferenceSessionId(async (task) => latestSessionIdByTask.get(task) ?? null);

swarp.inferBoundingBoxes(async ({ fileId, taskSettings }, _, tools) => {
	const sessionId = latestSessionIdByTask.get('detection');
	const session = sessionId ? inferenceSessions.get(sessionId)?.onnx : undefined;
	if (!session) {
		throw new Error('Modèle de détection non chargé');
	}

	const inputName = session.inputNames[0];
	const outputName = taskSettings.output.name ?? 'output0';
	const inferenceSettings = {
		...taskSettings,
		input: {
			...taskSettings.input,
			name: taskSettings.input.name ?? inputName,
		},
		output: {
			...taskSettings.output,
			name: outputName,
		},
	};

	const db = await openDatabase();
	tools.abortSignal?.throwIfAborted();

	const file = await resolveObjectWithBytes(db, 'ImageFile', fileId);
	if (!file) {
		throw new Error(`Fichier avec l'ID ${fileId} non trouvé`);
	}

	const [[boxes], [scores]] = await inferImageBoundingBoxes({
		...inferenceSettings,
		...(tools.abortSignal ? { abortSignal: tools.abortSignal } : {}),
		debug: sessionId?.includes('|custom|'),
		buffers: [file.bytes],
		session,
	});

	return { boxes, scores };
});

swarp.classify(async ({ imageId, metadataIds, settings, inferenceSessionId }, _, tools) => {
	tools.abortSignal?.throwIfAborted();

	const db = await openDatabase();

	tools.abortSignal?.throwIfAborted();
	const image = Schemas.Image.assert(await db.get('Image', imageId));

	// Use the specified inference session, or fall back to the latest classification session
	const session = inferenceSessions.get(
		inferenceSessionId || latestSessionIdByTask.get('classification') || ''
	);

	if (!session) {
		throw new Error(`Session d'inférence ${inferenceSessionId} introuvable`);
	}

	if (!session.classmapping) {
		throw new Error("Le modèle de classification n'a pas de classmapping associé");
	}

	if (!image.fileId) {
		throw new Error(`L'image ${imageId} n'a pas d'ImageFile associé`);
	}

	const file = await resolveObjectWithBytes(db, 'ImageFile', image.fileId);

	if (!file) {
		throw new Error(`Fichier avec l'ID ${image.fileId} non trouvé`);
	}

	const cropbox =
		getMetadataValue(image, 'boundingbox', metadataIds.cropbox)?.value ?? FULL_IMAGE_CROPBOX;

	console.debug('Classifying', image.id, 'with cropbox', cropbox);

	tools.abortSignal?.throwIfAborted();

	for await (const scores of classifyImages({
		input: { ...settings.input, crop: cropbox },
		output: settings.output,
		images: [file.bytes],
		classmapping: session.classmapping,
		model: session.onnx,
		abortSignal: tools.abortSignal,
		debug: inferenceSessionId?.includes('|custom|'),
	})) {
		const [best, ...others] = scores;

		await storeMetadataValue({
			db,
			abortSignal: tools.abortSignal,
			metadataId: metadataIds.target,
			subjectId: imageId,
			value: best.key,
			confidence: best.score,
			alternatives: others.map((o) => o.key),
			confidences: Object.fromEntries(
				others.map((o) => [serializeMetadataValue(o.key), o.score])
			),
		});
	}

	return {};
});

swarp.classifyAudio(async ({ soundId, metadataIds, settings, inferenceSessionId }, _, tools) => {
	tools.abortSignal?.throwIfAborted();

	const db = await openDatabase();

	const sound = Schemas.Sound.assert(await db.get('Sound', soundId));

	tools.abortSignal?.throwIfAborted();

	// Use the specified inference session, or fall back to the latest classification session
	const session = inferenceSessions.get(
		inferenceSessionId || latestSessionIdByTask.get('classification') || ''
	);

	if (!session) {
		throw new Error(`Session d'inférence ${inferenceSessionId} introuvable`);
	}

	if (!session.classmapping) {
		throw new Error("Le modèle de classification n'a pas de classmapping associé");
	}

	if (!sound.fileId) {
		throw new Error(`Sound ${soundId} has no AudioFile`);
	}

	const file = await resolveObjectWithBytes(db, 'AudioFile', sound.fileId);

	if (!file) {
		throw new Error(`Fichier avec l'ID ${sound.fileId} non trouvé`);
	}

	console.debug('Classifying', sound.id);
});
