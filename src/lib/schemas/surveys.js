import { type as _type } from 'arktype';

import { ID, NamespacedMetadataID } from './common.js';
import { JsonataExpression } from './expressions.js';
import { Metadata, MetadataValueMain } from './metadata.js';

const type = _type.scope({ ID, NamespacedMetadataID }).type;

export const SurveySection = type({
	key: ID,
	title: 'string',
	description: 'string = ""',
	'skip?': JsonataExpression(
		_type({ answers: 'Record<string, unknown>' }),
		_type('boolean | undefined | null')
	),
	questions: 'string[]',
});

export const Survey = type({
	key: ID,
	title: 'string',
	description: 'string = ""',
	'sections?': type(SurveySection).array(),
	'protocols?': 'string[]',
	questions: {
		'[ID]': Metadata.omit('id'),
	},
});

export const SurveyCampaign = type({
	id: [
		'string',
		'@',
		"Doit être unique sur l'instance Cigale. Ne doit également pas être égal à un ID de protocole. Sert à générer le QR code",
	],
	title: 'string',
	description: 'string = ""',
	long: Survey,
	short: Survey.array(),
});

export const SurveyInDB = Survey.merge({
	questions: NamespacedMetadataID.array(),
});

export const SurveyCampaignInDB = SurveyCampaign.merge({
	long: SurveyInDB,
	short: SurveyInDB.array(),
});

export const SurveyAnswer = type({
	answeredAt: 'Date',
	question: NamespacedMetadataID,
	answer: MetadataValueMain.or('null'),
});

export const SurveyAnswers = type({
	startedAt: 'Date',
	completedAt: 'Date|null = null',
	answers: SurveyAnswer.array(),
	/** Key of the section we're in */
	currentSection: 'ID|null = null',
});
