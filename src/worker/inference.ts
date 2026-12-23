/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import type { InferenceTask } from '#lib/neural/models.js';

import { dequal } from 'dequal';
import * as ort from 'onnxruntime-web/webgpu';

import { FULL_IMAGE_CROPBOX } from '#lib/boundingboxes.js';
import { Schemas, Tables } from '#lib/database.js';
import {
	getMetadataValue,
	serializeMetadataValue,
	storeMetadataValue,
} from '#lib/metadata/index.js';
import { classifyAudio, classifyImages } from '#lib/neural/classification.js';
import { inferAudioBoundingBoxes, inferImageBoundingBoxes } from '#lib/neural/detection.js';
import { modelSettings } from '#lib/neural/models.js';
import { ModelSettings } from '#lib/schemas/neural.js';
import { resolveObjectWithBytes } from '#lib/storage/utils.js';
import { switchValue } from '#lib/utils.js';
import { supportsWebGPU } from '#lib/webgpu.js';

import { openDatabase, swarp } from './index.js';

interface InferenceSession {
	onnx: ort.InferenceSession;
	executionProviders: ort.InferenceSession.ExecutionProviderConfig[];
	id: string;
	task: 'detection' | 'classification';
	classmapping: undefined | Array<string | null>;
	settings: typeof ModelSettings.infer;
}

/**
 * Keyed by inferenceSessionId
 */
const inferenceSessions = new Map<string, InferenceSession>();

/**
 * Map from task to latest inferenceSessionId
 */
const latestSessionIdByTask = new Map<InferenceTask, string>();

swarp.loadModel(
	async ({ task, selector, model, classmapping, inferenceSessionId: id, enableWebGPU }) => {
		const db = await openDatabase();

		const settings = await modelSettings(db, selector);

		if (!settings) throw new Error(`Aucun modèle valide n'est sélectionné`);

		if (settings.webgpu === 'only' && !(await supportsWebGPU())) {
			throw new Error(
				`Ce modèle supporte uniquement l'exécution sur GPU (WebGPU), mais ton navigateur ne supporte pas cela`
			);
		}

		const executionProviders = switchValue(settings.webgpu, {
			only: ['webgpu'],
			unsupported: ['wasm'],
			ok: enableWebGPU && (await supportsWebGPU()) ? ['webgpu', 'wasm'] : ['wasm'],
		});

		const already = inferenceSessions.get(id);

		// If the worker already has a session with this id, treat the request as a no-op.
		// This makes loadModel idempotent and avoids reloading the same model on
		// repeated client requests (e.g., when components remount on tab switches).
		// We still need to re-load the model though, if the execution providers change
		if (already && dequal(already.executionProviders, executionProviders)) {
			inferenceSessions.set(id, { ...already, settings });
		} else {
			const onnx = await ort.InferenceSession.create(model, {
				// logSeverity: 0,
				executionProviders,
			});

			if (!onnx) throw new Error('Impossible de charger le modèle ONNX');

			inferenceSessions.set(id, {
				id,
				task,
				onnx,
				settings,
				classmapping,
			});
		}

		latestSessionIdByTask.set(task, id);
		return true;
	}
);

swarp.inferenceSessionId(async (task) => latestSessionIdByTask.get(task) ?? null);

swarp.inferBoundingBoxes(async ({ kind, fileId }, _, tools) => {
	const sessionId = latestSessionIdByTask.get('detection');
	const session = sessionId ? inferenceSessions.get(sessionId) : undefined;
	if (!session) {
		throw new Error('Modèle de détection non chargé');
	}

	const { input, output } = session.settings;

	const db = await openDatabase();
	tools.abortSignal?.throwIfAborted();

	switch (kind) {
		case 'image': {
			if (input.type !== 'image' && input.type !== undefined) {
				throw new Error(`Modèle non adapté pour traiter des images`);
			}

			const file = await resolveObjectWithBytes(db, 'ImageFile', fileId);
			if (!file) {
				throw new Error(`Fichier avec l'ID ${fileId} non trouvé`);
			}

			return Array.fromAsync(
				inferImageBoundingBoxes({
					input,
					output,
					abortSignal: tools.abortSignal,
					debug: sessionId?.includes('|custom|'),
					buffers: [file.bytes],
					session: session.onnx,
				})
			);
		}

		case 'audio': {
			if (input.type !== 'audio') {
				throw new Error(`Modèle non adapté pour traiter de l'audio`);
			}

			const file = await db.get('AudioFile', fileId);
			if (!file) {
				throw new Error(`Fichier avec l'ID ${fileId} non trouvé`);
			}

			return Array.fromAsync(
				inferAudioBoundingBoxes({
					input,
					output,
					abortSignal: tools.abortSignal,
					debug: sessionId?.includes('|custom|'),
					audioFile: Tables.AudioFile.from(file),
					model: session.onnx,
				})
			);
		}
	}
});

swarp.classify(async ({ kind, subjectId, metadataIds, inferenceSessionId }, _, tools) => {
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

	const { input, output } = session.settings;

	switch (kind) {
		case 'image': {
			if (input.type !== 'image' && input.type !== undefined) {
				throw new Error(`Modèle non adapté pour classifier une image`);
			}

			const file = await resolveObjectWithBytes(db, 'ImageFile', subject.fileId);

			if (!file) {
				throw new Error(`Fichier image ${subject.fileId} non trouvé`);
			}

			for await (const scores of classifyImages({
				input: { ...input, crop: cropbox },
				output,
				images: [file.bytes],
				classmapping: session.classmapping,
				model: session.onnx,
				abortSignal: tools.abortSignal,
				// debug: inferenceSessionId?.includes('|custom|'),
				// XXX: DONT MERGE
				debug: true,
			})) {
				const selection = scores.filter((o) => o.selected);
				const [best, ...others] = selection;

				await storeMetadataValue({
					db,
					type: 'enum',
					abortSignal: tools.abortSignal,
					metadataId: metadataIds.target,
					subjectId: subjectId,
					value: best.key,
					confidence: best.score,
					alternatives: others.map((o) => o.key),
					confidences: Object.fromEntries(
						scores
							.filter((o) => o.key === best.key)
							.map((o) => [serializeMetadataValue(o.key), o.score])
					),
				});
			}

			break;
		}

		case 'audio': {
			if (input.type !== 'audio') {
				throw new Error(`Modèle non adapté pour classifier de l'audio`);
			}

			const file = await db.get('AudioFile', subject.fileId);
			if (!file) {
				throw new Error(`Fichier audio ${subject.fileId} non trouvé`);
			}

			const results = await classifyAudio({
				input: { ...input, crop: cropbox },
				output,
				audioFile: Tables.AudioFile.from(file),
				model: session.onnx,
				abortSignal: tools.abortSignal,
				classmapping: session.classmapping,
				debug: inferenceSessionId?.includes('|custom|'),
			});

			const [best, ...others] = results.filter((o) => o.selected);

			if (!best) return {};

			await storeMetadataValue({
				db,
				type: "enum",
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
