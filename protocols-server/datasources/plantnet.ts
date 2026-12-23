import { type } from 'arktype';
import { addYears } from 'date-fns';

import { Datasource } from '../lib/datasource';

const ClassmappingEntry = type({
	species_id: 'string.numeric',
	species: 'string',
	genus: 'string',
	family: 'string',
});

type Classmapping = (typeof ClassmappingEntry.infer)[];

export class PlantNetModel extends Datasource<
	'classmapping',
	{ classmapping: { repo: string; ref: string } },
	{ classmapping: { classes: Classmapping } }
> {
	name = 'plantnet' as const;

	expirations = {
		file: (now: Date) => addYears(now, 1),
		entry: (now: Date) => addYears(now, 1),
	};

	async init() {}

	requests = {
		classmapping: async ({ repo, ref }: { repo: string; ref: string }) => {
			return await fetch(`https://huggingface.co/${repo}/raw/${ref}/labels.json`)
				.then((response) => response.json())
				.then((data) => ({ classes: ClassmappingEntry.array().assert(data) }));
		},
	};
}
