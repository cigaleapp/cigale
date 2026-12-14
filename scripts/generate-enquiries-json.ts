/// <reference types="@types/bun" />

import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { ArkErrors } from 'arktype';

import { Enquiry, ExportedEnquiry, Survey } from '../src/lib/schemas/surveys.js';

const root = path.join(import.meta.dir, '..');
const output = path.join(root, 'src/enquiries');

mkdirSync(output, { recursive: true });

const glob = new Bun.Glob('enquiries/*.yaml');

enquiries: for (const manifest of glob.scanSync({ cwd: root })) {
	const parsed = Bun.YAML.parse(await Bun.file(manifest).text());

	const validation = ExportedEnquiry(parsed);
	const target = Bun.file(path.join(output, path.basename(manifest, '.yaml') + '.json'));

	if (validation instanceof ArkErrors) {
		console.error(`Invalid enquiry ${manifest}:`);
		console.error(validation.summary);
	} else {
		const out: typeof Enquiry.inferIn = {
			...validation,
			surveys: [],
		};

		console.info(`Writing ${path.relative(root, target.name!)}`);
		for (const survey of validation.surveys) {
			const parsed = Survey.in(
				Bun.YAML.parse(await Bun.file(path.join(root, 'enquiries', survey.survey)).text())
			);

			if (parsed instanceof ArkErrors) {
				console.error(`Invalid survey ${survey.survey} for enquiry ${manifest}:`);
				console.error(parsed.summary);
				continue enquiries;
			}

			console.info(`- Including ${survey.survey}`);

			out.surveys.push({
				...survey,
				survey: parsed,
			});
		}

		await target.write(JSON.stringify(out, null, 2));
	}

	console.info('\n');
}
