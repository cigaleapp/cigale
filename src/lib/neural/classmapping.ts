import type { DatabaseHandle } from '#lib/idb.svelte.js';
import type { NamespacedMetadataID } from '#lib/schemas/common.js';

import { httpStreamProcessLines } from '#lib/http-streaming.ts';
import { namespaceToMetadataOptionInDB } from '#lib/metadata/options.js';
import { ClassmappingLineParsed, NeuralEnumInference } from '#lib/schemas/neural.js';
import { compareBy, switchValue } from '#lib/utils.ts';

const Config = NeuralEnumInference.pick('classmapping', 'classes');
type Config = (typeof Config)['inferIn'];

/** Returns metadata enum variant keys */
export async function loadClassmapping(
	db: DatabaseHandle,
	metadataId: NamespacedMetadataID,
	config: Config,
	options: {
		onProgress: (done: number, total: number) => void | Promise<void>;
	}
): Promise<(string | null)[]> {
	const cfg = Config.from(config);

	/** Keyed by output layer neuron index */
	const classes = new Map<number, string | null>();

	if (!config.classmapping || !cfg.classmapping) {
		if (!cfg.classes) {
			throw new Error(
				`Neural inference for ${metadataId} must have classes or classmapping defined`
			);
		}

		return cfg.classes;
	}

	let i = -1;
	for await (const line of httpStreamProcessLines(ClassmappingLineParsed, config.classmapping, {
		fallback: true,
	})) {
		i++;

		if (line.error) {
			throw new Error(`procesing of classmapping line ${line.index + 1} failed`, {
				cause: line.error,
			});
		}

		if (line.progressInFile) await options.onProgress(line.progressInFile, 1);

		if (!line.parsed) {
			throw new Error(`loadClassmapping had no parse for line ${line.index + 1}`);
		}

		const [value, ref = cfg.classmapping.ref, index = i] =
			typeof line.parsed === 'string'
				? [line.parsed]
				: [line.parsed.value, line.parsed.ref, line.parsed.neuron];

		if (ref === 'keys') {
			classes.set(index, value);
			continue;
		}

		const option = await db.getFromIndex(
			'MetadataOption',
			switchValue(ref, {
				labels: 'namespacedLabel',
				extraKeys: 'namespacedExtraKeys',
			}),
			namespaceToMetadataOptionInDB(metadataId, value)
		);

		if (!option) {
			console.warn(
				`Classmapping line with ${ref} = ${value} doesn't match with any option, yielding null to mean this value is unsupported`
			);

			classes.set(index, null);
			continue;
		}

		classes.set(index, option.key);
	}

	return [...classes].sort(compareBy(([i]) => i)).map(([, key]) => key);
}
