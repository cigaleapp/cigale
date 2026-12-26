import { scope, type } from 'arktype';

import { localeFromNavigator } from './i18n.js';
import {
	HTTPRequest,
	ID,
	ImageDimensions,
	MIMEType,
	NamespacedMetadataID,
	NamespacedMetadataOptionID,
	Probability,
	References,
} from './schemas/common.js';
import {
	EXIFField,
	MetadataEnumVariant,
	MetadataError,
	MetadataInDatabase,
	MetadataMergeMethod,
	MetadataType as MetadataTypeSchema,
	MetadataValue,
	MetadataValues,
} from './schemas/metadata.js';
import {
	CustomNeuralNetworkSchema,
	ModelDetectionOutputShapes,
	ModelInput,
	ModelInputAudio,
	ModelInputImage,
	ModelOutputClassification,
} from './schemas/neural.js';
import {
	AudioFile as AudioFileSchema,
	ImageFile as ImageFileSchema,
	ImagePreviewFile as ImagePreviewFileSchema,
	Image as ImageSchema,
	Observation as ObservationSchema,
	Sound as SoundSchema,
} from './schemas/observations.js';
import {
	ExportsFilepathTemplateObservation,
	Protocol as ProtocolSchema,
} from './schemas/protocols.js';
import { Session as SessionSchema } from './schemas/sessions.js';
import { normalizeSearchStrings } from './search.js';
import { clamp, ensureArray } from './utils.js';

/**
 * Generate an ID for a given table
 * @param {keyof typeof Tables} table
 */
export function generateId(table) {
	return table.slice(0, 1).toLowerCase() + Math.random().toString(36).slice(2, 9);
}

if (import.meta.vitest) {
	const { test, expect } = import.meta.vitest;
	test('generateId', () => {
		const id1 = generateId('Protocol');
		const id2 = generateId('Image');
		const id3 = generateId('Observation');

		expect(id1.charAt(0)).toBe('p');
		expect(id2.charAt(0)).toBe('i');
		expect(id3.charAt(0)).toBe('o');

		expect(id1.length).toBe(8); // 1 + 7 random chars
		expect(id2.length).toBe(8);
		expect(id3.length).toBe(8);

		// Should be different each time
		expect(generateId('Protocol')).not.toBe(generateId('Protocol'));

		// Should only contain lowercase letters and digits (base36)
		expect(/^[a-z0-9]+$/.test(id1)).toBe(true);
		expect(/^[a-z0-9]+$/.test(id2)).toBe(true);
	});
}

const ImageFile = table(['id', 'sessionId', 'remoteId'], ImageFileSchema);

const ImagePreviewFile = table(['id', 'sessionId', 'remoteId'], ImagePreviewFileSchema);

const AudioFile = table(['id', 'sessionId', 'remoteId'], AudioFileSchema);

const MetadataValueFile = table(
	['id', 'sessionId'],
	type({
		id: ID,
		sessionId: ID,
		// File-in-IndexedDB is not supported on Safari
		// see https://stackoverflow.com/a/46331687/9943464
		// bug confirmed via Playwright testing
		// file: 'File',
		/** @deprecated use #lib//storage/backend.ts:binaryStorage instead */
		bytes: 'ArrayBuffer | "migrated"',
		filename: 'string',
		contentType: MIMEType,
		size: ['number', '@', 'in bytes'],
		lastModifiedAt: 'string.date.iso',
		// TODO: add metadataId and index by it.
		// will be useful in e.g. listing metadata value files for upload in EcoSignal
	})
);

const Image = table(['id', 'addedAt', 'sessionId', 'fileId'], ImageSchema);

const Sound = table(['id', 'addedAt', 'sessionId', 'fileId'], SoundSchema);

const Observation = table(
	['id', 'addedAt', 'sessionId', 'images[]', 'sounds[]'],
	ObservationSchema
);

const Session = table(['id', 'remoteId'], SessionSchema);

const Metadata = table('id', MetadataInDatabase);

const MetadataOption = table(
	[
		'id',
		'kobocollectId',
		'namespacedLabel',
		'namespacedExtraKeys[]',
		'_narrowableIn[]',
		'_search[]',
	],
	MetadataEnumVariant.and({
		/** ID of the form namespaced_metadata_id:key */
		id: NamespacedMetadataOptionID,
		/** label, prefixed by namespaced_metadata_id: */
		namespacedLabel: NamespacedMetadataOptionID,
		/** extraKeys, prefixed by namespaced_metadata_id: */
		namespacedExtraKeys: NamespacedMetadataOptionID.array(),
		metadataId: NamespacedMetadataID,
		/** For search purposes: to search for something, we get all keys of that index and do a fuzzy search on them */
		_search: ['string[]', '=', () => []],
	}),
	{
		searchIndex({ label, synonyms }) {
			return [label, ...(synonyms ?? [])];
		},
	}
);

const Protocol = table('id', ProtocolSchema);

const Settings = table(
	'id',
	type({
		id: '"defaults" | "user"',
		protocols: References,
		submitIssuesVia: '"form" | "github" = "form"',
		cropperSidebarCollapsed: 'boolean = false',
		timerSounds: 'boolean = true',
		/** Use the crash-safe AAC format for audio recording instead of M4A */
		audioCaptureUseAAC: 'boolean = true',
		beamupPreferences: scope({ ID })
			.type({
				'[ID]': {
					enable: 'boolean',
					email: 'string.email | null',
				},
			})
			.default(() => ({})),
		sessionsDirectory: type({
			platform: type.enumerated('local', 'kobotoolbox', 'ecosignal'),
			account: 'string | undefined',
			protocol: 'string | undefined',
			filters: {
				search: 'string',
				by: type.enumerated('me', 'everyone'),
				'at?': {
					start: 'string.date.iso.parse',
					end: 'string.date.iso.parse',
				},
			},
		}).default(() => ({
			platform: 'local',
			account: undefined,
			protocol: undefined,
			filters: {
				search: '',
				by: 'me',
			},
		})),
		enableWebGPU: 'boolean = false',
		theme: type.enumerated('dark', 'light', 'auto'),
		gridSize: type.number.pipe((n) => clamp(n, 0.5, 2)),
		notifications: 'boolean | null = null',
		language: type.enumerated('fr', 'en').default(
			/** @type {() => 'fr' | 'en'} */
			() => {
				// TODO(2025-10-04): remove paraglide migration after a while

				try {
					const fromParaglide = localStorage.getItem('PARAGLIDE_LOCALE');

					if (fromParaglide === 'fr' || fromParaglide === 'en') {
						localStorage.removeItem('PARAGLIDE_LOCALE');
						return fromParaglide;
					}
				} catch (e) {
					// ReferenceError => localStorage not defined => not in browser => isok
					if (!(e instanceof ReferenceError))
						console.warn('Error migrating from PARAGLIDE_LOCALE ', e);
				}

				try {
					return localeFromNavigator();
				} catch (e) {
					console.warn('Error getting navigator.language, defaulting to fr', e);
					return 'fr';
				}
			}
		),
		showInputHints: 'boolean',
		debugMode: 'boolean = false',
		cropAutoNext: 'boolean = false',
		// TODO: revert back to smart default (before https://github.com/cigaleapp/cigale/commit/81af290cb3b50f6d62ec5274b109958b84f769fb)
		// for now this causes too many OOM crashes...
		parallelism: 'number = 1',
		gallerySort: type({
			direction: type.enumerated('asc', 'desc'),
			key: type.enumerated('filename', 'date'),
		})
			.configure({ deprecated: true })
			.default(() => ({
				direction: 'asc',
				key: 'date',
			})),
		autoUpdateProtocols: type('Record<string, boolean>').default(() => ({})),
	})
);

const BeamupCorrection = table(
	['id'],
	type({
		id: ID,
		client: { version: 'string' },
		protocol: Protocol.pick('id', 'version', 'beamup'),
		metadata: Metadata.pick('id', 'type'),
		subject: {
			'image?': Image.pick('id'),
			'observation?': Observation.pick('id'),
			'unknown?': { id: 'string' },
			// TODO
			contentHash: 'null',
			// contentHash: SHA1Hash.or('null'),
		},
		'file?': ImageFile.pick(
			'id',
			/* TODO  'contentHash', */ 'filename',
			'contentType',
			'dimensions'
		),
		before: MetadataValue,
		after: MetadataValue,
		occurredAt: 'string.date.iso.parse',
		email: 'string.email | null',
	})
);

const Account = table(
	'id',
	type({
		id: 'string',
		username: 'string',
		displayName: 'string',
		avatarURL: 'string.url.parse | undefined',
		profileURL: 'string.url.parse | undefined',
		addedAt: ['string.date.iso.parse', '=', () => new Date().toISOString()],
	}).and(
		type.or(
			{
				type: '"kobotoolbox"',
				token: 'string',
			},
			{
				type: '"ecosignal"',
				password: 'string',
				domain: 'string.url',
				userId: 'number.integer',
				color: 'string',
			}
		)
	)
);

const CustomNeuralNetwork = table(['id'], CustomNeuralNetworkSchema);

export const Schemas = {
	ID,
	ExportsFilepathTemplateObservation,
	Probability,
	MetadataValues,
	MetadataValue,
	MetadataError,
	Image,
	ModelInput,
	ModelInputImage,
	ModelInputAudio,
	ModelOutputEnum: ModelOutputClassification,
	ModelDetectionOutputShapes,
	Observation,
	Session,
	MetadataTypeSchema,
	MetadataMergeMethod,
	MetadataEnumVariant,
	Metadata,
	Protocol,
	Settings,
	EXIFField,
	HTTPRequest,
	Account,
	CustomNeuralNetwork,
	BeamupCorrection,
	AudioFile,
	Sound,
};

/**
 * @satisfies {Array<keyof typeof Tables>}
 */
export const NO_REACTIVE_STATE_TABLES = /** @type {const} */ ([
	'ImageFile',
	'ImagePreviewFile',
	'MetadataOption',
	'MetadataValueFile',
	'BeamupCorrection',
]);

/**
 * @satisfies {Array<keyof typeof Tables>}
 */
const SESSION_DEPENDENT_TABLES = /** @type {const} */ ([
	'ImageFile',
	'ImagePreviewFile',
	'AudioFile',
	'MetadataValueFile',
	'Image',
	'Sound',
	'Observation',
]);

/**
 * @satisfies {Array<keyof typeof Tables>}
 */
export const BINARY_CONTENT_TABLES = /** @type {const} */ ([
	'ImageFile',
	'ImagePreviewFile',
	'AudioFile',
	'MetadataValueFile',
	'CustomNeuralNetwork',
]);

/**
 *
 * @template {keyof typeof Tables} TableName
 * @param {TableName} name
 * @returns {name is Exclude<TableName, typeof NO_REACTIVE_STATE_TABLES[number]>}
 */
export function isReactiveTable(name) {
	return !(/** @type {Array<keyof typeof Tables>} */ (NO_REACTIVE_STATE_TABLES).includes(name));
}

/**
 * @template {keyof typeof Tables} TableName
 * @param {TableName} name
 * @returns {name is Extract<TableName, typeof SESSION_DEPENDENT_TABLES[number]> & Exclude<TableName, typeof NO_REACTIVE_STATE_TABLES[number]>}
 */
export function isSessionDependentReactiveTable(name) {
	return (
		isReactiveTable(name) &&
		/** @type {Array<keyof typeof Tables>} */ (SESSION_DEPENDENT_TABLES).includes(name)
	);
}

export const Tables = {
	Image,
	Sound,
	ImageFile,
	ImagePreviewFile,
	AudioFile,
	MetadataValueFile,
	Observation,
	Session,
	Metadata,
	MetadataOption,
	Protocol,
	Settings,
	Account,
	CustomNeuralNetwork,
	BeamupCorrection,
};

/**
 *
 * @param {string|string[]} keyPaths expanded to an array.
 * Every element is an index to be created.
 * Indexes are dot-joined paths to keys in the objects.
 * First index is given as the keyPath argument when creating the object store instead.
 * Indexes with '[]' at the end are multivariate indexes, meaning they index arrays of values instead of single values.
 * @param {Schema} schema
 * @template {import('arktype').Type} Schema
 * @param {object} [options]
 * @param {(object: Schema['inferIn']) => undefined | string | Array<string|undefined|null>} [options.searchIndex] Undefined means empty array, string means single-element array. Function to compute a value for a _search column
 * @returns
 */
function table(keyPaths, schema, options) {
	const expandedKeyPaths = Array.isArray(keyPaths)
		? keyPaths.map((keyPath) => keyPath)
		: [keyPaths];

	return schema.configure({
		table: {
			indexes: expandedKeyPaths,
			searchIndex(object) {
				if (!options?.searchIndex) return [];
				const result = options.searchIndex(object);
				if (!result) return [];

				return ensureArray(result)
					.map((s) => normalizeSearchStrings(s ?? ''))
					.filter((v) => Boolean(v));
			},
		},
	});
}

/**
 * Returns a comparator to sort objects by their id property
 * If both IDs are numeric, they are compared numerically even if they are strings
 * @template {{id: string|number} | string | number} IdOrObject
 * @param {IdOrObject} a
 * @param {IdOrObject} b
 * @returns {number}
 */
export const idComparator = (a, b) => {
	// @ts-ignore
	if (typeof a === 'object' && 'id' in a) return idComparator(a.id, b.id);
	// @ts-ignore
	if (typeof b === 'object' && 'id' in b) return idComparator(a.id, b.id);

	if (typeof a === 'number' && typeof b === 'number') return a - b;

	if (typeof a === 'number') return -1;
	if (typeof b === 'number') return 1;

	if (/^\d+$/.test(a) && /^\d+$/.test(b)) return Number(a) - Number(b);
	return a.localeCompare(b);
};

/**
 * @typedef DBIn
 * @type {{ [table in keyof typeof Tables]: (typeof Tables)[table]['inferIn'] }}
 */

/**
 * @typedef  ID
 * @type {typeof ID.infer}
 */

/**
 * @typedef  Probability
 * @type {typeof Probability.infer}
 */

/**
 * @typedef  MetadataValue
 * @type {typeof MetadataValue.infer}
 */

/**
 * @typedef  MetadataValues
 * @type {typeof MetadataValues.infer}
 */

/**
 * @typedef MetadataError
 * @type {typeof MetadataError.infer}
 */

/**
 * @typedef  Image
 * @type {typeof Image.infer}
 */

/**
 * @typedef  Observation
 * @type {typeof Observation.infer}
 */

/**
 * @typedef  Session
 * @type {typeof Session.infer}
 */

/**
 * @typedef  MetadataType
 * @type {typeof MetadataTypeSchema.infer}
 */

/**
 * @typedef  MetadataMergeMethod
 * @type {typeof MetadataMergeMethod.infer}
 */

/**
 * @typedef  MetadataEnumVariant
 * @type {typeof MetadataEnumVariant.infer}
 */

/**
 * @typedef  Metadata
 * @type {typeof Metadata.infer}
 */

/**
 * @typedef  Protocol
 * @type {typeof Protocol.infer}
 */

/**
 * @typedef  ModelInput
 * @type {typeof ModelInput.infer}
 */

/**
 * @typedef  ModelDetectionOutputShapes
 * @type {typeof ModelDetectionOutputShapes.infer}
 */

/**
 * @typedef  Settings
 * @type {typeof Settings.infer}
 */

/**
 * @typedef  HTTPRequest
 * @type {typeof HTTPRequest.infer}
 */

/**
 * @typedef EXIFField
 * @type {typeof EXIFField.infer}
 */

/**
 * @typedef ImageFile
 * @type {typeof ImageFile.infer}
 */

/**
 * @typedef ImagePreviewFile
 * @type {typeof ImagePreviewFile.infer}
 */

/**
 * @typedef Dimensions
 * @type {typeof ImageDimensions.infer}
 *
 * @typedef DimensionsInput
 * @type {typeof ImageDimensions.inferIn}
 */

/**
 * @typedef MetadataValueFile
 * @type {typeof MetadataValueFile.infer}
 */

/**
 * @typedef Account
 * @type {typeof Account.infer}
 */

/**
 * @typedef BeamupCorrection
 * @type {typeof BeamupCorrection.infer}
 */

/**
 * @typedef Sound
 * @type {typeof Sound.infer}
 */

/**
 * @typedef AudioFile
 * @type {typeof AudioFile.infer}
 */
