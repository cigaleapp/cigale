import type * as DB from '#lib/database.js';
import type { DatabaseHandle, ReactiveTableNames } from '#lib/idb.svelte.js';
import type { NamespacedMetadataID } from '#lib/schemas/common.js';
import type { RuntimeValue } from '#lib/schemas/metadata.js';
import type { NumericUnit } from '#lib/schemas/units.js';

import { ArkErrors } from 'arktype';

import { storeCorrection } from '#lib/beamup.js';
import { computeCascades } from '#lib/cascades.js';
import { Tables } from '#lib/database.js';
import { percent } from '#lib/i18n.js';
import { observationMetadata } from '#lib/observations.js';
import {
	ensureNamespacedMetadataId,
	isNamespacedToProtocol,
	MetadataEnumVariant,
	MetadataError,
	MetadataValue,
	namespacedMetadataId,
	namespaceOfMetadataId,
} from '#lib/schemas/metadata.js';
import { toasts } from '#lib/toasts.svelte.js';
import {
	groupBy,
	orEmptyObj3,
	prefixIDBKeyRange,
	safeJSONParse,
	switchConditions,
} from '#lib/utils.js';

import { resolveMetadataImport } from './imports.js';
import { httpInferencesToRefresh, inferHttp } from './inference/http.js';
import { serializeMetadataValue } from './serializing.js';

// TODO: use everywhere
function metadataOptionDatabaseKey(protocolId: string, metadataId: string, optionKey: string) {
	return `${ensureNamespacedMetadataId(metadataId, protocolId)}:${optionKey}`;
}

export function metadataIdOfOption(protocol: DB.Protocol, optionDatabaseId: string) {
	return resolveMetadataImport(protocol, optionDatabaseId.split(':')[0] as NamespacedMetadataID);
}

/**
 *
 * @param protocolId
 * @param metadataId null to get options of all metadata of the protocol
 */
export function metadataOptionsKeyRange(
	protocolId: string,
	metadataId: string | null
): IDBKeyRange {
	return prefixIDBKeyRange(
		metadataId
			? metadataOptionDatabaseKey(protocolId, metadataId, '')
			: namespacedMetadataId(protocolId, '')
	);
}

const METADATA_OPTIONS_CACHE = new Map<
	NamespacedMetadataID,
	Array<(typeof DB.Schemas.MetadataEnumVariant)['inferIn']>
>();

export function clearMetadataOptionsCache() {
	METADATA_OPTIONS_CACHE.clear();
}

export async function metadataOption(
	db: DatabaseHandle,
	metadataId: NamespacedMetadataID,
	optionKey: string
) {
	const cachedOptions = METADATA_OPTIONS_CACHE.get(metadataId);
	if (cachedOptions) {
		return cachedOptions.find((opt) => opt.key === optionKey);
	}

	return db
		.get(
			'MetadataOption',
			metadataOptionDatabaseKey(namespaceOfMetadataId(metadataId)!, metadataId, optionKey)
		)
		.then((opt) => (opt ? MetadataEnumVariant.assert(opt) : undefined));
}

/**
 * Options are cached. Use clearMetadataOptionsCache to clear that cache.
 * @param protocolId ID of the protocol
 * @param metadataId ID(s) of the metadata. Null to get all metadata from the protocol
 */
export async function metadataOptionsOf(
	db: DatabaseHandle,
	protocolId: string,
	metadataId: string | string[] | null
) {
	function arrayAndMap<Prop extends string, K extends string, V>(prop: Prop, map: Map<K, V[]>) {
		// @ts-expect-error does not include [prop] yet
		const out: Array<V> & { [k in Prop]: Map<K, V[]> } = Array.from(map.values()).flat();
		// @ts-expect-error TS doesnt understand that Prop is a single fixed string
		out[prop] = map;

		return out;
	}

	const options: typeof METADATA_OPTIONS_CACHE = new Map();

	const protocol = await db.get('Protocol', protocolId);
	if (!protocol) return arrayAndMap('byMetadata', options);

	let metadatas = Array.isArray(metadataId)
		? metadataId.map((id) => ensureNamespacedMetadataId(id, protocolId))
		: typeof metadataId === 'string'
			? [ensureNamespacedMetadataId(metadataId, protocolId)]
			: protocol.metadata;

	metadatas = metadatas.map((id) => resolveMetadataImport(protocol, id));

	for (const m of metadatas) {
		const cached = METADATA_OPTIONS_CACHE.get(m);

		if (cached) {
			options.set(m, cached);
		}
	}

	metadatas = metadatas.filter((id) => !options.has(id));

	if (metadatas.length === 0) return arrayAndMap('byMetadata', options);

	const results = await Promise.all(
		Array.from(groupBy(metadatas, (id) => namespaceOfMetadataId(id)).entries()).map(
			async ([protocolId, metadatas]) =>
				db.getAll(
					'MetadataOption',
					metadataOptionsKeyRange(
						protocolId,
						metadatas.length === 1 ? metadatas[0] : null
					)
				)
		)
	);

	const byMetadata = new Map(
		metadatas.map((id) => [
			id,
			results
				.flat()
				.filter((o) =>
					metadataOptionsKeyRange(namespaceOfMetadataId(id), id).includes(o.id)
				),
		])
	);

	for (const [id, result] of byMetadata) {
		METADATA_OPTIONS_CACHE.set(id, result);
		options.set(id, result);
	}

	return arrayAndMap('byMetadata', options);
}

/**
 * Refresh the specified table. Does nothing if we can't import idb.svelte.js.
 * We do it this way so that this file can be imported in the web worker.
 */
async function refreshTables(sessionId: string, ...tableNames: ReactiveTableNames[]) {
	try {
		const idb = await import('#lib/idb.svelte.js');
		await Promise.all(tableNames.map((name) => idb.tables[name].refresh(sessionId)));
	} catch (error) {
		console.warn(`Cannot refresh tables ${tableNames}:`, error);
	}
}

/**
 *
 * @param options
 * @param options.subjectId id de l'image, l'observation ou la session. Aussi possible de mettre un id de ImageFile, dans ce cas la métadonnée sera appliquée à toutes les images utilisant l'ImageFile en question
 * @param options.metadataId id de la métadonnée
 * @param options.type le type de données pour la métadonnée, sert à éviter des problèmes de typages
 * @param options.value la valeur de la métadonnée
 * @param options.manuallyModified si la valeur a été modifiée manuellement
 * @param options.confidence la confiance dans la valeur (proba que ce soit la bonne valeur)
 * @param options.confirmed si la valeur a été confirmée manuellement comme correcte
 * @param options.clearErrors effacer tout les metadataErrors associés à cette métadonnée. True par défaut.
 * @param options.db BDD à modifier
 * @param options.alternatives les autres valeurs possibles.
 * @param options.clearConfidences effacer les confidences existantes au lieu de fusionner avec les anciennes
 * @param options.cascadedFrom ID des métadonnées dont celle-ci est dérivée, pour éviter les boucles infinies (cf "cascade" dans MetadataEnumVariant)
 * @param options.abortSignal signal d'abandon pour annuler la requête
 * @param options.sessionId id de la session en cours, important pour refresh le state réactif des tables
 * @param options.clearConfidences effacer tout les scores de confiance au lieu de fusionner ceux existants et ceux donnés. Par défaut, vrai quand les scores de confiances précédents sont tous === 1
 * @param options.backupPreviousValue stocker la valeur actuelle (avant modification) dans `confidences`. Par défaut, vrai quand la valeur actuelle a un score de confiance < 1
 */
export async function storeMetadataValue<Type extends DB.MetadataType>({
	db,
	subjectId,
	metadataId,
	type,
	value,
	confidence = 1,
	confirmed = false,
	confidences = [],
	alternatives = [],
	manuallyModified = false,
	clearErrors = true,
	isDefault = false,
	updateReactiveState = true,
	clearConfidences,
	unit = undefined,
	applyCascades = true,
	backupPreviousValue,
	sessionId,
	abortSignal,
}: {
	subjectId: string;
	metadataId: NamespacedMetadataID;
	type?: Type;
	value: RuntimeValue<Type>;
	manuallyModified?: boolean;
	confidence?: number;
	confirmed?: boolean;
	clearErrors?: boolean;
	isDefault?: boolean;
	unit?: typeof NumericUnit.infer | undefined;
	db: DatabaseHandle;
	alternatives?: Array<RuntimeValue<Type>>;
	confidences?: Record<string, number> | Array<{ value: RuntimeValue<Type>; confidence: number }>;
	clearConfidences?: boolean;
	applyCascades?: boolean;
	abortSignal?: AbortSignal | undefined;
	sessionId?: string | undefined | null;
	updateReactiveState?: boolean;
	backupPreviousValue?: boolean;
}) {
	if (!isNamespacedToProtocol(null, metadataId)) {
		throw new Error(`Le metadataId ${metadataId} n'est pas namespacé`);
	}

	if (confidence > 1) {
		console.warn(`Confidence ${confidence} is greater than 1, capping to 1`);
		confidence = 1;
	}

	abortSignal?.throwIfAborted();
	const newValue = {
		value: serializeMetadataValue(value),
		confidence,
		...orEmptyObj3({ unit }),
		confirmed,
		manuallyModified,
		isDefault,
		alternatives: alternatives.map(serializeMetadataValue),
		confidences: !Array.isArray(confidences)
			? { ...confidences } // handle $state wrapped values
			: Object.fromEntries(
					confidences.map(({ value, confidence }) => {
						if (confidence > 1) {
							console.warn(
								`Confidence ${confidence} of alternative ${value} is greater than 1, capping to 1`
							);
							confidence = 1;
						}

						return [serializeMetadataValue(value), confidence];
					})
				),
	};

	if (newValue.value === 'null') {
		console.warn(`Not saving null into ${metadataId} @ ${subjectId}`);
		return;
	}

	let oldValue: DB.MetadataValue | undefined = undefined;

	/**
	 * Updates newValue.confidences to take into account the old confidences (if clearConfidences is false)
	 */
	function processConfidences(
		target: typeof newValue,
		oldValue:
			undefined | { confidences: Record<string, number>; confidence: number; value: unknown }
	) {
		clearConfidences ??=
			oldValue && Object.values(oldValue.confidences).every((score) => score >= 1);

		if (clearConfidences) {
			console.debug(`Clearing previously stored confidence scores for ${metadataId}`, {
				oldValue,
			});
		}

		if (oldValue && !clearConfidences) {
			target.confidences = { ...oldValue.confidences, ...target.confidences };
		}

		if (oldValue) {
			backupPreviousValue ??= oldValue.confidence < 1;
		}

		// Keep neural inference's score in confidences map if we're
		// storing a user override
		if (target.manuallyModified && confidence === 1 && backupPreviousValue) {
			console.debug(
				`Backing up previous value ${metadataId} =`,
				oldValue.value,
				`@ ${percent(oldValue.confidence)} into .confidences`,
				{ oldValue }
			);

			target.confidences[serializeMetadataValue(value)] ??= confidence;
		} else {
			target.confidences[serializeMetadataValue(value)] = confidence;
		}
	}

	console.debug(`Store metadata ${metadataId} = `, value, ` in ${subjectId}`, newValue);

	const metadata = await db.get('Metadata', metadataId);
	if (!metadata) throw new Error(`Métadonnée inconnue avec l'ID ${metadataId}`);
	if (type && metadata.type !== type)
		throw new Error(`Type de métadonnée incorrect: ${metadata.type} !== ${type}`);

	abortSignal?.throwIfAborted();
	const image = await db.get('Image', subjectId);
	const sound = await db.get('Sound', subjectId);
	const observation = await db.get('Observation', subjectId);
	const session = await db.get('Session', subjectId);
	const imagesFromImageFile = await db.getAllFromIndex('Image', 'fileId', subjectId);
	const soundsFromAudioFile = await db.getAllFromIndex('Sound', 'fileId', subjectId);

	abortSignal?.throwIfAborted();
	if (session) {
		oldValue = session.metadata?.[metadataId];
		processConfidences(newValue, oldValue);

		if (session.metadata) {
			session.metadata[metadataId] = newValue;
		} else {
			session.metadata = { [metadataId]: newValue };
		}

		await db.put('Session', session);
	} else if (image) {
		oldValue = image.metadata[metadataId];
		processConfidences(newValue, oldValue);

		image.metadata[metadataId] = newValue;
		if (clearErrors && image.metadataErrors?.[metadataId]) {
			delete image.metadataErrors[metadataId];
		}

		await db.put('Image', image);
	} else if (sound) {
		oldValue = sound.metadata[metadataId];
		processConfidences(newValue, oldValue);

		sound.metadata[metadataId] = newValue;
		if (clearErrors && sound.metadataErrors?.[metadataId]) {
			delete sound.metadataErrors[metadataId];
		}

		await db.put('Sound', sound);
	} else if (observation) {
		oldValue = observationMetadata({
			observation: Tables.Observation.assert(observation),
			definitions: [Tables.Metadata.assert(await db.get('Metadata', metadataId))],
			medias: await Promise.all(
				observation.images.map(async (img) =>
					db.get('Image', img).then((i) => Tables.Image.assert(i))
				)
			),
		})[metadataId];

		processConfidences(newValue, oldValue);

		observation.metadataOverrides[metadataId] = newValue;
		if (clearErrors && observation.metadataErrors?.[metadataId]) {
			delete observation.metadataErrors[metadataId];
		}

		await db.put('Observation', observation);
	} else if (imagesFromImageFile.length + soundsFromAudioFile.length > 0) {
		for (const { id } of [...imagesFromImageFile, ...soundsFromAudioFile]) {
			await storeMetadataValue({
				db,
				sessionId,
				subjectId: id,
				metadataId,
				value,
				confidence,
				isDefault,
				confirmed,
				manuallyModified,
				clearErrors,
				abortSignal,
				updateReactiveState: false,
			});
		}
	} else {
		throw new Error(`Aucun son, image ou observation avec l'ID ${subjectId}`);
	}

	abortSignal?.throwIfAborted();

	if (applyCascades) {
		const cascades = await computeCascades({
			db,
			metadataId,
			value,
			confidence,
			confidences,
		});

		for (const cascade of cascades) {
			abortSignal?.throwIfAborted();

			const found = await db.get('Metadata', cascade.metadataId);
			if (!found) {
				console.warn(
					`Cascading metadata ${metadataId} @ ${value} -> ${cascade.metadataId} (NOT FOUND!!!!) = ${cascade.value}: skipping`
				);
				continue;
			}

			console.info(
				`Cascading metadata ${metadataId} @ ${value} -> ${cascade.metadataId}  = ${cascade.value}`
			);

			await storeMetadataValue({
				db,
				sessionId,
				subjectId,
				manuallyModified,
				isDefault,
				confirmed,
				...cascade,
				applyCascades: false,
				updateReactiveState: false,
				abortSignal,
				clearErrors,
			});
		}
	}

	let protocolId: string | undefined = undefined;

	if (sessionId) {
		const ses = await db.get('Session', sessionId);

		if (ses) {
			protocolId = ses.protocol;
			const values =
				sound?.metadata ??
				image?.metadata ??
				observation?.metadataOverrides ??
				session?.metadata;

			const toRefresh = await httpInferencesToRefresh(db, protocolId, {
				[metadataId]: [safeJSONParse(oldValue?.value), safeJSONParse(newValue.value)],
			});

			for (const metadata of toRefresh) {
				try {
					const value = await inferHttp(db, protocolId, metadata, values ?? {}).catch(
						(e) => {
							console.error(e);
							return;
						}
					);

					// TODO: dont store if currently stored value is manuallyModified

					if (value) {
						await storeMetadataValue({
							db,
							sessionId,
							subjectId,
							metadataId: metadata.id,
							manuallyModified: false,
							isDefault,
							confirmed,
							value,
							applyCascades,
							updateReactiveState,
							abortSignal,
							clearErrors,
						});
					}
				} catch (e) {
					toasts.error(null, `Erreur à l'inférence HTTP de ${metadata.id}: ${e}`);
					console.error(`http infer ${metadata.id} on ${subjectId}`, e);
				}
			}
		}
	}

	// Only refresh table state if asked
	if (sessionId && updateReactiveState) {
		const table = switchConditions({
			Session: session,
			Image: image || imagesFromImageFile.length > 0,
			Sound: sound || soundsFromAudioFile.length > 0,
			Observation: observation,
		});

		if (table) await refreshTables(sessionId, table);
	}

	const protocol = protocolId ? await db.get('Protocol', protocolId) : undefined;
	if (protocol && oldValue && !oldValue.manuallyModified && manuallyModified) {
		void storeCorrection(
			db,
			protocol,
			subjectId,
			metadata,
			MetadataValue.assert(oldValue),
			newValue
		).catch(console.error);
	}
}

export async function storeMetadataValueConfirmation({
	db,
	subjectId,
	sessionId,
	metadataId,
	confirmed,
	updateReactiveState = true,
}: {
	db: DatabaseHandle;
	subjectId: string;
	sessionId: string;
	metadataId: NamespacedMetadataID;
	confirmed: boolean;
	updateReactiveState?: boolean;
}) {
	const image = await db.get('Image', subjectId);
	const sound = await db.get('Sound', subjectId);
	const observation = await db.get('Observation', subjectId);
	const imagesFromImageFile = await db
		.getAllFromIndex('Image', 'sessionId', sessionId)
		.then((imgs) => imgs.filter(({ fileId }) => fileId === subjectId));
	const soundsFromAudioFile = await db
		.getAllFromIndex('Sound', 'sessionId', sessionId)
		.then((snds) => snds.filter(({ fileId }) => fileId === subjectId));

	if (
		!image &&
		!sound &&
		!observation &&
		imagesFromImageFile.length === 0 &&
		soundsFromAudioFile.length === 0
	)
		throw new Error(`Aucune image ou observation avec l'ID ${subjectId}`);

	console.debug(`Store metadata confirmation for ${metadataId} in ${subjectId}:`, confirmed);
	if (image) {
		image.metadata[metadataId].confirmed = confirmed;
		db.put('Image', image);
	} else if (sound) {
		sound.metadata[metadataId].confirmed = confirmed;
		db.put('Sound', sound);
	} else if (observation) {
		observation.metadataOverrides[metadataId].confirmed = confirmed;
		db.put('Observation', observation);
	} else {
		for (const { id } of [...imagesFromImageFile, ...soundsFromAudioFile]) {
			await storeMetadataValueConfirmation({
				db,
				sessionId,
				subjectId: id,
				metadataId,
				confirmed,
				updateReactiveState: false,
			});
		}
	}

	// Only refresh table state if asked
	if (sessionId && updateReactiveState) {
		await refreshTables(
			sessionId,
			image || imagesFromImageFile.length
				? 'Image'
				: sound || soundsFromAudioFile.length
					? 'Sound'
					: 'Observation'
		);
	}
}

export async function storeMetadataErrors(
	{
		db,
		subjectId,
		sessionId,
		metadataId,
	}: {
		db: DatabaseHandle;
		subjectId: string;
		sessionId: string;
		metadataId: string;
	},
	...errors: Array<typeof DB.Schemas.MetadataError.inferIn>
) {
	const image = await db.get('Image', subjectId);
	const sound = await db.get('Sound', subjectId);
	const observation = await db.get('Observation', subjectId);
	const imagesFromImageFile = await db
		.getAllFromIndex('Image', 'sessionId', sessionId)
		.then((imgs) => imgs.filter(({ fileId }) => fileId === subjectId));
	const soundsFromAudioFile = await db
		.getAllFromIndex('Sound', 'sessionId', sessionId)
		.then((snds) => snds.filter(({ fileId }) => fileId === subjectId));

	if (
		!image &&
		!observation &&
		!sound &&
		imagesFromImageFile.length === 0 &&
		soundsFromAudioFile.length === 0
	)
		throw new Error(`Aucune image, observation ou son avec l'ID ${subjectId}`);

	const serializedErrors = errors.map((error) => {
		try {
			error.details = JSON.parse(JSON.stringify(error.details));
		} catch {
			error.details = `{{Non-JSONable}} ${String(error.details)}`;
		}

		return MetadataError.assert(error);
	});

	console.debug(`Store metadata error on ${metadataId} in ${subjectId}:`, errors);
	if (image) {
		image.metadataErrors ??= {};
		image.metadataErrors[metadataId] = serializedErrors;
		db.put('Image', image);
	} else if (sound) {
		sound.metadataErrors ??= {};
		sound.metadataErrors[metadataId] = serializedErrors;
		db.put('Sound', sound);
	} else if (observation) {
		observation.metadataErrors ??= {};
		observation.metadataErrors[metadataId] = serializedErrors;
		db.put('Observation', observation);
	} else {
		for (const { id } of [...imagesFromImageFile, ...soundsFromAudioFile]) {
			await storeMetadataErrors(
				{
					db,
					sessionId,
					subjectId: id,
					metadataId,
				},
				...errors
			);
		}
	}

	return;
}
/**
 *
 * @param options
 * @param options.subjectId id de l'image ou l'observation
 * @param options.metadataId id de la métadonnée
 * @param options.recursive si true, supprime la métadonnée de toutes les images composant l'observation
 * @param options.db BDD à modifier
 * @param options.reactive refresh reactive table state if possible
 * @param options.sessionId current session, used to refresh reactive tables
 */
export async function deleteMetadataValue({
	db,
	subjectId,
	metadataId,
	recursive = false,
	reactive = true,
	sessionId,
}: {
	subjectId: string;
	metadataId: string;
	recursive?: boolean;
	db: DatabaseHandle;
	reactive?: boolean;
	sessionId?: string | undefined;
}) {
	const image = await db.get('Image', subjectId);
	const sound = await db.get('Sound', subjectId);
	const observation = await db.get('Observation', subjectId);
	const session = await db.get('Session', subjectId);
	const imagesFromImageFile = await db
		.getAllFromIndex('Image', 'sessionId', sessionId)
		.then((imgs) => imgs.filter(({ fileId }) => fileId === subjectId));
	const soundsFromAudioFile = await db
		.getAllFromIndex('Sound', 'sessionId', sessionId)
		.then((snds) => snds.filter(({ fileId }) => fileId === subjectId));

	if (
		!image &&
		!observation &&
		!session &&
		!sound &&
		imagesFromImageFile.length === 0 &&
		soundsFromAudioFile.length === 0
	)
		throw new Error(`Aucune image, observation ou session avec l'ID ${subjectId}`);

	let deletedValue: ArkErrors | typeof MetadataValue.infer | undefined = undefined;

	console.debug(`Delete metadata ${metadataId} in ${subjectId}`);
	if (image) {
		deletedValue = MetadataValue(structuredClone(image.metadata[metadataId]));
		delete image.metadata[metadataId];
		db.put('Image', image);
	} else if (sound) {
		deletedValue = MetadataValue(structuredClone(sound.metadata[metadataId]));
		delete sound.metadata[metadataId];
		db.put('Sound', sound);
	} else if (session) {
		deletedValue = MetadataValue(structuredClone(session.metadata[metadataId]));
		delete session.metadata[metadataId];
		db.put('Session', session);
	} else if (observation) {
		deletedValue = MetadataValue(structuredClone(observation.metadataOverrides[metadataId]));
		delete observation.metadataOverrides[metadataId];
		db.put('Observation', observation);
		if (recursive) {
			for (const imageId of observation.images) {
				await deleteMetadataValue({
					db,
					sessionId,
					subjectId: imageId,
					recursive: false,
					metadataId,
					// Don't refresh table state on recursive calls, we just have to do it once
					reactive: false,
				});
			}

			for (const soundId of observation.sounds) {
				await deleteMetadataValue({
					db,
					sessionId,
					subjectId: soundId,
					recursive: false,
					metadataId,
					// Don't refresh table state on recursive calls, we just have to do it once
					reactive: false,
				});
			}
		}
	} else {
		for (const { id } of [...imagesFromImageFile, ...soundsFromAudioFile]) {
			await deleteMetadataValue({
				db,
				sessionId,
				subjectId: id,
				recursive: false,
				metadataId,
				reactive: false,
			});
		}
	}

	if (!(deletedValue instanceof ArkErrors) && typeof deletedValue?.value === 'string') {
		const metadataType = await db.get('Metadata', metadataId).then((m) => m?.type);
		if (metadataType === 'file') {
			await db.delete('MetadataValueFile', deletedValue.value);
		}
	}

	if (reactive && sessionId)
		await refreshTables(sessionId, 'Image', 'Sound', 'Observation', 'Session');

	return;
}
