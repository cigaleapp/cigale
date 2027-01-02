<script lang="ts">
	import type { Props as CardMediaProps } from './CardMedia.svelte';
	import type * as DB from '#lib/database.js';

	import { toTopLeftCoords } from '#lib/boundingboxes.js';
	import { tables } from '#lib/idb.svelte.js';
	import { isDebugMode } from '#lib/settings.svelte.js';
	import { uiState } from '#lib/uistate.svelte.js';
	import { nonnull } from '#lib/utils.js';

	import CardMedia from './CardMedia.svelte';

	interface Props {
		observation: DB.Observation;
		/** The images of the observation */
		images: DB.Image[];
		/** The sounds of the observation */
		sounds: DB.Sound[];
		/** Whether this image is highlighted */
		highlighted?: boolean;
	}

	const {
		observation,
		images,
		sounds,
		highlighted = false,
		...rest
	}: Omit<Partial<CardMediaProps>, keyof Props> & Props = $props();

	const errorMessages = $derived(
		[...images, ...sounds].flatMap(({ metadataErrors, id }) => {
			const otherError = uiState.erroredMedia.get(id);
			if (otherError) return [otherError];

			return Object.entries(metadataErrors).flatMap(([metadataId, errors]) => {
				const metadata = tables.Metadata.getFromState(metadataId);
				return errors.map(
					(e) => `${e.kind} sur ${metadata?.label || metadataId}: ${e.message}`
				);
			});
		})
	);

	const status = $derived.by(() => {
		if ([...images, ...sounds].some(({ id }) => uiState.queuedImages.has(id))) return 'queued';
		if ([...images, ...sounds].some(({ id }) => uiState.loadingMedia.has(id))) return 'loading';
		if (errorMessages.length > 0) return 'errored';
		return 'ok';
	});

	const tooltip = $derived.by(() => {
		if (status === 'errored') {
			return errorMessages.join('\n');
		}

		if (isDebugMode())
			return `${observation.id} @ ${observation.addedAt.toISOString()} [${observation.sessionId}]`;
	});

	const previewImage = $derived(images.at(0) ?? sounds.at(0));

	const audiofile = $derived(
		previewImage?.fileId ? tables.AudioFile.getFromState(previewImage.fileId) : undefined
	);
</script>

<CardMedia
	id={observation.id}
	title={observation.label}
	image={previewImage?.fileId ? uiState.getPreviewURL(previewImage.fileId) : undefined}
	{audiofile}
	dimensions={previewImage?._table === 'Image'
		? previewImage.dimensions
		: audiofile?.spectrogram.imageDimensions}
	type={previewImage?._table === 'Sound' ? 'audio/x-unknown' : 'image/x-unknown'}
	selected={uiState.selection.includes(observation.id)}
	stacksize={observation.images.length + observation.sounds.length}
	boxes="apply-first"
	{tooltip}
	{status}
	{highlighted}
	{...rest}
	boundingBoxes={[...images, ...sounds]
		.map((img) => uiState.cropMetadataValueOf(img)?.value)
		.filter(nonnull)
		.map((box) => toTopLeftCoords(box))}
/>
