import type { DatabaseHandle } from '#lib/idb.svelte.js';
import type { NamespacedMetadataID } from '#lib/schemas/common.js';

import { httpStreamProcessLines } from '#lib/http-streaming.ts';
import { namespaceToMetadataOptionInDB } from '#lib/metadata/options.js';
import {
	ClassmappingLineParsed,
	ClassmappingRef,
	NeuralEnumInference,
} from '#lib/schemas/neural.js';
import { compareBy, switchValue } from '#lib/utils.ts';

const Config = NeuralEnumInference.pick('classmapping', 'classes');
type Config = (typeof Config)['inferIn'];
type Ref = typeof ClassmappingRef.infer;

/** Returns metadata enum variant keys */
export async function loadClassmapping(
	db: DatabaseHandle,
	metadataId: NamespacedMetadataID,
	config: Config,
	options: {
		signal?: AbortSignal|undefined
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

	/** neuron index -> line */
	const unrecognized = new Map<number, { ref: Ref; value: string; raw: string }>();

	let i = -1;
	for await (const line of httpStreamProcessLines(ClassmappingLineParsed, config.classmapping, {
		signal: options.signal,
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

		options.signal?.throwIfAborted()

		const option = await db.getFromIndex(
			'MetadataOption',
			switchValue(ref, {
				labels: 'namespacedLabel',
				extraKeys: 'namespacedExtraKeys',
			}),
			namespaceToMetadataOptionInDB(metadataId, value)
		);

		if (!option) {
			unrecognized.set(index, { ref, value, raw: line.text });
			classes.set(index, null);
			continue;
		}

		classes.set(index, option.key);
	}

	if (unrecognized.size > 1_000) {
		console.warn(
			`Classmapping for ${metadataId} has ${unrecognized.size} lines that don't match any option`
		);
	} else if (unrecognized.size > 0) {
		console.warn(
			`Classmapping for ${metadataId} has ${unrecognized.size} lines that don't match any option:\n` +
				[...unrecognized]
					.toSorted(compareBy(([index]) => index))
					.map(([index, q]) => `- neuron #${index} aka ${q.ref} = ${q.value}: "${q.raw}"`)
					.join('\n')
		);
	}

	return [...classes].sort(compareBy(([i]) => i)).map(([, key]) => key);
}
