import { generateId } from '#lib/database.js';

import * as db from './idb.svelte.js';
import { tables } from './idb.svelte.js';
import { deleteImageOrSound } from './images.js';
import {
	mergeMetadataFromMediaAndObservations,
	serializeMetadataFullValue,
} from './metadata/index.js';
import { uiState } from './uistate.svelte.js';
import { compareBy, entries, mapValues, nonnull, transformObject } from './utils.js';

/**
 * @import * as DB from '#lib/database.js'
 * @import { NamespacedMetadataID } from '#lib/schemas/common.js'
 * @import { TypedMetadataValue } from '#lib/metadata/types.js'
 */

/**
 * @param {string[]} parts IDs of observations or images to merge
 * @returns {Promise<string>} the ID of the new observation
 */
export async function mergeToObservation(parts) {
	const protocol = uiState.currentProtocol;
	if (!protocol) throw new Error('No protocol selected');

	const sessionId = uiState.currentSession?.id;
	if (!sessionId) throw new Error('No session selected');

	const observations = parts.map((part) => tables.Observation.getFromState(part)).filter(nonnull);

	const images = await Promise.all(parts.map(async (part) => tables.Image.raw.get(part))).then(
		(imgs) => imgs.filter(nonnull)
	);

	const imageIds = new Set(observations.flatMap((o) => o.images)).union(
		new Set(images.map((i) => i.id))
	);

	const newId = generateId('Observation');

	const observation = {
		id: newId,
		sessionId,
		images: [...imageIds].toSorted(compareBy((id) => parts.indexOf(id))),
		addedAt: new Date().toISOString(),
		label: fallbackObservationLabel([...observations, ...images]),
		metadataOverrides: mapValues(
			mergeMetadataFromMediaAndObservations({
				definitions: tables.Metadata.state,
				medias: [],
				observations,
			}),
			serializeMetadataFullValue
		),
	};

	await tables.Observation.do(undefined, (tx) => {
		tx.add(observation);
		for (const { id } of observations) {
			tx.delete(id);
		}
	});

	return newId;
}

/**
 *
 * @param {string} id observation ID
 * @param {object} [param1]
 * @param {boolean} [param1.recursive=false] Also delete the observation's images
 * @param {boolean} [param1.notFoundOk=true] Don't throw an error if the observation is not found
 * @param {import('./idb.svelte').IDBTransactionWithAtLeast<["Observation", "Image", "ImageFile", "ImagePreviewFile"]>} [param1.tx]
 */
export async function deleteObservation(
	id,
	{ recursive = false, notFoundOk = true, tx = undefined } = {}
) {
	await db.openTransaction(
		['Observation', 'Image', 'ImageFile', 'ImagePreviewFile'],
		{ tx },
		async (tx) => {
			const observation = await tx.objectStore('Observation').get(id);
			if (!observation) {
				if (notFoundOk) return;
				throw 'Observation non trouvée';
			}

			tx.objectStore('Observation').delete(id);

			if (recursive) {
				console.debug(`Deleting images of observation ${id}: `, observation.images);
				for (const imageId of observation.images) {
					await deleteImageOrSound(imageId, tx, notFoundOk);
				}
			}

			uiState.erroredMedia.delete(id);
		}
	);
}

/**
 *  If removing images causes the observation to be empty, it is deleted
 * @param {object} options
 * @param {string} options.observation observation ID
 * @param {string[]} [options.images] image IDs to remove from the observation
 * @param {string[]} [options.sounds] sound IDs to remove from the observation
 * @param {import('./idb.svelte.js').IDBTransactionWithAtLeast<["Observation"]>} [options.tx] re-use an ongoing transaction
 */
export async function removeFromObservation({
	observation: observationId,
	images: imageIds,
	sounds: soundIds,
	tx,
}) {
	await db.openTransaction(
		['Observation'],
		{ tx, session: uiState.currentSessionId },
		async (tx) => {
			const observation = await tx.objectStore('Observation').get(observationId);
			if (!observation) throw new Error(`Observation ${observationId} not found`);
			const remainingImages = observation.images.filter((id) => !imageIds?.includes(id));
			const remainingSounds = (observation.sounds ?? []).filter(
				(id) => !soundIds?.includes(id)
			);

			if (remainingImages.length === 0 && remainingSounds.length === 0) {
				console.debug(
					`Removing ${imageIds} from ${observationId}: observation would be empty, deleting it`
				);
				await tx.objectStore('Observation').delete(observationId);
			} else {
				console.debug(
					`Removing ${imageIds} from ${observationId}: ${remainingImages} remains`
				);
				await tx.objectStore('Observation').put({
					...observation,
					images: remainingImages,
					sounds: remainingSounds,
				});
			}
		}
	);
}

/**
 * @param {Array<{ filename: string} | {label: string}>} parts
 * @returns {string} computed fallback label for the new observation
 */
export function fallbackObservationLabel(parts) {
	for (const part of parts) {
		if ('label' in part) return part.label;
		if ('filename' in part) return part.filename.replace(/\.[^.]+$/, '');
	}
	return 'Nouvelle observation';
}

/**
 *
 * @param {{ [typ in "image"|"sound"]?: {id: string, filename: string} }} source
 * @param {import('#lib/database.js').Session} session
 * @returns {typeof import('#lib/database.js').Schemas.Observation.inferIn}
 */
export function newObservation(source, session) {
	const observationId = generateId('Observation');
	const [[type, item]] = entries(source);

	return {
		id: observationId,
		sessionId: session.id,
		images: item && type === 'image' ? [item.id] : [],
		sounds: item && type === 'sound' ? [item.id] : [],
		addedAt: new Date().toISOString(),
		label: fallbackObservationLabel([item]),
		metadataOverrides: {},
	};
}

/**
 * If there are any images that are not inside any observation, create an observation with a single image for each
 * @param {import('./idb.svelte').IDBTransactionWithAtLeast<["Observation", "Image"]>} [tx] reuse an existing transaction
 */
export async function ensureNoLoneImagesOrSounds(tx) {
	const session = uiState.currentSession;
	const protocol = uiState.currentProtocol;
	if (!protocol) throw new Error('No protocol selected');
	if (!session) throw new Error('No session selected');

	await db.openTransaction(['Observation', 'Image', 'Sound'], { tx }, async (tx) => {
		const images = await tx.objectStore('Image').index('sessionId').getAll(session.id);
		const sounds = await tx.objectStore('Sound').index('sessionId').getAll(session.id);
		const observations = await tx
			.objectStore('Observation')
			.index('sessionId')
			.getAll(session.id);

		for (const image of images) {
			if (!observations.some((o) => o.images.includes(image.id))) {
				const newObs = newObservation({ image }, session);
				tx.objectStore('Observation').add(newObs);
				// Update ui selection so we don't have ghosts in preview side panel
				uiState.setSelection?.(
					uiState.selection.map((sel) => (sel === image.id ? newObs.id : sel))
				);
			}
		}

		for (const sound of sounds) {
			if (!observations.some((o) => o.sounds?.includes(sound.id))) {
				const newObs = newObservation({ sound }, session);
				tx.objectStore('Observation').add(newObs);
				// Update ui selection so we don't have ghosts in preview side panel
				uiState.setSelection?.(
					uiState.selection.map((sel) => (sel === sound.id ? newObs.id : sel))
				);
			}
		}
	});
}

/**
 * Deletes observations that have no (existing) images
 * @param {import('./idb.svelte').IDBTransactionWithAtLeast<["Observation", "Image"]>} [tx] reuse an existing transaction
 */
export async function ensureNoEmptyObservations(tx) {
	await db.openTransaction(['Observation', 'Image', 'Sound'], { tx }, async (tx) => {
		const observations = await tx.objectStore('Observation').getAll();
		for (const observation of observations) {
			const images = await Promise.all(
				observation.images.map((imageId) => tx.objectStore('Image').get(imageId))
			);
			const sounds = await Promise.all(
				observation.images.map((imageId) => tx.objectStore('Image').get(imageId))
			);
			const existingImages = images.filter(nonnull);
			const existingSounds = sounds.filter(nonnull);

			if (existingImages.length + existingSounds.length === 0) {
				console.warn(
					`Deleting observation ${observation.id} because it has no images`,
					observation
				);
				tx.objectStore('Observation').delete(observation.id);
				// Update ui selection so we don't have ghosts in preview side panel
				uiState.setSelection?.(uiState.selection.filter((sel) => sel !== observation.id));
				uiState.erroredMedia.delete(observation.id);
			} else {
				// If some images exist, but not all, remove the non-existing ones from the observation.
				if (
					existingImages.length !== observation.images.length ||
					existingSounds.length !== (observation.sounds.length ?? 0)
				) {
					tx.objectStore('Observation').put({
						...observation,
						images: existingImages.map(({ id }) => id),
						sounds: existingSounds.map(({ id }) => id),
					});
					console.info(
						`Updating observation ${observation.id} because some of its images were deleted`,
						observation,
						existingImages
					);
				}
			}
		}
	});
}

/**
 * Gets all metadata for an observation, including metadata derived from merging the metadata values of the images that make up the observation.
 * @template {DB.MetadataType} [T=DB.MetadataType]
 * @param {object} arg0
 * @param {DB.Metadata[]} arg0.definitions
 * @param {Pick<DB.Observation, 'images' | 'sounds' | 'metadataOverrides'>} arg0.observation
 * @param {(DB.Image|DB.Sound)[]} arg0.medias
 * @param {T} [arg0.filterType] If provided, only return values for metadata of this type
 * @returns {Record<NamespacedMetadataID, TypedMetadataValue<T>>}
 */
export function observationMetadata({ definitions, observation, medias, filterType }) {
	const metadataFromImages = mergeMetadataFromMediaAndObservations({
		definitions: definitions.filter((d) => !filterType || d.type === filterType),
		observations: [],
		medias: medias
			.filter(({ id }) => observation.images.includes(id) || observation.sounds?.includes(id))
			.toSorted(
				compareBy(({ id }) => {
					const imageIndex = observation.images.indexOf(id);
					if (imageIndex !== -1) return imageIndex;
					return observation.sounds?.indexOf(id) ?? -1;
				})
			),
	});

	return transformObject(
		{
			...metadataFromImages,
			...observation.metadataOverrides,
		},
		(id, value) => {
			if (!filterType) return [id, value];
			if (definitions.find((d) => d.id === id)?.type !== filterType) {
				return undefined;
			}

			return [id, value];
		}
	);
}

if (import.meta.vitest) {
	const { describe, it, expect } = import.meta.vitest;
	const { metadatas, items } = await import('./metadata/_testdata.js');

	/**
	 * @type {DB.Image[]}
	 */
	const images = items.map(({ id, metadata }) => ({
		id,
		filename: id + '.jpg',
		metadata,
		sessionId: 'session1',
		addedAt: new Date(),
		boundingBoxesAnalyzed: true,
		contentType: 'image/jpeg',
		dimensions: { width: 100, height: 100, aspectRatio: 1 },
		fileId: 'file_' + id,
	}));

	describe('observationMetadata', () => {
		it('merges metadata from images and observation overrides', () => {
			const observation = {
				images: items.slice(0, 2).map(({ id }) => id),
				metadataOverrides: {
					[metadatas.enum.id]: {
						...items[0].metadata.enum,
						value: 'A',
					},
				},
			};

			expect(
				observationMetadata({
					definitions: Object.values(metadatas),
					observation,
					medias: images,
				})
			).toMatchInlineSnapshot(`
				{
				  "metadata_date": {
				    "alternatives": [],
				    "confidence": 1,
				    "confidences": {},
				    "confirmed": false,
				    "isDefault": false,
				    "manuallyModified": false,
				    "merged": true,
				    "value": 2023-01-01T12:00:15.000Z,
				  },
				  "metadata_enum ": {
				    "value": "A",
				  },
				  "metadata_float": {
				    "alternatives": [],
				    "confidence": 1,
				    "confidences": {},
				    "confirmed": false,
				    "isDefault": false,
				    "manuallyModified": false,
				    "merged": true,
				    "value": 10.124500000000001,
				  },
				  "metadata_integer": {
				    "alternatives": [],
				    "confidence": 1,
				    "confidences": {},
				    "confirmed": false,
				    "isDefault": false,
				    "manuallyModified": false,
				    "merged": false,
				    "value": 10,
				  },
				}
			`);
		});
	});
}
