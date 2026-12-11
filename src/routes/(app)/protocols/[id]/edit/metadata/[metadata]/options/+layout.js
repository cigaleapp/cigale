import { databaseHandle, dependencyURI } from '#lib/idb.svelte.js';
import { metadataOptionsOf } from '#lib/metadata/index.js';
import { namespacedMetadataId } from '#lib/schemas/metadata.js';

export async function load({ params, parent, depends }) {
	const parentData = await parent();

	const metadata = namespacedMetadataId(params.id, params.metadata);

	depends(dependencyURI('Metadata', metadata, 'options'));

	return {
		...parentData,
		options: await metadataOptionsOf(databaseHandle(), metadata),
	};
}
