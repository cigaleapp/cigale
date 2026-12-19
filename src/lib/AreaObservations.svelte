<!-- 
@component

A zone where observations can be selected, by dragging or via keyboard shortcuts.

The zone where dragging can be performed is defined by the _parent element_ of the component.

⚠️ Using this component registers keyboard shortcuts for the whole page: 

- `CmdOrCtrl+A` to select all observations
- `CmdOrCtrl+D` to deselect all observations

-->

<script lang="ts" generics="ItemData">
	import type { GalleryItem } from '#lib/gallery';
	import type { GroupSettings, Session, SortSettings } from '#lib/schemas/sessions';

	import { watch } from 'runed';
	import { SvelteSet } from 'svelte/reactivity';
	import { fade } from 'svelte/transition';

	import IconCollapse from '~icons/ri/arrow-down-s-line';
	import IconExpand from '~icons/ri/arrow-right-s-line';
	import IconTrash from '~icons/ri/delete-bin-line';
	import { IsMobile } from '#lib/mobile.svelte.js';
	import { uiState } from '#lib/uistate.svelte.js';

	import ButtonIcon from './ButtonIcon.svelte';
	import ButtonInk from './ButtonInk.svelte';
	import DebugOnly from './DebugOnly.svelte';
	import { DragSelect } from './dragselect.svelte.js';
	import { galleryItemsGrouper, galleryItemsSorter } from './gallery.js';
	import { openTransaction } from './idb.svelte.js';
	import { deleteImageOrSound } from './images.js';
	import { defineKeyboardShortcuts } from './keyboard.svelte.js';
	import Logo from './Logo.svelte';
	import { mutationobserver, resizeobserver } from './mutations.js';
	import { deleteObservation } from './observations.js';
	import OverflowableText from './OverflowableText.svelte';
	import { cancelTask } from './queue.svelte.js';
	import { isDebugMode } from './settings.svelte.js';
	import { toasts } from './toasts.svelte.js';
	import { tooltip } from './tooltips.js';
	import { compareBy, entries } from './utils.js';

	type ZoneOrPending = Exclude<keyof (typeof Session.infer)['sort'], 'global'> | 'pending';
	type Zone = Exclude<ZoneOrPending, 'pending'>;
	type Item = GalleryItem<ItemData>;

	interface Props {
		items: Item[];
		item: import('svelte').Snippet<[ItemData, Item]>;
		highlight?: string;
		zone: ZoneOrPending;
		unroll?: [string, Item[]] | undefined;
		sort?: typeof SortSettings.infer | null;
		group?: typeof GroupSettings.infer | null;
	}

	let {
		items,
		item,
		zone,
		highlight,
		unroll = ['', []],
		sort: sortSettingsOverride,
		group: groupSettingsOverride,
	}: Props = $props();

	const mobile = IsMobile();

	const componentId = $props.id();

	const [unrolledId, unrolledItems] = $derived(unroll);

	/**
	 * Set of group `sortKey`s that are collapsed
	 */
	const collapsedGroups = new SvelteSet<string | number>();

	watch([() => grouper], () => {
		// Clear collapsed groups when grouping changes
		collapsedGroups.clear();
	});

	let imagesContainer = $state<HTMLElement>();
	let dragselect: DragSelect | undefined;

	watch([() => mobile.current], () => {
		if (mobile.current) {
			console.debug('mobile device detected, disabling drag selection');
			uiState.setSelection = (newSelection) => {
				console.debug(`[AreaObservations] set selection`, newSelection);
				uiState.selection = [...new Set(newSelection)];
			};
			// Set onemptyclick. When a selection is non empty, clear selection instead of calling the callback
			// Set the handler on imagesContainer
			if (imagesContainer) {
				imagesContainer.onclick = (e) => {
					if (e.currentTarget !== e.target) return;
					if (e.target?.dataset?.startsSelection === undefined) return;
					console.debug('click on images container', e.target);
					if (uiState.selection.length > 0) {
						uiState.selection = [];
						dragselect?.setSelection([]);
						e.preventDefault();
						e.stopPropagation();
					}
				};
			}

			return () => {
				uiState.setSelection = undefined;
				if (imagesContainer) imagesContainer.onclick = null;
			};
		}

		if (!imagesContainer) return;

		dragselect?.destroy();
		dragselect = new DragSelect(imagesContainer, uiState.selection);
		dragselect.setSelection(uiState.selection);
		uiState.setSelection = (newSelection) => {
			console.debug(`[AreaObservations] set selection`, newSelection);
			if (!dragselect) {
				console.error('dragselect not initialized');
				return;
			}
			dragselect.setSelection(newSelection);
		};

		return () => {
			dragselect?.destroy();
			uiState.setSelection = undefined;
		};
	});

	$effect(() => {
		uiState.selection = [...new Set(dragselect?.selection ?? [])];
	});

	defineKeyboardShortcuts('observations', {
		// Also register Ctrl-A to select all
		'$mod+a': {
			help: 'Tout sélectionner',
			when: ({ target }) => !(target instanceof HTMLInputElement),
			do: () => {
				dragselect?.selectAll();
			},
		},
		// And Ctrl-D to deselect all
		'$mod+d': {
			help: 'Tout désélectionner',
			when: ({ target }) => !(target instanceof HTMLInputElement),
			do: () => {
				dragselect?.selectNone();
			},
		},
	});

	/**
	 * Virtualizes the key for the {#each} block, if needed. See doc for the `virtual` property on `items` prop's type
	 */
	function virtualizeKey({ id, virtual = false }: { id: string; virtual?: boolean }) {
		if (!virtual) return id;
		return `${id}_virtual`;
	}

	$effect(() => {
		const scrollTo = imagesContainer?.querySelector(`[data-id="${highlight}"]`);
		if (!scrollTo) return;
		scrollTo.style.scrollMarginTop = '10vh';
		scrollTo.scrollIntoView({
			behavior: 'instant',
			block: 'start',
			inline: 'nearest',
		});
	});

	let grouper = $state<null | ((_item: Item) => [string | number, string])>();

	const groupingSettings = $derived.by(() => {
		// override applies when defined (not undefined). but CAN be defined AND set to null (no grouping, but overrides default grouping), so we only use it if set to anything other than undefined
		if (groupSettingsOverride !== undefined) return groupSettingsOverride;

		const fallbackSettings = {
			field: 'none',
			tolerances: { dates: 'day', decimal: 'unit' },
		} as const;

		return (
			// @ts-expect-error zone=pending will make this undefined so itll fallback, this is the expected behavior
			uiState.currentSession?.group[zone] ??
			uiState.currentSession?.group.global ??
			fallbackSettings
		);
	});

	$effect(() => {
		// Grouping settings not loaded yet
		if (groupingSettings === undefined) return;
		// Grouping settings set to "no grouping"
		if (groupingSettings === null) {
			grouper = null;
			return;
		}

		void galleryItemsGrouper(groupingSettings)
			.then((result) => {
				grouper = result;
			})
			.catch((e) => {
				console.error('couldnt set grouper', e);
				toasts.error(null, 'Impossible de regrouper avec les paramètres choisis');
				grouper = null;
			});
	});

	let sorter = $state<(_a: Item, _b: Item) => number>();

	const sortingSettings = $derived.by(() => {
		// override applies when defined (not undefined). but CAN be defined AND set to null (no sorting, but overrides default sorting), so we only use it if set to anything other than undefined
		if (sortSettingsOverride !== undefined) return sortSettingsOverride;

		const fallbackSettings = { field: 'id', direction: 'asc' } as const;

		return (
			// zone=pending will make this undefined so itll fallback
			uiState.currentSession?.sort[zone as Zone] ??
			uiState.currentSession?.sort.global ??
			fallbackSettings
		);
	});

	$effect(() => {
		// Sorting settings not loaded yet
		if (sortingSettings === undefined) return;
		// Sorting settings set to "don't sort"
		if (sortingSettings === null) {
			// Sorting is stable in JS so this wont affect a pre-sorted items array
			sorter = () => 0;
			return;
		}

		void galleryItemsSorter(sortingSettings)
			.then((result) => {
				sorter = result;
			})
			.catch((e) => {
				console.error('couldnt set sorter', e);
				toasts.error(null, 'Impossible de trier avec les paramètres choisis');
				sorter = compareBy('id');
			});
	});

	/**
	 * undefined means the items are still being grouped/sorted (e.g. grouper and sorter are not loaded yet)
	 */
	const groups = $derived.by<Array<{ label: string; sortKey: string | number; items: Item[] }>>(
		() => {
			if (grouper === undefined) return undefined;
			if (sorter === undefined) return undefined;

			/** @type {Record<string, {items: Item[], sortKey: string|number}>} */
			const grouped = {};

			if (grouper) {
				for (const item of items) {
					const [sortKey, label] = grouper(item);
					grouped[label] ??= { items: [], sortKey };
					grouped[label].items.push(item);
				}
			} else {
				grouped[''] = { items, sortKey: 0 };
			}

			return entries(grouped)
				.map(([label, { items, sortKey }]) => ({
					label,
					sortKey,
					items: items.sort(sorter),
				}))
				.sort(compareBy(({ sortKey }) => sortKey));
		}
	);

	function roundUnrolledCorners() {
		const items = [
			...(imagesContainer?.querySelectorAll('.item-unroll-container.unrolled') ?? []),
		];

		const itemCoords = [...items].map((el) => el.getBoundingClientRect());

		imagesContainer?.querySelectorAll('.item-unroll-container.unrolled').forEach((el) => {
			if (!(el instanceof HTMLElement)) return;
			const coords = el.getBoundingClientRect();

			const row = itemCoords.filter(({ y }) => y === coords.y);
			const column = itemCoords.filter(({ x }) => x === coords.x);

			el.dataset.roundCornerTop = column.every(({ y }) => y >= coords.y).toString();
			el.dataset.roundCornerBottom = column.every(({ y }) => y <= coords.y).toString();
			el.dataset.roundCornerLeft = row.every(({ x }) => x >= coords.x).toString();
			el.dataset.roundCornerRight = row.every(({ x }) => x <= coords.x).toString();
		});
	}
</script>

<section
	class="images"
	pw-testid="observations-area"
	bind:this={imagesContainer}
	use:resizeobserver={{
		onresize() {
			roundUnrolledCorners();
		},
	}}
	use:mutationobserver={{
		childList: true,
		subtree: true,
		onchildList() {
			if (!imagesContainer) return;
			dragselect?.refreshSelectables();
			dragselect?.setSelection(uiState.selection);
			roundUnrolledCorners();
		},
	}}
>
	{#if groups}
		<div class="groups" in:fade={{ duration: 200 }}>
			{#each groups as { label, items, sortKey } (sortKey)}
				<section
					class="group"
					role="region"
					aria-label={label}
					id="{componentId}-group-{sortKey}"
				>
					{#if label}
						<header
							use:tooltip={isDebugMode() ? `sort key = ${sortKey}` : undefined}
							aria-expanded={!collapsedGroups.has(sortKey)}
							aria-controls="{componentId}-group-{sortKey}"
						>
							<ButtonIcon
								help={collapsedGroups.has(sortKey)
									? 'Développer le groupe'
									: 'Réduire le groupe'}
								onclick={async () => {
									if (collapsedGroups.has(sortKey)) {
										collapsedGroups.delete(sortKey);
									} else {
										collapsedGroups.add(sortKey);
									}
								}}
							>
								{#if collapsedGroups.has(sortKey)}
									<IconExpand />
								{:else}
									<IconCollapse />
								{/if}
							</ButtonIcon>
							<h2>
								<OverflowableText text={label} />
							</h2>
							<p>
								{items.length}
							</p>
							<div class="actions">
								<ButtonInk
									dangerous
									help="Suppprimer tout les éléments de ce groupe"
									onclick={async () => {
										await openTransaction(
											[
												'Image',
												'Observation',
												'ImageFile',
												'ImagePreviewFile',
											],
											{},
											async (tx) => {
												for (const { id } of items) {
													cancelTask(id, 'Cancelled by user');
													await deleteObservation(id, {
														notFoundOk: true,
														recursive: true,
													});
													await deleteImageOrSound(id, tx, true);
												}
											}
										);
									}}
								>
									<IconTrash />
									{#if !mobile.current}
										Supprimer
									{/if}
								</ButtonInk>
							</div>
						</header>
					{/if}
					{#if !collapsedGroups.has(sortKey)}
						<div class="items" data-starts-selection>
							{#each items as props (virtualizeKey(props))}
								{@const unrolled = unrolledId === props.id}
								<div class="item-unroll-container" class:unrolled>
									{@render item(props.data, props)}
								</div>
								{#if unrolled}
									{#each unrolledItems as innerProps (virtualizeKey(innerProps))}
										<div class="item-unroll-container" class:unrolled>
											{@render item(innerProps.data, innerProps)}
										</div>
									{/each}
								{/if}
							{/each}
						</div>
					{/if}
				</section>
			{/each}
		</div>
	{:else}
		<div class="loading">
			<Logo loading />
			<p>Tri en cours…</p>
		</div>
	{/if}

	{#if isDebugMode() && items.length > 0}
		<div class="debug">
			<DebugOnly
				data={{
					session: uiState.currentSessionId,
					selection: uiState.selection.slice(0, 10),
					queued: [...uiState.queuedImages].slice(0, 10),
					loading: [...uiState.loadingMedia].slice(0, 10),
					errored: [...uiState.erroredMedia.keys()].slice(0, 10),
					preview_urls: [...uiState.previewURLs.keys()].slice(0, 10),
				}}
			/>
		</div>
	{/if}
</section>

<style>
	.group .items {
		display: flex;
		flex-wrap: wrap;
		align-content: flex-start;
		padding: 0 2.5em;

		@media (max-width: 600px) {
			padding: 0;
		}
	}

	.item-unroll-container {
		padding: 1em;

		@media (max-width: 600px) {
			padding: 0.5em;
		}
	}

	.item-unroll-container.unrolled {
		background-color: var(--bg-primary-translucent);
	}

	.item-unroll-container.unrolled {
		&:global([data-round-corner-top='true'][data-round-corner-left='true']) {
			border-top-left-radius: var(--corner-radius);
		}
		&:global([data-round-corner-top='true'][data-round-corner-right='true']) {
			border-top-right-radius: var(--corner-radius);
		}
		&:global([data-round-corner-bottom='true'][data-round-corner-left='true']) {
			border-bottom-left-radius: var(--corner-radius);
		}
		&:global([data-round-corner-bottom='true'][data-round-corner-right='true']) {
			border-bottom-right-radius: var(--corner-radius);
		}
	}

	.images:has(.loading) {
		height: 100%;

		.loading {
			--size: 4em;
			display: flex;
			flex-direction: column;
			gap: 1.2em;
			justify-content: center;
			align-items: center;
			height: 100%;
		}
	}

	.images {
		display: flex;
		flex-direction: column;
		gap: 3em;

		@media (max-width: 600px) {
			padding-bottom: 1em;
		}
	}

	.group header {
		user-select: none;
		display: flex;
		align-items: center;
		justify-content: start;
		gap: 0.5em;
		position: sticky;
		container-type: scroll-state;
		top: 0;
		left: 0;
		right: 0;
		z-index: 100;
		background-color: var(--bg-neutral);
		padding: 0 2.5em 0.75em 2.5em;

		* {
			font-size: 1.1rem;
		}

		.actions {
			margin-left: auto;
		}

		h2 {
			margin-right: 0.5em;
			max-width: calc(100vw - 10rem);
			display: flex;
			align-items: center;
		}

		&::after {
			position: absolute;
			inset: auto 0 0 0;
			content: '';
			border-bottom: 1px solid transparent;
			transition: border-color 0.2s;
		}

		@container scroll-state(stuck: top) {
			&::after {
				border-color: rgb(from var(--gray) r g b / 75%);
			}
		}

		@media (max-width: 600px) {
			padding: 0.125em 0.75em 0.125em 0.5em;

			&:not(:first-child) {
				margin-top: 0.5em;
			}

			.actions {
				margin-left: 0;
			}

			h2 {
				margin-right: auto;
				max-width: calc(100vw - 8rem);
				font-weight: 500;
				font-size: 0.95rem;
			}
		}
	}

	.debug {
		min-width: 20ch;
		width: 100%;
		flex-grow: 1;
		margin-top: 2rem;
	}
</style>
