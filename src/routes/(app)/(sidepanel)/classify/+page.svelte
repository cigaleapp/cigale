<script lang="ts">
	import type * as DB from '#lib/database.js';
	import type { GalleryItem } from '#lib/gallery.js';
	import type { NamespacedMetadataID } from '#lib/schemas/common.js';

	import { watch } from 'runed';
	import { SvelteSet } from 'svelte/reactivity';
	import { fade } from 'svelte/transition';

	import IconLoaded from '~icons/ri/check-line';
	import AreaObservations from '#lib/AreaObservations.svelte';
	import ButtonSecondary from '#lib/ButtonSecondary.svelte';
	import CardImage from '#lib/CardImage.svelte';
	import CardObservation from '#lib/CardObservation.svelte';
	import { databaseHandle, tables } from '#lib/idb.svelte.js';
	import { deleteImageOrSound, mediaBufferWasSaved, mediaIsClassified } from '#lib/images.js';
	import { defineKeyboardShortcuts } from '#lib/keyboard.svelte.js';
	import Logo from '#lib/Logo.svelte';
	import { IsMobile } from '#lib/mobile.svelte.js';
	import { loadModel } from '#lib/neural/models.js';
	import {
		deleteObservation,
		ensureNoLoneImagesOrSounds,
		observationMetadata,
	} from '#lib/observations.js';
	import { goto } from '#lib/paths.js';
	import ProgressBar from '#lib/ProgressBar.svelte';
	import { cancelTask, classifyMore } from '#lib/queue.svelte.js';
	import { seo } from '#lib/seo.svelte.js';
	import { getSetting } from '#lib/settings.svelte.js';
	import { toasts } from '#lib/toasts.svelte.js';
	import { uiState } from '#lib/uistate.svelte.js';
	import { isAbortError, nonnull } from '#lib/utils.js';

	type Item = GalleryItem<{
		image: DB.Image | undefined;
		sound: DB.Sound | undefined;
		observation: DB.Observation | undefined;
		images: DB.Image[];
		sounds: DB.Sound[];
	}>;

	seo({ title: 'Classification' });

	const { data } = $props();

	const mobile = IsMobile();
	const isdesktop = $derived(!mobile.current);

	const items: Item[] = $derived(
		tables.Observation.state.map((obs) => ({
			id: obs.id,
			sessionId: obs.sessionId,
			addedAt: obs.addedAt,
			name: obs.label,
			metadata: observationMetadata({
				definitions: tables.Metadata.state,
				observation: obs,
				medias: [
					...obs.images.map((id) => tables.Image.getFromState(id)).filter(nonnull),
					...obs.sounds.map((id) => tables.Sound.getFromState(id)).filter(nonnull),
				],
			}),
			virtual: false,
			data: {
				image: undefined,
				observation: obs,
				images: obs.images.map((id) => tables.Image.getFromState(id)).filter(nonnull),
				sounds: obs.sounds.map((id) => tables.Sound.getFromState(id)).filter(nonnull),
			},
		}))
	);

	let unrolledObservation = $state('');

	const unroll: [string, Item[]] = $derived([
		unrolledObservation,
		items
			.find((item) => item.id === unrolledObservation)
			?.data.images.map((img) => ({
				id: img.id,
				name: img.filename,
				addedAt: img.addedAt,
				sessionId: img.sessionId,
				metadata: img.metadata,
				virtual: false,
				data: {
					image: img,
					observation: undefined,
					images: [img],
				},
			})) ?? [],
	]);

	/** Persist across route changes so the same model is not fetched twice. */
	// Use uiState.loadedInferenceSessions which persists on the UIState singleton

	/**
	 * loaded and total bytes counts, set and updated by loadModel()
	 */
	let modelLoadingProgress = $state(0);

	let modelAbortController = new AbortController();
	let classifmodelLoaded = $state(false);
	let classifModelLoadingError = $state<Error | undefined>();

	function queueClassificationsIfReady() {
		if (!classifmodelLoaded) return;
		if (classifModelLoadingError) return;
		if (!uiState.classificationInferenceAvailable) return;

		const toClassify = [...tables.Image.state, ...tables.Sound.state].filter(
			(media) =>
				mediaBufferWasSaved(media) &&
				!mediaIsClassified(media) &&
				!uiState.loadingMedia.has(media.id) &&
				uiState.cropMetadataValueOf(media)
		);

		classifyMore(toClassify.map((i) => i.id));
	}

	const loadedModels = new SvelteSet<NamespacedMetadataID>();
	async function loadAllClassifModels() {
		const protocol = uiState.currentProtocol;
		if (!protocol) return;
		const protocolId = protocol.id;

		const enabledMetadata = uiState.enabledClassificationMetadata;
		const modelLoads = enabledMetadata.map((metadata) => ({
			metadataId: metadata.id,
			selector: uiState.selectedClassificationModels[metadata.id] ?? {
				kind: 'disabled',
			},
		}));

		// If nothing is enabled, there is nothing to load.
		if (modelLoads.length === 0) {
			classifmodelLoaded = true;
			return;
		}

		if (!uiState.classificationInferenceAvailable) return;

		classifmodelLoaded = false;
		modelLoadingProgress = 0;

		modelAbortController.abort();
		classifModelLoadingError = undefined;
		const controller = new AbortController();
		modelAbortController = controller;

		try {
			for (const [i, { metadataId, selector }] of modelLoads.entries()) {
				const sessionId = await loadModel({
					task: 'classification',
					alreadyLoadedSessions: uiState.loadedInferenceSessions,
					db: databaseHandle(),
					enableWebGPU: await getSetting('enableWebGPU'),
					swarpc: data.swarpc,
					abortSignal: controller.signal,
					protocolId,
					metadataId,
					selector: $state.snapshot(selector),
					onProgress(p) {
						modelLoadingProgress = (i + p) / modelLoads.length;
					},
				});

				loadedModels.add(metadataId);
				uiState.loadedInferenceSessions.add(sessionId);
			}
		} catch (error) {
			throw error;
		} finally {
			// Only mark as loaded and queue classifications if this load wasn't
			// superseded by a newer one (i.e. aborted). Otherwise a stale finally
			// would trigger classifyMore before the models are ready on the worker.
			if (!controller.signal.aborted) {
				classifmodelLoaded = true;
				queueClassificationsIfReady();
			}
		}
	}

	watch(
		() => [uiState.enabledClassificationMetadata.length, uiState.selectedClassificationModels],
		() => {
			classifmodelLoaded = false;
			void loadAllClassifModels()
				.catch((error) => {
					if (isAbortError(error)) return;
					classifModelLoadingError = error;
					console.error(error);
					if (error instanceof AggregateError) {
						console.error(error.errors);
					}
					toasts.error(null, 'Erreur lors du chargement du modèle de classification');
				})
				.finally(() => {
					queueClassificationsIfReady();
				});
		}
	);

	$effect(() => {
		if (!uiState.setSelection) return;
		void ensureNoLoneImagesOrSounds();
	});

	defineKeyboardShortcuts('classification', {
		'$mod+Enter': {
			help: "Classifier l'image sélectionnée en plein écran",
			when: () =>
				uiState.selection.length === 1 &&
				!!tables.Observation.getFromState(uiState.selection[0]),
			async do() {
				let id = uiState.selection.at(0);
				if (!id) return;

				await goto('/(app)/(sidepanel)/o/[observation]/classify', { observation: id });
			},
		},
	});
</script>

{#snippet modelsource()}
	{#if uiState.classificationInferenceAvailable}
		{#each uiState.allClassificationMetadata as metadata (metadata.id)}
			{const selector = uiState.selectedClassificationModels[metadata.id] ?? 0}
			{const model = uiState.neuralModelBySelector(selector, metadata.id)}
			{const url = uiState.classificationModelUrl(selector, metadata.id)}

			{#if model}
				<div class="is-loaded">
					{#if loadedModels.has(metadata.id)}
						<IconLoaded />
					{/if}
				</div>
				<span class="metadata-label">{metadata.label}: </span>
				{#if url}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
					<a href={url.toString()} target="_blank" title={metadata.id}>
						<code>{url.pathname.split('/').at(-1)}</code>
					</a>
				{:else}
					{model.name}
				{/if}
			{/if}
		{/each}
	{/if}
{/snippet}

{#if !classifmodelLoaded}
	<main class="loading" in:fade={{ duration: 100 }}>
		<Logo loading />
		<p>Chargement du modèle de classification</p>
		<p class="source">{@render modelsource()}</p>
		<div class="progressbar">
			<ProgressBar percentage alwaysActive progress={modelLoadingProgress} />
		</div>
	</main>
{:else}
	<main class="observations" class:empty={!items.length} in:fade={{ duration: 100 }}>
		<AreaObservations {items} {unroll} zone="classify">
			{#snippet item({ observation, image, sounds, sound, images }, { id })}
				{#if observation}
					<CardObservation
						{observation}
						{images}
						{sounds}
						boxes="apply-first"
						loadingStatusText="Analyse…"
						onstacksizeclick={() => {
							unrolledObservation = unrolledObservation === id ? '' : id;
						}}
						onclick={async (_e, set) => {
							// Only open via simple click on mobile,
							// on desktop dbl click opens, since single click
							// is used to initiate selections
							// On mobile, selections can only be initiated via
							// long presses anyway.
							if (isdesktop) return;
							set({ status: 'loading', loadingStatusText: 'Ouverture…' });
							await goto('/(app)/(sidepanel)/o/[observation]/classify', {
								observation: observation.id,
							});
						}}
						ondoubleclick={async (_e, set) => {
							set({ status: 'loading', loadingStatusText: 'Ouverture…' });
							await goto('/(app)/(sidepanel)/o/[observation]/classify', {
								observation: observation.id,
							});
						}}
						onretry={() => {
							uiState.erroredMedia.delete(id);
							const imageIds = tables.Observation.getFromState(id)?.images;
							if (imageIds) {
								imageIds.forEach((id) => uiState.erroredMedia.delete(id));
								classifyMore(imageIds);
							} else {
								toasts.error(null, `L'observation ${id} est vide`);
							}
						}}
						ondelete={async () => {
							const imageIds = tables.Observation.getFromState(id)?.images ?? [id];
							imageIds.forEach((id) => cancelTask(id, 'Cancelled by user'));
							await deleteObservation(id, { notFoundOk: true, recursive: true });
							await deleteImageOrSound(id, undefined, true);
						}}
					/>
				{:else if image}
					<CardImage {image} boxes="apply-first" />
				{:else if sound}
					<CardSound {sound} />
				{/if}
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
{/if}

<style>
	.observations {
		display: flex;
		flex-direction: column;
		flex-grow: 1;
	}

	.observations.empty {
		justify-content: center;
		align-items: center;
		text-align: center;
	}

	.loading {
		display: flex;
		flex-direction: column;
		gap: 1.2em;
		justify-content: center;
		align-items: center;
		height: 100vh;
		/* Logo size */
		--size: 5em;
	}

	.loading .progressbar {
		width: 100%;
		max-width: 20em;
		display: flex;
		flex-direction: column;
		gap: 0.5em;
		align-items: center;
	}

	.loading .source {
		font-size: 0.8em;
		display: grid;
		grid-template-columns: 2ch max-content max-content;
		gap: 0.25em 1em;
	}

	.loading .is-loaded {
		color: var(--fg-success);
		display: flex;
		align-items: center;
		font-size: 1.2em;
	}

	.loading .metadata-label {
		font-size: 1.2em;
	}

	.empty {
		display: flex;
		flex-direction: column;
		gap: 1em;
	}
</style>
