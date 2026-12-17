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

import { getCachedClassmapping, setCachedClassmapping } from './classmapping-cache.ts';

const Config = NeuralEnumInference.pick('classmapping', 'classes');
type Config = (typeof Config)['infer'];
type Ref = typeof ClassmappingRef.infer;

/** Returns metadata enum variant keys */
export async function loadClassmapping(
	db: DatabaseHandle,
	metadataId: NamespacedMetadataID,
	cfg: Config,
	options: {
		signal?: AbortSignal | undefined;
		onProgress: (done: number, total: number) => void | Promise<void>;
	}
): Promise<(string | null)[]> {
	/** Keyed by output layer neuron index */
	const classes = new Map<number, string | null>();

	if (!cfg.classmapping || !cfg.classmapping) {
		if (!cfg.classes) {
			throw new Error(
				`Neural inference for ${metadataId} must have classes or classmapping defined`
			);
		}

		return cfg.classes;
	}

	// Serve from the offline cache when we've resolved this exact classmapping
	// config before. The cache stores the final classes (metadata option keys),
	// so no fetching or option lookup is needed.
	const cacheKey = classmappingCacheKey(cfg);
	const cached = await getCachedClassmapping(cacheKey);
	if (cached) {
		return cached.classes;
	}

	/** neuron index -> line */
	const unrecognized = new Map<
		number,
		{
			ref: Ref;
			value: string;
			raw: string;
			object: unknown;
		}
	>();

	let i = -1;
	for await (const line of httpStreamProcessLines(ClassmappingLineParsed, cfg.classmapping, {
		signal: options.signal ?? null,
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

		options.signal?.throwIfAborted();

		const option = await db.getFromIndex(
			'MetadataOption',
			switchValue(ref, {
				labels: 'namespacedLabel',
				extraKeys: 'namespacedExtraKeys',
			}),
			namespaceToMetadataOptionInDB(metadataId, value)
		);

		if (!option) {
			unrecognized.set(index, { ref, value, raw: line.text, object: line.context?.object });
			classes.set(index, null);
			continue;
		}

		classes.set(index, option.key);
	}

	if (unrecognized.size > 0) {
		console.warn(
			[
				`Classmapping for ${metadataId} has ${unrecognized.size} lines that don't match any option:`,
				...[...unrecognized]
					.toSorted(compareBy(([index]) => index))
					.slice(0, 20)
					.map(
						([index, q]) =>
							`- neuron #${index} aka ${q.ref} = ${q.value}: "${q.raw}" (${JSON.stringify(q.object, null, 2)})`
					),
				unrecognized.size > 20 ? `- ... (${unrecognized.size - 20} more)` : '',
			]
				.filter(Boolean)
				.join('\n')
		);
	}

	if (unrecognized.size >= classes.size) {
		throw new Error(`No classmapping line matches any option`);
	}

	const result = [...classes].sort(compareBy(([i]) => i)).map(([, key]) => key);

	// Cache the resolved classes for offline reuse. Done at the end so a
	// failure mid-stream doesn't poison the cache.
	setCachedClassmapping(cacheKey, result).catch((err) =>
		console.warn('Failed to cache classmapping', err)
	);

	return result;
}
/**
 * Cache key for a classmapping config: the URL plus everything that affects
 * how its lines are parsed and resolved (format, postprocess, ref).
 */
function classmappingCacheKey(cfg: Config): string {
	if (!cfg.classmapping) return '';
	const postprocess = cfg.classmapping.postprocess?.toJSON() ?? null;
	return JSON.stringify({ ...cfg.classmapping, postprocess });
}
