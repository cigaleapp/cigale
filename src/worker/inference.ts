/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import type { PROCEDURES } from './procedures.js';

import * as ort from 'onnxruntime-web/webgpu';

import { FULL_IMAGE_CROPBOX } from '#lib/boundingboxes.js';
import { Schemas, Tables } from '#lib/database.js';
import {
	getMetadataValue,
	serializeMetadataValue,
	storeMetadataValue,
} from '#lib/metadata/index.js';
import { inferImageBoundingBoxes } from '#lib/neural/boundingboxes.js';
import { classifyAudio, classifyImages } from '#lib/neural/classification.js';
import { accessBytes, resolveObjectWithBytes } from '#lib/storage/utils.js';
import { switchValue } from '#lib/utils.js';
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

swarp.inferBoundingBoxes(async ({ kind, fileId, settings }, _, tools) => {
	const sessionId = latestSessionIdByTask.get('detection');
	const session = sessionId ? inferenceSessions.get(sessionId)?.onnx : undefined;
	if (!session) {
		throw new Error('Modèle de détection non chargé');
	}

	const db = await openDatabase();
	tools.abortSignal?.throwIfAborted();

	switch (kind) {
		case 'image': {
			if (settings.input.type !== 'image') {
				throw new Error(`Modèle non adapté pour traiter des images`);
			}

			const file = await resolveObjectWithBytes(db, 'ImageFile', fileId);
			if (!file) {
				throw new Error(`Fichier avec l'ID ${fileId} non trouvé`);
			}

			return Array.fromAsync(
				inferImageBoundingBoxes({
					...settings,
					abortSignal: tools.abortSignal,
					debug: sessionId?.includes('|custom|'),
					buffers: [file.bytes],
					session,
				})
			);
		}

		case 'audio': {
			if (settings.input.type !== 'audio') {
				throw new Error(`Modèle non adapté pour traiter de l'audio`);
			}

			const file = await Tables.AudioFile.from(await db.get('AudioFile', fileId));
			if (!file) {
				throw new Error(`Fichier avec l'ID ${fileId} non trouvé`);
			}

			return Array.fromAsync(
				inferAudioBoundingBoxes({
					...settings,
					abortSignal: tools.abortSignal,
					debug: sessionId?.includes('|custom|'),
					audioFile: file,
					model: session.onnx,
					classmapping: session.classmapping,
				})
			);
		}
	}

	return { boxes, scores };
});

swarp.classify(async ({ kind, subjectId, metadataIds, settings, inferenceSessionId }, _, tools) => {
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

	const db = await openDatabase();

	tools.abortSignal?.throwIfAborted();

	const subject =
		kind === 'image'
			? Schemas.Image.assert(await db.get('Image', subjectId))
			: Schemas.Sound.assert(await db.get('Sound', subjectId));

	if (!subject.fileId) {
		throw new Error(`L'${kind} ${subjectId} n'a pas de fichier associé`);
	}

	const cropbox =
		getMetadataValue(subject, 'boundingbox', metadataIds.cropbox)?.value ?? FULL_IMAGE_CROPBOX;

	console.debug('Classifying', subject.id, 'with cropbox', cropbox);

	tools.abortSignal?.throwIfAborted();

	switch (kind) {
		case 'image': {
			if (settings.input.type !== 'image') {
				throw new Error(`Modèle non adapté pour classifier une image`);
			}

			const file = await resolveObjectWithBytes(db, 'ImageFile', subject.fileId);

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
					subjectId: subjectId,
					value: best.key,
					confidence: best.score,
					alternatives: others.map((o) => o.key),
					confidences: Object.fromEntries(
						others.map((o) => [serializeMetadataValue(o.key), o.score])
					),
				});
			}

			break;
		}

		case 'audio': {
			if (settings.input.type !== 'audio') {
				throw new Error(`Modèle non adapté pour classifier de l'audio`);
			}

			const file = await Tables.AudioFile.from(await db.get('AudioFile', subject.fileId));

			const [best, ...others] = await classifyAudio({
				input: { ...settings.input, crop: cropbox },
				output: settings.output,
				audioFile: file,
				model: session.onnx,
				abortSignal: tools.abortSignal,
				classmapping: sessoin.classmapping,
				debug: inferenceSessionId?.includes('|custom|'),
			});

			await storeMetadataValue({
				db,
				abortSignal: tools.abortSignal,
				metadataId: metadataIds.target,
				subjectId,
				value: best.key,
				confidence: best.score,
				alternatives: others.map((o) => o.key),
				confidences: Object.fromEntries(
					others.map((o) => [serializeMetadataValue(o.key), o.score])
				),
			});

			break;
		}
	}

	return {};
});
