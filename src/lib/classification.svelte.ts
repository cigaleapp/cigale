import type { PROCEDURES } from '#worker/procedures.js';
import type { CancelablePromise, SwarpcClient } from 'swarpc';

import { RequestCancelledError } from 'swarpc';

import { databaseHandle, tables } from '#lib/idb.svelte.js';
import { inferenceModelId } from '#lib/inference.js';
import { storeMetadataErrors } from '#lib/metadata/storage.js';
import { metadataDefinitionComparator } from '#lib/protocols.js';
import { resolveObjectBytesIfNotWorker } from '#lib/storage/utils.js';
import { ModelInput } from '#lib/schemas/neural.js';
import { uiState } from '#lib/uistate.svelte.js';
import { safeJSONStringify } from '#lib/utils.js';

/**
 * Classifies an image using the current protocol with all configured classification models.
 */
export async function classifyImage(
	swarpc: SwarpcClient<typeof PROCEDURES>,
	id: string,
	cancellers: undefined | Map<string, CancelablePromise['cancel']>
) {
	if (!uiState.currentProtocol) {
		throw new Error('Aucun protocole sélectionné');
	}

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

		const allModels = uiState.allClassificationModels[metadata.id];

		const settings = $state.snapshot(
			selector.kind === 'protocol'
				? allModels[selector.i]
				: tables.CustomNeuralNetwork.getFromState(selector.id)
		);

		if (!settings) {
			throw new Error(
				`Impossible d'inférer ${metadata.id} avec ${JSON.stringify(selector)}: modèle introuvable`
			);
		}

		if ('purpose' in settings && settings.purpose !== 'classify') {
			throw new Error(`Le modèle ${settings.name} n'est pas fait pour la classification`);
		}

		// Generate the inference session ID based on the protocol and model
		const inferenceSessionId = inferenceModelId(uiState.currentProtocol.id, settings);

		const taskSettings = {
			input: ModelInput.merge({ '+': 'delete' }).from(settings.input),
			output: {
				name: settings.output?.name ?? 'output0',
				select:
					// XXX: $state.snapshot turns the type of output.select into a string, idk why cuz at runtime it isnt
					// TODO: allow custom protocols to define a selector?
					selector.kind === 'protocol'
						? allModels[selector.i].output?.select?.toJSON()
						: undefined,
			},
		};

		const image = await tables.Image.get(id);
		if (!image) throw new Error(`Image ${id} not found`);
		if (!image.fileId) throw new Error(`Image ${id} has no image file attached`);

		const { cancel, request: done } = swarpc.classify.cancelable({
			imageId: id,
			taskSettings,
			inferenceSessionId,
			imageBytes: await resolveObjectBytesIfNotWorker(
				databaseHandle(),
				'ImageFile',
				image.fileId
			),
			metadataIds: {
				cropbox: uiState.cropMetadataId,
				target: metadata.id,
			},
		});

		cancellers?.set(`${id}:${metadata.id}`, cancel);

		try {
			await done;
		} catch (error) {
			if (error instanceof RequestCancelledError) throw error;
			if (!uiState.currentSessionId) throw error;

			await storeMetadataErrors(
				{
					db: databaseHandle(),
					subjectId: id,
					sessionId: uiState.currentSessionId,
					metadataId: metadata.id,
				},
				{
					kind: 'inference',
					message: error instanceof Error ? error.message : String(error),
					stack: error instanceof Error ? (error.stack ?? '') : '',
					ignored: false,
					details: {
						taskSettings,
						image: await tables.Image.get(id),
						fullError: safeJSONStringify(error),
					},
				}
			);
		}
	}

	await tables.Image.refresh(uiState.currentSessionId);
}
