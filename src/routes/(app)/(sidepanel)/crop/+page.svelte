<script lang="ts">
	import { watch } from 'runed';
	import { onMount } from 'svelte';
	import { fade } from 'svelte/transition';

	import AreaObservations from '#lib/AreaObservations.svelte';
	import ButtonSecondary from '#lib/ButtonSecondary.svelte';
	import CardImageFile from '#lib/CardMediaFile.svelte';
	import * as idb from '#lib/idb.svelte.js';
	import { deleteImageOrAudioFile, mediaIsAnalyzed } from '#lib/images.js';
	import Logo from '#lib/Logo.svelte';
	import { mergeMetadataValues } from '#lib/metadata/index.js';
	import { goto } from '#lib/paths.js';
	import { cancelTask, detectMore } from '#lib/queue.svelte.js';
	import { seo } from '#lib/seo.svelte.js';
	import { uiState } from '#lib/uistate.svelte.js';
	import { avg, groupBy, nonnull } from '#lib/utils.js';

	seo({ title: 'Recadrer' });

	const items = $derived(
		[
			...groupBy(
				[...idb.tables.Image.state, ...idb.tables.Sound.state],
				(img) => img.fileId ?? ''
			).entries(),
		].map(([fileId, images]) => ({
			id: fileId,
			sessionId: images[0].sessionId,
			addedAt: new Date(avg(images.map((i) => i.addedAt.getTime()))),
			name: images[0].filename,
			virtual: false,
			metadata: mergeMetadataValues(
				images.map((img) => img.metadata),
				{
					definitions: idb.tables.Metadata.state,
					// TODO
					options: {},
				}
			),
			data: {
				images,
				isAudio: images.some((image) => image._table === 'Sound'),
			},
		}))
	);

	$effect(() => {
		uiState.imageOpenedInCropper = '';
	});

	onMount(() => {
		detectMore(
			[...idb.tables.Image.state, ...idb.tables.Sound.state]
				.map(({ fileId }) => fileId)
				.filter(nonnull)
				.filter((fileId) => !mediaIsAnalyzed(uiState.currentProtocol, fileId))
		);
	});

	watch(
		() => uiState.imagePreviouslyOpenedInCropper,
		() => {
			uiState.setSelection?.([uiState.imagePreviouslyOpenedInCropper]);
		}
	);
</script>

<main class="observations" in:fade={{ duration: 100 }}>
	<AreaObservations {items} zone="crop">
		{#snippet item({ images, isAudio }, { id: fileId })}
			<CardImageFile
				{fileId}
				{images}
				boxes="show-all"
				highlighted={fileId === uiState.imagePreviouslyOpenedInCropper}
				loadingStatusText="Analyse…"
				type={isAudio ? 'audio/x-unknown' : 'image/x-unknown'}
				onretry={() => {
					uiState.erroredMedia.delete(fileId);
					detectMore([fileId]);
				}}
				ondelete={async () => {
					cancelTask(fileId, 'Cancelled by user');
					uiState.processing.removeFile(fileId);
					await deleteImageOrAudioFile(fileId);
				}}
				onclick={async (_e, set) => {
					set({ status: 'loading', loadingStatusText: 'Ouverture…' });
					await goto('/(app)/(sidepanel)/o/[observation]/crop/[image]', {
						image: fileId,
						observation: '_',
					});
				}}
			/>
		{/snippet}
	</AreaObservations>
	{#if !items.length}
		<div class="empty">
			<Logo variant="empty" --size="6em" />
			<p>Aucune image</p>
			<ButtonSecondary onclick={() => goto('/import/')}>Importer</ButtonSecondary>
		</div>
	{/if}
</main>

<style>
	.observations {
		display: flex;
		flex-direction: column;
		flex-grow: 1;
	}

	.empty {
		display: flex;
		flex-direction: column;
		gap: 1em;
		max-width: 400px;
		justify-content: center;
		align-items: center;
		margin: auto;
	}
</style>
