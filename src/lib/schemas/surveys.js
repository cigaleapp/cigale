import { type } from 'arktype';

import { ID } from './common.js';
import { JsonataExpression } from './expressions.js';
import { Metadata } from './metadata.js';

export const SurveySection = type({
	key: ID,
	title: 'string',
	description: 'string = ""',
	'skip?': JsonataExpression(
		type({ answers: 'Record<string, unknown>' }),
		type('boolean|undefined|null')
	),
	questions: 'string[]',
});

export const Survey = type.scope({ ID }).type({
	title: 'string',
	description: 'string = ""',
	'sections?': type(SurveySection).array(),
	'protocols?': 'string[]',
	questions: {
		'[ID]': Metadata.omit('id', 'infer', 'mergeMethod', 'sortable', 'groupable'),
	},
});

export const SurveyCampaign = type({
	id: ['string', '@', "Doit être unique sur l'instance Cigale. Sert à générer le QR code"],
	title: 'string',
	description: 'string = ""',
	long: Survey,
	short: Survey.array(),
});
