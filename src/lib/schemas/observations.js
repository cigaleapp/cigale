import { type } from 'arktype';

import { AudioDimensions, ID, ImageDimensions, MIMEType, References, URLString } from './common.js';
import { MetadataErrors, MetadataValues } from './metadata.js';

export const Image = type({
	id: /\w+(_\d+)*/,
	_table: '"Image" = "Image"',
	filename: 'string',
	addedAt: 'string.date.iso.parse',
	dimensions: ImageDimensions,
	metadata: MetadataValues,
	metadataErrors: MetadataErrors.default(() => ({})),
	contentType: MIMEType,
	fileId: ID.or('null').describe("ID vers l'objet ImageFile associé"),
	sessionId: ID.describe('ID de la session à laquelle cette image appartient'),
	/** Si les boîtes englobantes ont été analysées. Pratique en particulier pour savoir s'il faut calculer les boîtes englobantes pour une image qui n'a aucune observation associée (chaque bounding box crée une image) */
	boundingBoxesAnalyzed: 'boolean = false',
	'remoteUrl?': URLString.describe(
		"URL où le fichier de l'image est accessible, une fois que (par exemple) la session a été mise en ligne via un compte"
	),
});

export const Sound = type({
	// TODO: make this automatic ?
	_table: '"Sound" = "Sound"',
	id: /\w+_(\d+)*/,
	filename: 'string',
	addedAt: 'string.date.iso.parse',
	metadata: MetadataValues,
	metadataErrors: MetadataErrors.default(() => ({})),
	fileId: ID.describe("ID vers l'objet SoundFile associé"),
	sessionId: ID.describe('ID de la session à laquelle ce son appartient'),
	boundingBoxesAnalyzed: 'boolean = false',
});

export const Observation = type({
	id: ID,
	sessionId: ID.describe('ID de la session à laquelle cette observation appartient'),
	label: 'string',
	addedAt: 'string.date.iso.parse',
	metadataOverrides: MetadataValues,
	metadataErrors: MetadataErrors.default(() => ({})),
	images: References,
	sounds: References.default(() => []),
});

export const ImageFile = type({
	/** ID of the associated Image object */
	id: ID,
	/** @deprecated use #lib//storage/backend.ts:binaryStorage instead */
	bytes: 'ArrayBuffer | "migrated"',
	/** In bytes */
	size: 'number = 0',
	filename: 'string',
	contentType: MIMEType,
	dimensions: ImageDimensions,
	sessionId: ID,
	'remoteId?': 'string#RemoteImageFileID',
	'remoteUrl?': URLString,
});

export const ImagePreviewFile = type({
	/** ID of the associated Image object */
	id: ID,
	/** @deprecated use #lib//storage/backend.ts:binaryStorage instead */
	bytes: 'ArrayBuffer | "migrated"',
	/** In bytes */
	size: 'number = 0',
	filename: 'string',
	contentType: MIMEType,
	dimensions: ImageDimensions,
	sessionId: ID,
	'remoteId?': 'string#RemoteImageFileID',
	'remoteUrl?': URLString,
});

export const AudioFile = type({
	id: ID,
	filename: 'string',
	/** In bytes */
	size: 'number = 0',
	/** Analysis was run on the audio file */
	analyzed: 'boolean = false',
	contentType: MIMEType,
	dimensions: AudioDimensions,
	spectrogram: {
		/** In milliseconds */
		durationRange: ['number >= 0', 'number > 0'],
		/** In Hertz */
		frequencyRange: ['number >= 0', 'number > 0'],
		/** In dBFS */
		volumeRange: ['number', 'number'],
		imageDimensions: ImageDimensions,
	},
	sessionId: ID,
	'remoteId?': 'string#RemoteAudioFileID',
	'remoteUrl?': URLString,
});
