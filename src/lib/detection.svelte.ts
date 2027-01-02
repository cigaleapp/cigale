import type { PROCEDURES } from '#worker/procedures.js';
import type { SwarpcClient } from 'swarpc';

import * as dates from 'date-fns';

import * as db from '#lib/idb.svelte.js';
import { tables } from '#lib/idb.svelte.js';
import { errorMessageImageTooLarge, imageId } from '#lib/images.js';
import { serializeMetadataValues } from '#lib/metadata/index.js';
import { modelSettings } from '#lib/neural/models.js';
import { toasts } from '#lib/toasts.svelte.js';
import { uiState } from '#lib/uistate.svelte.js';
import { switchValue } from '#lib/utils.js';

export async function inferBoundingBoxes(
	swarpc: SwarpcClient<typeof PROCEDURES>,
	fileId: string,
	cancellers: undefined | Map<string, import('swarpc').CancelablePromise['cancel']>
) {
	if (!uiState.currentProtocol) {
		toasts.error(null, 'Aucun protocole sélectionné');
		return;
	}

	const kind = Boolean(await tables.AudioFile.get(fileId)) ? 'audio' : 'image';

	// Get what type of media the model accepts
	const settings = await modelSettings(db.databaseHandle(), uiState.selectedCropModel);
	const modelInputType = settings?.input.type ?? 'image';

	if (modelInputType !== kind) {
		console.warn(
			`Not classifying ${fileId} with model ${settings?.name} since it takes ${modelInputType} media, not ${kind}`
		);
		return;
	}

	const [subjectTable, fileTable] = switchValue(kind, {
		audio: [tables.Sound, 'AudioFile'],
		image: [tables.Image, 'ImageFile'],
	});

	const file = await db.get(fileTable, fileId);

	if (!file) {
		toasts.error(null, `Fichier du média introuvable`);
		return;
	}

	const initialSubject = await subjectTable.get(imageId(fileId, 0));
	if (!initialSubject) {
		toasts.error(
			null,
			`${fileId} has no subject objects associated (${imageId(fileId, 0)} does not exist)`
		);

		return;
	}

	const inference = swarpc.inferBoundingBoxes.cancelable({ kind, fileId });

	cancellers?.set(fileId, inference.cancel);

	const results = await inference.request.catch((error) => {
		if (/(maxMemoryUsageInMB|maxResolutionInMP) limit exceeded/.test(error?.toString())) {
			return Promise.reject(new Error(errorMessageImageTooLarge()));
		}

		return Promise.reject(error);
	});

	if (results.length === 0) {
		switch (initialSubject._table) {
			case 'Image': {
				await tables.Image.update(initialSubject.id, 'boundingBoxesAnalyzed', true);
				break;
			}
			case 'Sound': {
				await tables.Sound.update(initialSubject.id, 'boundingBoxesAnalyzed', true);
				break;
			}
		}

		return;
	}

	for (const [i, { coords, score }] of results.entries()) {
		const serializedBox = JSON.stringify(coords);

		const payload = {
			fileId,
			id: imageId(fileId, i),
			addedAt: dates.formatISO(i === 0 ? initialSubject.addedAt : Date.now()),
			boundingBoxesAnalyzed: true,
			metadata: {
				...serializeMetadataValues(initialSubject.metadata),
				[uiState.cropMetadataId]: {
					value: serializedBox,
					confidence: score,
					confidences: { [serializedBox]: score },
					manuallyModified: false,
				},
			},
		};

		switch (initialSubject._table) {
			case 'Image': {
				await tables.Image.set({ ...initialSubject, ...payload });
				break;
			}
			case 'Sound': {
				await tables.Sound.set({ ...initialSubject, ...payload });
				break;
			}
		}
	}
}
