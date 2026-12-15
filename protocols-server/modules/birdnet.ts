import { BirdNetZenodo } from '../datasources/birdnet.js';
import { NameProvider } from '../lib/modules.js';
import { logger } from '../lib/progress.js';

const IGNORED_TAXON_GROUPS = ['Anthropogenic', 'Geophony', 'Music'];

export class BirdNetClassmapping implements NameProvider {
	name = 'birdnet' as const;

	zenodo: BirdNetZenodo;

	constructor() {
		this.zenodo = new BirdNetZenodo();
	}

	async *scan() {
		for (const row of await this.zenodo.one('classmapping', {
			record: 'https://zenodo.org/records/24362980',
			file: 'BirdNET+_V3.0_Global_12K_Labels.csv',
		})) {
			// Filter out non-animal sounds
			if (IGNORED_TAXON_GROUPS.includes(row.taxon_group)) continue;

			const name = row.scientific_name
				.replace(/ \(Domestic type\)$/, '')
				.replace(/ f\. domestica$/, '')
				.replace(/^(\w+ \w+) x \w+$/, '$1');

			const wordcount = name.split(' ').length;

			const clade = { 1: 'genus', 2: 'species', 3: 'subspecies' }[wordcount];

			if (!clade) {
				logger.warn(`skipping ${row.scientific_name} because its clade is unclear`);
				continue;
			}

			// Also guess it as a family if it ends with "ae"

			if (clade === 'genus' && name.endsWith('ae')) {
				yield { clade: 'family', name };
			}

			yield {
				clade,
				name,
				extras: [
					{
						priority: 1,
						extra: {
							synonyms: [row.common_name_en, row.common_name_fr]
								.map((syn) => syn.trim())
								.filter(Boolean),
							extraKeys: [
								Object.entries({
									birdnet: row.birdnet_id,
									ebird: row.ebird_code,
									inaturalist: row.inat_id,
								})
									.filter(([, id]) => Boolean(id.trim()))
									.map(([label, id]) => `${label}/${id}`.trim()),
							],
						},
					},
				],
			};
		}
	}
}
