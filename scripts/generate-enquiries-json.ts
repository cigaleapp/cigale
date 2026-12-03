/// <reference types="@types/bun" />

import path from 'node:path';

import { ArkErrors } from 'arktype';

import { Enquiry, ExportedEnquiry, Survey } from '../src/lib/schemas/surveys.js';

const root = path.join(import.meta.dir, '..');
const output = path.join(root, 'static/enquiries');

const glob = new Bun.Glob('enquiries/*.yaml');

enquiries: for (const manifest of glob.scanSync({ cwd: root })) {
	const parsed = Bun.YAML.parse(await Bun.file(manifest).text());

	const validation = ExportedEnquiry(parsed);
	const target = Bun.file(path.join(output, path.basename(manifest, '.yaml') + '.json'));

	if (validation instanceof ArkErrors) {
		console.error(`Invalid enquiry ${manifest}:`);
		console.error(validation);
	} else {
		const out: typeof Enquiry.inferIn = {
			...validation,
			surveys: [],
		};

		console.info(`Writing ${path.relative(root, target.name!)}`);
		for (const survey of validation.surveys) {
			const parsed = Survey.in(Bun.YAML.parse(await Bun.file(survey.survey).text()));
			if (parsed instanceof ArkErrors) {
				console.error(`Invalid survey ${survey.survey} for enquiry ${manifest}:`);
				console.error(parsed);
				continue enquiries;
			}

			out.surveys.push({
				...survey,
				survey: parsed,
			});
		}

		await target.write(JSON.stringify(out, null, 2));
	}

	console.info('\n');
}
