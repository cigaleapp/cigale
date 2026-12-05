import { error } from '@sveltejs/kit';

import { databaseHandle, tables } from '#lib/idb.svelte.js';
import { metadataOptionsKeyRange, metadataOptionsOf } from '#lib/metadata/index.js';
import { findMetadataOption } from '#lib/metadata/options.js';
import { namespacedMetadataId } from '#lib/schemas/metadata.js';
import { entries } from '#lib/utils.js';

export async function load({ parent, params }) {
	if (!params.id) throw error(400, 'Protocol ID is required');

	const { protocol, metadata } = await parent();

	const option = await findMetadataOption(
		databaseHandle(),
		namespacedMetadataId(params.id, params.metadata),
		params.option
	);

	if (!option) error(404, 'Option not found');

	const cascades = await Promise.all(
		entries(option.cascade ?? {}).map(async ([targetMetadata, value]) => {
			const fullMetadataId = namespacedMetadataId(params.id, targetMetadata);
			const metadata = await tables.Metadata.get(fullMetadataId);
			if (!metadata) return { metadataId: fullMetadataId };

			/** @type {import('#lib/database.js').MetadataEnumVariant | undefined} */
			let option = undefined;
			if (metadata.type === 'enum') {
				option = await findMetadataOption(databaseHandle(), fullMetadataId, value);
			}

			return {
				metadataId: fullMetadataId,
				metadata,
				option,
				value,
			};
		})
	);

	const options = await metadataOptionsOf(databaseHandle(), protocol.metadata);

	const reverseCascades = await Promise.all(
		protocol.metadata.flatMap(async (mid) => {
			const metadata = await tables.Metadata.get(namespacedMetadataId(params.id, mid));
			if (!metadata) return [];
			if (metadata.type !== 'enum') return [];

			return options
				.filter(() => metadataOptionsKeyRange)
				.filter((o) => o.cascade?.[params.metadata] === option.key)
				.map((o) => ({
					value: o.key,
					metadataId: metadata.id,
					metadata,
					option: o,
				}));
		})
	).then((results) => results.flat());

	return {
		protocol,
		metadata,
		option,
		cascades,
		reverseCascades,
	};
}
