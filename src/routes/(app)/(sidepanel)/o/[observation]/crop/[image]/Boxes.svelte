<script lang="ts" module>
	let showBoxesListHint = $derived(
		currentMedias().every(({ metadata }) => !metadata[uiState.cropMetadataId]?.manuallyModified)
	);

	export function boxesListHintShown() {
		return showBoxesListHint;
	}

	export function setBoxesListHintShown(shown: boolean) {
		showBoxesListHint = shown;
	}
</script>

<script lang="ts">
	import type { CenteredBoundingBox } from '#lib/boundingboxes.js';
	import type * as DB from '#lib/database.js';
	import type { SelectedBox } from './+page.svelte';

	import { spectrogramBoundingBoxDomains } from '#lib/audio/spectrogram.js';
	import {
		coordsFitter,
		dimensionsOfDomain,
		domainFromDimensions,
		toTopLeftCoords,
	} from '#lib/boundingboxes.js';
	import ButtonIcon from '#lib/ButtonIcon.svelte';
	import ButtonInk from '#lib/ButtonInk.svelte';
	import ConfidencePercentage from '#lib/ConfidencePercentage.svelte';
	import CroppedImg from '#lib/CroppedImg.svelte';
	import { percent } from '#lib/i18n.js';
	import { tables } from '#lib/idb.svelte.js';
	import { IsMobile } from '#lib/mobile.svelte.js';
	import OverflowableText from '#lib/OverflowableText.svelte';
	import SentenceJoin from '#lib/SentenceJoin.svelte';
	import Tooltip from '#lib/Tooltip.svelte';
	import { uiState } from '#lib/uistate.svelte.js';
	import { compareBy, mapValues, round } from '#lib/utils.js';
	import IconFocus from '~icons/ri/crosshair-line';
	import IconDelete from '~icons/ri/delete-bin-line';
	import IconRevert from '~icons/ri/reset-left-fill';
	import IconNeuralNet from '~icons/ri/sparkling-line';

	import {
		currentMedias,
		focusedImage,
		boundingBoxes as getBoundingBoxes,
		setFocusedImage,
	} from './+page.svelte';
	import {
		canRevertAll,
		canRevertCrop,
		deleteBoundingBox,
		deleteImageFileAndGotoNext,
		getInitialCrops,
		revertAll,
		revertToInferredCrop,
	} from './actions.svelte.js';
	import { tools } from './Toolbar.svelte';

	interface Props {
		selectedBox: SelectedBox;
	}

	let { selectedBox = $bindable() }: Props = $props();

	const mobile = IsMobile();

	const initialCrops = $derived(getInitialCrops());
	const boundingBoxes = $derived(getBoundingBoxes());
	const medias = $derived(currentMedias());
	const focusedImageId = $derived(focusedImage()?.id);
	const firstMedia = $derived(medias.at(0));
	const mediasWithBoxes = $derived(medias.filter((media) => media.id in boundingBoxes));

	const boundsDomain = $derived.by(() => {
		if (!firstMedia?.fileId) return;
		switch (firstMedia._table) {
			case 'Image': {
				return domainFromDimensions(firstMedia.dimensions);
			}
			case 'Sound': {
				const audiofile = tables.AudioFile.getFromState(firstMedia.fileId);
				if (!audiofile) return;

				return spectrogramBoundingBoxDomains(audiofile.spectrogram).pixels;
			}
		}
	});

	const audioBoxDimensions = $derived.by(() => {
		const audiofile = tables.AudioFile.getFromState(firstMedia.fileId);
		if (!audiofile) return;

		const fitter = coordsFitter(
			spectrogramBoundingBoxDomains(audiofile.spectrogram).timeFrequency
		);

		return mapValues(boundingBoxes, (box) => {
			const { w, y, x } = fitter(box);
			const mins = round((x * 1e-3) / 60);
			const secs = round((x * 1e-3) % 60, 2);

			return {
				timestamp: `${mins.toString().padStart(2, '0')}:${secs < 10 ? '0' : ''}${secs}`,
				duration: round(w * 1e-3, 2) + 's',
				frequencyRange: `${round(y * 1e-3, 1)}—${round((y + w) * 1e-3)} kHz`,
			};
		});
	});

	/**
	 * @returns  pixel dimensions of the box
	 */
	function roundedPixelDimensions(box: CenteredBoundingBox): [number, number] {
		if (!boundsDomain) return [0, 0];
		const scaler = coordsFitter(boundsDomain);

		const { w, h } = mapValues(scaler(box), Math.round);
		return [w, h];
	}

	const compareBoxes = compareBy<DB.Image | DB.Sound>((media) => {
		switch (media._table) {
			case 'Image':
				return media.addedAt.toISOString();
			case 'Sound':
				return audioBoxDimensions![media.id]?.timestamp;
		}
	});
</script>

<div class="info">
	{#if !mobile.current}
		<section class="top">
			<div class="preactions">
				<ButtonInk
					dangerous
					onclick={deleteImageFileAndGotoNext}
					help={{
						text: 'Supprimer cette image et passer à la suivante',
						keyboard: '$mod+Delete',
					}}
				>
					<IconDelete />
					Supprimer
				</ButtonInk>

				<ButtonInk
					help={{
						text: "Revenir au recadrage d'origine pour toutes les boîtes",

						keyboard: '$mod+U',
					}}
					onclick={revertAll}
					disabled={!canRevertAll()}
				>
					<IconRevert />
					Réinitialiser
				</ButtonInk>
			</div>
		</section>
	{/if}
	<section class="boxes">
		<ul>
			{#each mediasWithBoxes.toSorted(compareBoxes) as image, i (image.id)}
				{const box = $derived(boundingBoxes[image.id])}
				{const audio = $derived(audioBoxDimensions?.[image.id])}
				{const initBox = $derived(initialCrops[image.id])}
				{const [w, h] = $derived(roundedPixelDimensions(box))}
				{const isFocused = $derived(focusedImageId === image.id)}
				<li
					class:unfocused={focusedImageId && focusedImageId !== image.id}
					class:selected={selectedBox.imageId === image.id}
					aria-label="Boîte #{i + 1}"
				>
					{#if image.fileId && boundsDomain}
						<CroppedImg
							dimensions={dimensionsOfDomain(boundsDomain)}
							box={toTopLeftCoords(box)}
							src={uiState.getPreviewURL(image.fileId)}
							class="thumb"
						/>
					{/if}
					<div class="text">
						<p class="index">
							{#if audio}
								Boîte à <code>{audio.timestamp}</code>
							{:else}
								Boîte #{i + 1}
							{/if}
						</p>
						<p class="dimensions">
							<code>
								<OverflowableText
									text={audio
										? // ? `${audio.duration} · ${audio.frequencyRange}`
											`${audio.duration}`
										: `${w}×${h}`}
								/>
							</code>
							<!-- we have a neural-infered value only, put the confidence next to the value -->
							{#if initBox && !image.metadata[uiState.cropMetadataId].manuallyModified}
								<span class="sep">&middot;</span>
								<ConfidencePercentage
									compact={mobile.current}
									value={initBox.confidence}
								>
									<div class="confidence-icon">
										<IconNeuralNet />
									</div>
								</ConfidencePercentage>
							{/if}
						</p>
					</div>
					<div class="actions">
						{#if Object.values(boundingBoxes).length > 1}
							<ButtonIcon
								help={isFocused
									? 'Réafficher les autres boîtes'
									: 'Masquer les autres boîtes'}
								keyboard="F"
								onclick={() => setFocusedImage(isFocused ? null : image.id)}
								crossout={isFocused}
							>
								<IconFocus />
							</ButtonIcon>
						{/if}
						<ButtonIcon
							help={initBox
								? `Revenir au recadrage d'origine 
									(${roundedPixelDimensions(initBox.value).join(' × ')}, ${percent(initBox.confidence)} de confiance)`
								: "Recadrage d'origine indisponible"}
							keyboard="u"
							disabled={!canRevertCrop(image.id)}
							onclick={() => revertToInferredCrop(image.id)}
						>
							<IconRevert />
						</ButtonIcon>
						<ButtonIcon
							help="Supprimer la boîte sélectionnée"
							keyboard="Delete"
							onclick={async () => deleteBoundingBox(image.id)}
						>
							<IconDelete />
						</ButtonIcon>
					</div>
				</li>
			{/each}
			{#if showBoxesListHint}
				<li class="boxes-list-hint">
					<p>
						{@html 'Pour créer une nouvelle boîte,<wbr /> utilisez les outils'}
						<SentenceJoin
							items={tools.filter((tool) => tool.createMode !== 'off')}
							key={(t) => t.name}
							final="ou"
						>
							{#snippet children({ icon: Icon, help, shortcut })}
								<Tooltip text={help} keyboard={shortcut}>
									<Icon />
								</Tooltip>
							{/snippet}
						</SentenceJoin>
					</p>
					{#if !mobile.current}
						<p>
							Sélectionnez une boîte avec 1 à 9 pour la modifier avec des raccourcis
							clavier
						</p>
					{/if}
				</li>
			{/if}
		</ul>
	</section>
</div>

<style>
	.info {
		padding: 1em 1.5em;
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 1em;
		height: 100%;

		/* to make resize work */
		resize: horizontal;
		overflow-x: hidden;

		@media (max-width: 600px) {
			padding: 0;
		}
	}

	.info .top {
		display: flex;
		flex-direction: column;
		gap: 0.5em;
	}

	.info .top .preactions {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5em;
	}

	.boxes {
		overflow-y: auto;
	}

	.boxes ul {
		display: flex;
		flex-direction: column;
		gap: 0.5em;
		list-style: none;
		padding-left: 0;
	}

	.boxes li {
		display: flex;
		gap: 1em;
	}

	.boxes li:not(.boxes-list-hint) {
		padding: 0.5em 1em;
		align-items: center;
	}

	.boxes li.unfocused {
		opacity: 0.5;
	}

	.boxes li.selected {
		background: var(--bg-primary-translucent);
	}

	.boxes li.boxes-list-hint {
		margin-top: 1em;
		color: var(--gay);
		flex-direction: column;
	}

	.boxes li.boxes-list-hint p,
	.boxes li.boxes-list-hint p :global(.icon) {
		vertical-align: middle;
	}

	.boxes li :global(.thumb) {
		--size: 4rem;
		width: var(--size);
		height: var(--size);
		border-radius: var(--corner-radius);
		background: color-mix(in srgb, var(--gray) 35%, transparent);
		flex-shrink: 0;
	}

	.boxes li .text {
		overflow: hidden;
	}

	code {
		font-size: 0.8em;
	}

	.boxes li .dimensions {
		display: flex;
		align-items: center;
		gap: 0.5em;

		&,
		code {
			overflow: hidden;
		}
	}

	.boxes li .confidence-icon {
		font-size: 0.7rem;
		margin-right: 0.25em;
		display: flex;
		align-items: center;
	}

	.boxes li .actions {
		margin-left: auto;
		flex-shrink: 0;
	}
</style>
