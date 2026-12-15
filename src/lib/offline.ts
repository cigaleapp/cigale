import type { HTTPRequest } from '#lib/database.js';
import type * as DB from '#lib/database.js';

import { tables } from './idb.svelte.js';
import { modelUrl } from './neural/models.js';
import { fetchHttpRequest, nonnull } from './utils.js';

/**
 * Downloads all models associated with this protocol, to make them available offline.
 */
export async function prepareForOfflineUse(
	protocolIds: string[],
	onProgress: (p: { done: number; total: number; modelNo: number; modelURL: string }) => void
) {
	const protocols = tables.Protocol.state.filter((p) => protocolIds.includes(p.id));
	if (protocols.length < protocolIds.length)
		throw new Error(`Some protocols not found in ${protocolIds.join(', ')}`);

	const models = [
		...protocols.flatMap((protocol) =>
			protocol.metadata
				.map((metadataId) => tables.Metadata.getFromState(metadataId))
				.filter(nonnull)
				.flatMap(({ infer }) => {
					if (!infer) return [];
					if (!('neural' in infer)) return [];

					return infer.neural.map(({ model }) => model);
				})
		),
	];

	const results = await Promise.allSettled(
		models.map((model, i) =>
			fetchHttpRequest(model, {
				cacheAs: 'model',
				onProgress({ total, transferred }) {
					onProgress?.({
						done: transferred,
						total,
						modelNo: i,
						modelURL: modelUrl(model),
					});
				},
			})
		)
	);

	if (results.some((r) => r.status === 'rejected')) {
		throw new Error(
			'Could not download all models: ' +
				results
					.map((result, i) => {
						if (result.status === 'fulfilled') return;

						return `${modelUrl(models[i])}: ${result.reason}`;
					})
					.filter(nonnull)
					.join('; ')
		);
	}
}

function modelUrl(model: HTTPRequest): string {
	if (typeof model === 'string') return model;
	return model.url;
}
