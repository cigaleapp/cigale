import type { ProceduresMap } from 'swarpc';

import { type } from 'arktype';

import { Schemas } from '#lib/database.js';
import { NodeProvenance } from '#lib/file-tree.js';
import { HTTPRequest, ID, NamespacedMetadataID } from '#lib/schemas/common.js';

export const LOCAL_STORAGE = type({
	databaseName: 'string',
	databaseRevision: 'string.integer.parse',
	/**
	 * If true, the app knows it should provide a mock impl. for navigator.storage.getDirectory().
	 * Used for Playwright tests running under Webkit until
	 * https://github.com/microsoft/playwright/issues/18235 is fixed
	 */
	playwright_mock_opfs: '"true" | "false" = "false"',
});

export type LocalStorage = (typeof LOCAL_STORAGE)['infer'];

export const PROCEDURES = {
	wakeup: {
		input: type('undefined'),
		progress: type('undefined'),
		success: type('true'),
	},
	loadModel: {
		input: type({
			model: 'TypedArray.Uint8',
			/**
			 * Keys of the enum metadata we'll infer to. Null values means
			 * that this class is not supported by the metadata.
			 */
			classmapping: 'undefined | (string|null)[]',
			task: '"classification" | "detection"',
			inferenceSessionId: 'string > 1',
			enableWebGPU: 'boolean = true',
		}),
		progress: type('undefined'),
		success: type('true'),
	},
	inferenceSessionId: {
		input: type('"classification" | "detection"'),
		progress: type('undefined'),
		success: type('string | null'),
	},
	inferBoundingBoxes: {
		input: type({
			fileId: 'string',
			webgpu: 'boolean = false',
			taskSettings: {
				input: Schemas.ModelInputImage,
				output: {
					'name?': 'string',
					shape: Schemas.ModelDetectionOutputShapes,
				},
			},
		}),
		progress: type({}),
		success: type({
			boxes: type(['number', 'number', 'number', 'number']).array(),
			scores: 'number[]',
		}),
	},
	importAudioFile: {
		input: type({
			/** A free AudioFile ID to be used */
			id: ID,
			sessionId: 'string',
			file: 'File',
			sidecars: 'File[]',
			/** Used to create the spectrogram image. */
			// decoded: {
			// 	data: ['instanceof', Float32Array],
			// 	format: '/^(u8|s(16|32)|f32)(-planar)?$/',
			// 	numberOfChannels: 'number.integer > 0',
			// 	sampleRate: 'number',
			// 	timestamp: 'number >= 0',
			// },
		}),
		progress: type('0 <= number <= 1'),
		success: type({
			id: ID,
			filename: 'string',
			/** A blob URL */
			spectrogramUrl: 'string',
		}),
	},
	classify: {
		input: type({
			imageId: 'string',
			'webgpu?': 'boolean',
			'inferenceSessionId?': 'string',
			metadataIds: {
				cropbox: NamespacedMetadataID,
				target: NamespacedMetadataID,
			},
			settings: {
				input: Schemas.ModelInputImage,
				// TODO: remove .in once https://github.com/gwennlbh/swarpc/issues/207 is done
				// We can't use the actual select schema here cuz JsonataExpression is not cloneable by postMessage()
				'output?': Schemas.ModelOutputEnum.in,
			},
		}),
		progress: type({}),
		success: type({}),
	},
	classifyAudio: {
		input: type({
			soundId: 'string',
			'webgpu?': 'boolean',
			'inferenceSessionId?': 'string',
			metadataIds: {
				cropbox: NamespacedMetadataID,
				target: NamespacedMetadataID,
			},
			taskSettings: {
				input: Schemas.ModelInputAudio,
				'output?': {
					name: 'string',
					// TODO: use Schemas once https://github.com/gwennlbh/swarpc/issues/207 is done
					/** We can't use the actual select schema here cuz JsonataExpression is not cloneable by postMessage() */
					select: 'string | undefined',
				},
			},
		}),
		progress: type({}),
		success: type({
			scores: 'number[]',
		}),
	},
	importProtocol: {
		input: type({
			source: ['string.url | URL | File', '|', HTTPRequest],
			/** Used to make sure the newly fetched protocol's id matches this one, when upgrading */
			'id?': 'string',
		}),
		progress: type({
			protocol: 'string',
			done: 'number >= 0',
			total: 'number > 0',
			phase: 'string',
			'detail?': 'string',
		}),
		success: type({
			id: 'string',
			iconsToPreload: 'string[]',
		}),
	},
	/**
	 * Returns ZIP bytes (if format is zip)
	 * or a series of writeFile events (if format is folder)
	 */
	generateResultsExport: {
		input: type({
			/** ID of the session */
			sessionId: 'string',
			include: type.enumerated('croppedonly', 'full', 'metadataonly'),
			cropPadding: /^\d+(px|%)$/,
			jsonSchemaURL: 'string.url.parse',
			format: '"zip" | "folder"',
		}),
		progress: type.or(
			{ event: '"progress"', data: 'number' },
			{ event: '"warning"', data: type.or(['"exif-write-error"', { filename: 'string' }]) },
			{
				event: '"writeFile"',
				data: {
					filepath: 'string',
					content: type.or('string', ['instanceof', Uint8Array]),
				},
			}
		),
		success: type('ArrayBuffer'),
	},
	generateDarwinCoreExport: {
		input: type({
			protocolId: 'string',
			sessionIds: 'string[]',
		}),
		progress: type({
			// event: '"eml" | "meta" | "data" | "zipping"',
			done: 'number >= 0',
			total: 'number > 0',
		}),
		success: type('ArrayBuffer'),
	},
	previewResultsZip: {
		input: type({
			sessionId: 'string',
			include: type.enumerated('croppedonly', 'full', 'metadataonly'),
		}),
		progress: type('undefined'),
		success: type.scope({ NodeProvenance }).type({
			'[NodeProvenance]': [{ path: 'string', contentType: 'string' }, '[]'],
		}),
	},
	estimateResultsZipSize: {
		input: type({
			sessionId: 'string',
			include: type.enumerated('croppedonly', 'full', 'metadataonly'),
			cropPadding: /^\d+(px|%)$/,
		}),
		progress: type('undefined'),
		success: type({
			uncompressed: ['number.integer >= 0', '@', 'bytes'],
			compressed: ['number.integer >= 0', '@', 'bytes, estimated'],
		}),
	},
	diffProtocolWithRemote: {
		input: type({ protocolId: 'string' }),
		progress: type('0 <= number <= 1'),
		success: type({
			dirty: 'boolean',
			changes: type
				.or(
					{ path: '(number|string)[]', type: '"CREATE"', value: 'unknown' },
					{
						path: '(number|string)[]',
						type: '"CHANGE"',
						oldValue: 'unknown',
						value: 'unknown',
					},
					{ path: '(number|string)[]', type: '"REMOVE"', oldValue: 'unknown' }
				)
				.array(),
		}),
	},
	syncStoredCorrections: {
		input: type('undefined'),
		progress: type('number'),
		success: type({
			total: 'number',
			failed: type({ why: 'string', ids: 'string[]' }).array(),
			succeeded: 'number',
		}),
	},
} as const satisfies ProceduresMap;
