import type { PROCEDURES } from '#worker/procedures.js';
import type { CancelablePromise, SwarpcClient } from 'swarpc';

import { RequestCancelledError } from 'swarpc';

import { databaseHandle, tables } from '#lib/idb.svelte.js';
import { storeMetadataErrors } from '#lib/metadata/storage.js';
import { inferenceModelId, modelSettings } from '#lib/neural/models.js';
import { metadataDefinitionComparator } from '#lib/protocols.js';
import { uiState } from '#lib/uistate.svelte.js';
import { safeJSONStringify, switchValue } from '#lib/utils.js';

/**
 * Classifies an image using the current protocol with all configured classification models.
 */
export async function classifyMedia(
	swarpc: SwarpcClient<typeof PROCEDURES>,
	subjectId: string,
	cancellers: undefined | Map<string, CancelablePromise['cancel']>
) {
	if (!uiState.currentProtocol) {
		throw new Error('Aucun protocole sélectionné');
	}

	const kind = Boolean(await tables.Sound.get(subjectId)) ? 'audio' : 'image';

	const table = switchValue(kind, {
		audio: tables.Sound,
		image: tables.Image,
	});

	// Get all classification metadata for the current protocol
	const allClassificationMetadata = uiState.enabledClassificationMetadata
		// Sort them to have a consistent metadata inference order,
		// which matters when there are conflicting cascades
		.toSorted(metadataDefinitionComparator(uiState.currentProtocol));

	if (allClassificationMetadata.length === 0) {
		console.warn(
			'No metadata with neural inference defined, not analyzing image. Configure neural inference on enum metadata (set metadata.<your metadata id>.infer.neural) if this was not intentional.'
		);
		return;
	}

	// Classify with all metadata
	// Do it sequentially to avoid race conditions when storing metadata
	// see flakiness in e.g. https://github.com/cigaleapp/cigale/actions/runs/28614994005/job/84858867027#step:11:39
	for (const metadata of allClassificationMetadata) {
		const selector = uiState.selectedClassificationModels[metadata.id] ?? {
			kind: 'protocol',
			i: 0,
		};

		if (selector.kind === 'disabled') {
			continue;
		}

		// Generate the inference session ID based on the protocol and model
		const inferenceSessionId = await inferenceModelId(
			databaseHandle(),
			'classification',
			selector
		);

		// Get what type of media the model accepts
		const settings = await modelSettings(databaseHandle(), selector);
		const modelInputType = settings?.input.type ?? 'image';

		if (modelInputType !== kind) {
			console.warn(
				`Not classifying ${subjectId} with model ${settings?.name} since it takes ${modelInputType} media, not ${kind}`
			);
			continue;
		}

		const { cancel, request: done } = swarpc.classify.cancelable({
			kind,
			subjectId,
			inferenceSessionId,
			metadataIds: {
				cropbox: uiState.cropMetadataId,
				target: metadata.id,
			},
		});

		cancellers?.set(`${subjectId}:${metadata.id}`, cancel);

		try {
			await done;
		} catch (error) {
			if (error instanceof RequestCancelledError) throw error;
			if (!uiState.currentSessionId) throw error;

			await storeMetadataErrors(
				{
					db: databaseHandle(),
					subjectId,
					sessionId: uiState.currentSessionId,
					metadataId: metadata.id,
				},
				{
					kind: 'inference',
					message: error instanceof Error ? error.message : String(error),
					stack: error instanceof Error ? (error.stack ?? '') : '',
					ignored: false,
					details: {
						fullError: safeJSONStringify(error),
						settings: await modelSettings(databaseHandle(), selector),
						subject: await table.get(subjectId),
					},
				}
			);
		}
	}

	await table.refresh(uiState.currentSessionId);
}
