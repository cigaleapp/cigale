<script lang="ts">
	import type { NamespacedMetadataID } from './schemas/common.js';
	import type * as DB from '#lib/database.js';

	import { dequal } from 'dequal';
	import { watch } from 'runed';
	import { SvelteMap } from 'svelte/reactivity';

	import { databaseHandle, openDatabase, tables } from './idb.svelte.js';
	import Logo from './Logo.svelte';
	import Metadata from './Metadata.svelte';
	import { resolveDefaults } from './metadata/defaults.js';
	import { deleteMetadataValue, storeMetadataValue } from './metadata/storage.js';
	import MetadataForm from './MetadataForm.svelte';

	interface Props {
		session: DB.Session;
		onmetadatachange?: () => Promise<void> | void;
		/** Bind to this prop to check if all metadata values are valid (required metadata are filled, nothing breaks constraints, etc). Maps metadata IDs to error messages for that metadata */
		errors?: Map<NamespacedMetadataID, string[]>;
	}

	let resolvingDefaults = $state(false);
	let refreshDefaults = $state(0);

	let { session, errors = new SvelteMap(), onmetadatachange }: Props = $props();
	const protocol = $derived(tables.Protocol.getFromState(session.protocol));

	watch([() => refreshDefaults], () => {
		void (async () => {
			if (!protocol) return;
			resolvingDefaults = true;
			try {
				await resolveDefaults({
					db: await openDatabase(),
					metadataToConsider: protocol.sessionMetadata,
					sessionId: session.id,
				});
				onmetadatachange?.();
			} finally {
				resolvingDefaults = false;
			}
		})();
	});
</script>

{#if protocol}
	<MetadataForm
		bind:errors
		disabled={resolvingDefaults && refreshDefaults === 0}
		defs={protocol.sessionMetadata.map((id) => tables.Metadata.getFromState(id)!)}
		values={session.metadata}
		groups={protocol.metadataGroups}
		ordering={protocol.metadataOrder}
		onmetadatachange={async (metadataId, value, unit) => {
			if (value !== undefined) {
				await storeMetadataValue({
					db: databaseHandle(),
					manuallyModified: true,
					subjectId: session.id,
					sessionId: session.id,
					metadataId,
					value,
					unit,
				});
			} else {
				await deleteMetadataValue({
					db: databaseHandle(),
					subjectId: session.id,
					sessionId: session.id,
					metadataId,
				});
			}

			refreshDefaults++;
			onmetadatachange?.();
		}}
	/>
{/if}
