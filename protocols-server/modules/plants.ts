import { CladedName, matchCladedName, Option, Specializer } from '../lib/modules';
import { PlantNetClassmapping } from './plantnet';

export class Plants implements Specializer {
	name = 'plants' as const;
	protocolId = 'io.github.cigaleapp.base.plants';
	taxa = [] as CladedName[];

	async init() {
		const names = new PlantNetClassmapping();

		for await (const taxon of names.scan()) {
			this.taxa.push(taxon);
		}
	}

	include(option: Option): boolean {
		return this.taxa.some(matchCladedName(option));
	}
}
