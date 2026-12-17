import { type } from 'arktype';

import { entries } from '../utils.js';
import { HTTPRequest, ID, URLString } from './common.js';
import { HardwareRequirements } from './constraints.js';
import { JsonataExpression } from './expressions.js';
import { NetworkStreamedLines } from './network.js';
import { NumberWithUnitLiteral } from './units.js';

export const MODEL_DETECTION_OUTPUT_SHAPES = {
	cx: { help: 'Centre, X' },
	cy: { help: 'Centre, Y' },
	sy: { help: 'Supérieur gauche, X' },
	sx: { help: 'Supérieur gauche, Y' },
	ex: { help: 'Inférieur droit, X' },
	ey: { help: 'Inférieur droit, Y' },
	w: { help: 'Largeur de la boîte' },
	h: { help: 'Hauteur de la boîte' },
	score: { help: 'Confiance (0—1)' },
	_: { help: 'Autre valeur (ignorée)' },
};

export const ModelDetectionOutputShape = type.or(
	...entries(MODEL_DETECTION_OUTPUT_SHAPES).map(([key, { help }]) =>
		type(`"${key}"`).describe(help, 'self')
	)
);

export const MODEL_DETECTION_OUTPUT_LAYOUTS = {
	'box-major': {
		help: 'chaque boîte est un bloc contigu de valeurs, par exemple: [x1 y1 w1 h1 x2 y2 w2 h2 ...]',
	},
	'attribute-major': {
		help: 'chaque atome de la forme est une ligne contiguë de candidats, par exemple: [x1 x2 ... y1 y2 ... w1 w2 ... h1 h2 ...]',
	},
};

export const ModelDetectionOutputLayout = type.or(
	...entries(MODEL_DETECTION_OUTPUT_LAYOUTS).map(([key, { help }]) =>
		type(`"${key}"`).describe(help, 'self')
	)
);

export const ModelDetectionOutputShapes = ModelDetectionOutputShape.array();

const ModelInputBase = type({
	'name?': [
		'string',
		'@',
		"Nom de l'input du modèle à utiliser. Par défaut, prend la première input",
	],
});

export const ModelInputAudio = ModelInputBase.merge({
	type: '"audio"',
	samplerate: NumberWithUnitLiteral('Hz', ['Hz', 'kHz']),
	duration: NumberWithUnitLiteral('s', ['min', 's', 'ms', 'µs']).describe(
		"Durée d'un chunk (un batch) envoyée au modèle. On envoie donc des chunks (batches) de samplerate * duration points"
	),
	// TODO: support different values
	batched: 'true',
	channels: type.enumerated('mono'),
	precision: type.enumerated('float32'),
});

export const ModelInputImage = ModelInputBase.merge({
	'type?': '"image"',
	width: ['number < 1024', '@', "Largeur en pixels du tenseur d'entrée du modèle"],
	height: ['number < 1024', '@', "Hauteur en pixels du tenseur d'entrée du modèle"],
	// TODO: switch to a "batched" boolean instead of disposition
	// and keep disposition for REAL disposition differences (interlaced for example)
	'disposition?': type(['"CHW"', '@', 'Tenseurs de la forme [3, H, W]']).or(
		type(['"1CHW"', '@', 'Tenseurs de la forme [1, 3, H, W]'])
	),
	normalized: [
		'boolean',
		'@',
		'Si les valeurs des pixels doivent être normalisées entre 0 et 1. Sinon, elles sont entre 0 et 255',
	],
});

export const ModelInput = type.or(ModelInputAudio, ModelInputImage);

export const ModelOutputBase = type({
	name: type('string ', '@', "Nom de l'output du modèle à utiliser. output0 par défaut").default(
		'output0'
	),
});

export const ModelImageOutputBoundingBox = ModelOutputBase.and({
	normalized: [
		'boolean',
		'@',
		"Si les coordonnées des boîtes englobantes sont normalisées par rapport aux dimensions de l'image",
	],
	shape: ModelDetectionOutputShapes.describe(
		"Forme de sortie de chaque boîte englobante. Nécéssite obligatoirement d'avoir 'score'; 2 parmi 'cx', 'sx', 'ex', 'w'; et 2 parmi 'cy', 'sy', 'ey', 'h'. Si les boîtes contiennent d'autre valeurs, bien les mentionner avec '_', même quand c'est à la fin de la liste: cela permet de savoir quand on passe à la boîte suivante. Par exemple, [cx, cy, w, h, score, _] correspond à un modèle YOLO11"
	),
	layout: ModelDetectionOutputLayout.describe('Disposition de la couche de sortie').default(
		'box-major'
	),
});

export const ModelOutputEnum = ModelOutputBase.and({
	'select?': JsonataExpression(
		type({
			neurons: type({ score: '0 <= number <= 1', key: 'string' }).array(),
		}),
		type('string[]')
	).describe(
		'Given the 100 highest-score options (sorted with highest-score first), choose which options to select for the metadata value. If more than one is returned, the first element will be the value and the other elements will be alternatives. By default, the highest-score option only will be selected'
	),
});

export const ModelAudioOutputBoundingBox = ModelOutputEnum;

export const ModelOutputBoundingBox = type.or(
	ModelAudioOutputBoundingBox,
	ModelImageOutputBoundingBox
);

export const ModelOutput = type.or(ModelOutputEnum, ModelOutputBoundingBox);

export const ModelSettingsBase = type({
	model: HTTPRequest.describe(
		'Lien vers le modèle de classification utilisé pour inférer les métadonnées. Au format ONNX (.onnx) seulement, pour le moment.'
	),
	'name?': [
		'string',
		'@',
		"Nom du réseau à afficher dans l'interface. Particulièrement utile si il y a plusieurs réseaux",
	],
	input: ModelInput.describe("Configuration de l'entrée des modèles"),
	'requirements?': HardwareRequirements.describe(
		'Configuration matérielle minimum pour éxécuter ce modèle'
	),
	/** @deprecated use webgpu = no|ok instead */
	webgpuReady: 'boolean = false',
	webgpu: type
		.enumerated('unsupported', 'ok', 'only')
		.describe(
			'Support WebGPU du modèle: non supporté, supporté, ou exigé (ne supporte pas autre chose que WebGPU)',
			'self'
		)
		.default('ok'),
});

export const NeuralBoundingBoxInference = ModelSettingsBase.merge(
	type.or(
		{
			input: ModelInputImage,
			output: ModelImageOutputBoundingBox,
		},
		{
			input: ModelInputAudio,
			output: ModelAudioOutputBoundingBox,
		}
	)
);

export const ClassmappingRef = type.enumerated('labels', 'keys', 'extraKeys');
export const ClassmappingLineParsed = type.or('string', {
	'ref?': ClassmappingRef,
	'neuron?': 'number.integer >= 0',
	value: 'string',
});

export const NeuralEnumInference = ModelSettingsBase.merge({
	'output?': ModelOutputEnum,
	'classes?': 'string[]',
	'classmapping?': NetworkStreamedLines(ClassmappingLineParsed)
		.merge({
			ref: ClassmappingRef.describe(
				`À quoi le classmapping fait référence par rapport aux options de la métadonnée. Si classmapping.postprocess renvoie des objets, et que ref n'est pas précisé, c'est cette valeur qui est utilisée`
			).default('keys'),
		})
		.or(URLString)
		.pipe((config) => {
			if (typeof config === 'string') {
				return /** @type {const} */ ({
					at: config,
					format: 'txt',
					ref: 'keys',
				});
			}

			return config;
		})
		.describe(
			`Récupération du classmapping du modèle. postprocess permet de traiter les lignes du classmapping: on peut soit renvoyer une string, soit un objet avec .value, ref: "labels" | "keys" | "extraKeys" (à quoi fait référence .value dans les options de la métadonnée, optionnel) et neuron: n >= 0, l'index (commençant à 0) du neurone de la couche de sortie à laquelle correspond cette classe. Pratique si le fichier ne les donne pas dans l'ordre (optionnel)`
		),
});

/**
 * @typedef {typeof NeuralBoundingBoxInference.infer | typeof NeuralEnumInference.infer} NeuralInference
 */

export const CustomNeuralNetworkSchema = ModelSettingsBase.omit('model')
	.merge({
		id: ID,
		bytes: '"migrated" = "migrated"',
		sessionId: '"_" = "_"',
	})
	.merge(
		type.or(
			{
				source: '"remote"',
				url: 'string.url.parse',
				filename: '"none"',
			},
			{
				source: '"local"',
				filename: 'string > 0',
			}
		)
	)
	.merge(
		type.or(
			{
				purpose: '"classify"',
				'classes?': 'string[]',
				'classmapping?': NeuralEnumInference.get('classmapping'),
				'output?': ModelOutputEnum,
			},
			{
				purpose: '"detect"',
				output: ModelOutputBoundingBox,
			}
		)
	);

export const ModelSettings = ModelSettingsBase.omit('model').merge({
	input: ModelInput,
	'output?': ModelOutput,
});
