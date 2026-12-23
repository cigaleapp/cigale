import { PlantNetModel } from '../datasources/plantnet';
import { NameProvider, Option } from '../lib/modules';

// XXX: if you change this, remember to change the classmapping config in the plants base protocol
const PLANTNET_ID = (id: string | number) => `plantnet/${id}`;

export class PlantNetClassmapping implements NameProvider {
	name = 'plantnet' as const;

	model = new PlantNetModel();

	async *scan() {
		const { classes } = await this.model.one('classmapping', {
			repo: 'PlantNet/mobilenetv4-hybrid-m-plantclef2024',
			ref: 'main',
		});

		for (const { species, species_id } of classes) {
			yield {
				clade: 'species',
				name: stripAuthorship(species),
				extras: [
					{
						priority: 10,
						extra: {
							extraKeys: [PLANTNET_ID(species_id)],
						},
					},
				],
			} as Option;
		}
	}
}

function stripAuthorship(name: string) {
	const wordcount = name.includes('×') ? 3 : 2;

	return name.split(' ').slice(0, wordcount).join(' ');
}
