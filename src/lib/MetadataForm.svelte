<script lang="ts">
	import type { NamespacedMetadataID } from './schemas/common.js';
	import type { MetadataGroup, RuntimeValue } from './schemas/metadata.js';
	import type * as DB from '#lib/database.js';

	import { dequal } from 'dequal';
	import { watch } from 'runed';
	import { SvelteMap } from 'svelte/reactivity';

	import { databaseHandle, openDatabase, tables } from './idb.svelte.js';
	import Logo from './Logo.svelte';
	import Metadata from './Metadata.svelte';
	import { deleteMetadataValue, storeMetadataValue } from './metadata/storage.js';
	import MetadataList from './MetadataList.svelte';

	interface Props {
		/** Disable interactions */
		disabled?: boolean;
		defs: DB.Metadata[];
		groups: (typeof MetadataGroup.infer)[];
		order: NamespacedMetadataID[];
		values: Record<NamespacedMetadataID, DB.MetadataValue>;
		options?: Record<NamespacedMetadataID, DB.MetadataEnumVariant[]>;
		onmetadatachange?: (
			metadata: NamespacedMetadataID,
			value: undefined | RuntimeValue,
			unit: undefined | string
		) => Promise<void> | void;
		/** Bind to this prop to check if all metadata values are valid (required metadata are filled, nothing breaks constraints, etc). Maps metadata IDs to error messages for that metadata */
		errors?: Map<NamespacedMetadataID, string[]>;
	}

	let {
		defs,
		values,
		groups,
		options,
		order,
		disabled = false,
		errors = new SvelteMap(),
		onmetadatachange,
	}: Props = $props();
</script>

{#if defs.length === 0}
	<div class="empty">
		<Logo variant="empty" />
		Aucune métadonnée à renseigner
	</div>
{:else}
	<form class="metadata" pw-testid="session-metadata" class:disabled>
		<MetadataList definitions={defs} {values} {groups} ordering={order}>
			{#snippet children(def, value)}
				<Metadata
					requiredness="all"
					options={options[def.id]}
					definition={def}
					{value}
					onvalidation={(messages) => {
						if (messages.length > 0) {
							errors.set(def.id, messages);
						} else {
							errors.delete(def.id);
						}
					}}
					onchange={async ({ value: v, unit }) => {
						if (dequal(v, value?.value) && unit === value?.unit) return;

						await onmetadatachange?.(def.id, v, unit);
					}}
				/>
			{/snippet}
		</MetadataList>
	</form>
{/if}

<style>
	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1rem;
		margin: 3rem 0;

		--size: 5rem; /* Logo size */
	}

	form {
		--metadata-list-gap: 2em;

		&.disabled {
			pointer-events: none;
			opacity: 0.75;
		}
	}
</style>
