import { type } from 'arktype';

import { switchValue } from '#lib/utils.js';

import { ID, NamespacedMetadataID } from './common.js';
import { JsonataExpression } from './expressions.js';
import { Metadata, MetadataValueMain } from './metadata.js';

export const SurveySection = type({
	key: ID,
	title: 'string = ""',
	description: 'string = ""',
	'skip?': JsonataExpression(
		type({ answers: 'Record<string, unknown>' }),
		type('boolean | undefined | null')
	),
	questions: 'string[]',
});

export const Survey = type({
	key: ID,
	title: 'string',
	description: 'string = ""',
	'sections?': type(SurveySection).array(),
	'protocols?': 'string[]',
	questions: type.scope({ ID }).type({
		'[ID]': Metadata.omit('id'),
	}),
});

const SurveyAsktime = type
	.enumerated('start', 'session-start', 'session-end', 'end', 'all', 'start-end', 'session')
	.pipe((times) =>
		switchValue(times, {
			start: ['start'],
			'session-start': ['session-start'],
			end: ['end'],
			'session-end': ['session-end'],
			'start-end': ['start', 'end'],
			session: ['session-start', 'session-end'],
			all: ['start', 'session-start', 'session-end', 'end'],
		})
	);
export const Enquiry = type({
	id: [
		'string',
		'@',
		"Doit être unique sur l'instance Cigale. Ne doit également pas être égal à un ID de protocole. Sert à générer le QR code",
	],
	title: 'string',
	description: 'string = ""',
	surveys: type({
		when: SurveyAsktime,
		survey: Survey,
	}).array(),
});

export const ExportedEnquiry = Enquiry.merge({
	surveys: type({
		when: SurveyAsktime,
		survey: '/^\\.\\//',
	}).array(),
});

export const SurveyAnswer = type({
	answeredAt: 'Date',
	question: NamespacedMetadataID,
	answer: MetadataValueMain.or('null'),
});

export const Fillout = type({
	id: ID,
	questionnaire: ID,
	startedAt: 'Date',
	completedAt: 'Date|null = null',
	answers: SurveyAnswer.array(),
	/** Key of the section we're in */
	currentSection: ID.or('null').default(() => null),
});
