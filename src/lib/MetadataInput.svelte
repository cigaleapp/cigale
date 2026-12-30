<script lang="ts">
	import type { Metadata, MetadataEnumVariant } from './database.js';
	import type { MaybeLoading } from './LoadingText.svelte';
	import type { Props as MetadataComboboxProps } from './MetadataCombobox.svelte';
	import type { NamespacedMetadataID } from './schemas/common.js';
	import type { MetadataFile, RuntimeValue } from './schemas/metadata.js';
	import type { ComponentProps } from 'svelte';

	import Icon from '@iconify/svelte';
	import { ArkErrors, type } from 'arktype';
	import { convert, MeasureKind, ms } from 'convert';
	import * as dates from 'date-fns';
	import { useDebounce } from 'runed';
	import { fade } from 'svelte/transition';

	import * as idb from '#lib/idb.svelte.js';
	import { createBytes, deleteObjectWithBytes } from '#lib/storage/utils.js';
	import IconIncrement from '~icons/ri/add-line';
	import IconCheck from '~icons/ri/check-line';
	import IconError from '~icons/ri/error-warning-fill';
	import IconGPS from '~icons/ri/map-pin-line';
	import IconDecrement from '~icons/ri/subtract-line';

	import ButtonIcon from './ButtonIcon.svelte';
	import ButtonInk from './ButtonInk.svelte';
	import { generateId } from './database.js';
	import DropdownMenu from './DropdownMenu.svelte';
	import EnumButtons from './EnumButtons.svelte';
	import FilePreview from './FilePreview.svelte';
	import { promptForFiles } from './files.js';
	import { addPointToGeoPolygon, getCurrentLocation } from './geolocation.js';
	import { errorMessage, formatBytesSize } from './i18n.js';
	import { databaseHandle } from './idb.svelte.js';
	import InputRange from './InputRange.svelte';
	import Lightbox from './Lightbox.svelte';
	import LoadingText, { Loading } from './LoadingText.svelte';
	import MetadataTypeswitch from './metadata/MetadataTypeswitch.svelte';
	import { serializeMetadataValue } from './metadata/serializing.js';
	import { metadataOptionsOf } from './metadata/storage.js';
	import MetadataCombobox from './MetadataCombobox.svelte';
	import { sendNotification } from './notifications.js';
	import OverflowableText from './OverflowableText.svelte';
	import { availableUnitsFor, displayUnit, NumericUnit, unitKind } from './schemas/units.js';
	import { resolveObjectWithBytes } from './storage/utils.js';
	import Switch from './Switch.svelte';
	import { toasts } from './toasts.svelte.js';
	import { tooltip } from './tooltips.js';
	import { uiState } from './uistate.svelte.js';
	import {
		cancellable,
		compareBy,
		corsfixIfLocalhost,
		gradientedColor,
		mapValues,
		pick,
		readableOn,
		round,
		safeJSONParse,
	} from './utils.js';
	import WorldLocationCombobox from './WorldLocationCombobox.svelte';

	interface Props {
		definition: Metadata;
		value: undefined | RuntimeValue;
		/** Shows up as additinal selected values if addToAlternativesBySelect is true */
		alternatives?: RuntimeValue[];
		confidences?: Record<string, number>;
		unit: typeof NumericUnit.infer | undefined;
		onblur: (
			// eslint-disable-next-line no-unused-vars
			value: undefined | RuntimeValue,
			// eslint-disable-next-line no-unused-vars
			unit?: typeof NumericUnit.infer | undefined,
			/** See addToAlternativesBySelect */
			// eslint-disable-next-line no-unused-vars
			alternatives?: RuntimeValue[]
		) => void | Promise<void>;
		validationErrors: ArkErrors | undefined;
		id: string;
		disabled?: boolean;
		options?: MetadataEnumVariant[] | undefined;
		// eslint-disable-next-line no-unused-vars
		optionIsDisabled?: (option: MetadataEnumVariant) => boolean | string;
		isCompactEnum?: boolean;
		/** Remove metadata by de-selecting enum options, false by default */
		removeByDeselect?: boolean;
		/** Add to alternatives by selecting other options, instead of changing the selected one. false by default */
		addToAlternativesBySelect?: boolean;
		/** Add content to enum options. Must be non-interactive. */
		enumOptionsExtraContent?: MetadataComboboxProps['enumOptionsExtraContent'];
	}

	let {
		value,
		alternatives = [],
		unit: valueUnit = $bindable(),
		confidences = {},
		validationErrors,
		id,
		disabled,
		definition,
		options: precomputedOptions = undefined,
		optionIsDisabled = () => false,
		isCompactEnum = false,
		removeByDeselect = false,
		addToAlternativesBySelect = false,
		onblur,
		enumOptionsExtraContent,
	}: Props = $props();

	let savingFile = $state(false);

	/**
	 * Used to allow temporarily changing the value shown on the input
	 * without triggering a database save
	 * Used (for now) only for syncing the value of the range input with the text input, without saving on every change of the range input
	 */
	let temporaryValue: undefined | RuntimeValue = $derived(value);

	const debouncedOnblur = useDebounce(async () => {
		await onblur(temporaryValue, selectedUnit);
	}, 500);

	const selectedUnit = $derived.by(() => {
		if (!('unit' in definition)) return;
		if (!definition.unit) return;

		return valueUnit ?? definition.unit;
	});

	/**
	 * Numeric inputs display their value through the protocol's `display.format` JSONata
	 * expression, which evaluates asynchronously. We compute the formatted string in an
	 * effect rather than with `await` in the template, so this component doesn't require
	 * Svelte's `experimental.async` compiler option.
	 */
	let formattedNumericValue = $state('');

	$effect(() => {
		if (definition.type !== 'integer' && definition.type !== 'float') return;

		const raw = temporaryValue;
		const format = definition.display?.format;

		if (raw === undefined) {
			formattedNumericValue = '';
			return;
		}

		if (!format) {
			formattedNumericValue = raw.toString();
			return;
		}

		let cancelled = false;
		format
			.evaluate({ value: raw as number })
			.then(
				(formatted) => {
					if (!cancelled) formattedNumericValue = formatted;
				},
				() => {
					// the expression already logged the error, fall back to the raw value
					if (!cancelled) formattedNumericValue = raw.toString();
				}
			);

		return () => {
			cancelled = true;
		};
	});

	let options = $derived(precomputedOptions ?? []);
	const loadingOptions = $derived(
		definition.type === 'enum' && !precomputedOptions && options.length === 0
	);
	const optionsLoader = cancellable(
		async (signal, metadataId: NamespacedMetadataID, skip: boolean) => {
			if (skip) return;
			if (!uiState.currentProtocolId) return;
			const { _optionsCount } = await idb.get('Metadata', metadataId);
			if (_optionsCount > 100) return;
			console.debug('Fetching options for metadata', metadataId);
			signal.throwIfAborted();
			options = await metadataOptionsOf(databaseHandle(), metadataId);
			console.debug('Fetched options for metadata', metadataId, options);
		}
	);

	$effect(() => {
		const loader = optionsLoader(
			definition.id,
			Boolean(precomputedOptions) || definition.type !== 'enum'
		);

		loader.do();
		return loader.cancel;
	});

	let comboboxFocuser = $state<ComponentProps<typeof MetadataCombobox>['focuser']>();

	function deserializeValueIfNeeded(value: undefined | RuntimeValue | string) {
		return safeJSONParse(value?.toString())?.toString() ?? value;
	}
</script>

<div
	class="metadata-input"
	data-type={definition.type}
	data-metadata-id={definition.id}
	class:compact-enum={isCompactEnum}
	class:has-validation-errors={Boolean(validationErrors)}
>
	<MetadataTypeswitch {definition} {value}>
		{#snippet enum_(value, { _optionsCount })}
			{#if isCompactEnum}
				<EnumButtons
					multiple={addToAlternativesBySelect}
					deselectable={removeByDeselect}
					value={value?.toString()}
					values={value ? [value.toString(), ...alternatives.map(String)] : []}
					onchange={async (value, values) => {
						if (values && addToAlternativesBySelect) {
							const [value, ...alternatives] = values;
							await onblur(value, undefined, alternatives);
						} else {
							await onblur(value);
						}
					}}
					// cards={options.every((opt) => opt.icon || opt.color)}
					cards
					options={loadingOptions
						? Array.from({ length: _optionsCount }).map((_, i) => ({
								key: `option-${i}`,
								label: Loading as MaybeLoading<string>,
								description: '',
								images: [] as string[],
								color: undefined as string | undefined,
								icon: undefined as string | undefined,
								disabled: false as boolean | string,
							}))
						: options.toSorted(compareBy(({ index }) => index)).map((opt) => ({
								disabled: optionIsDisabled(opt),
								description: '',
								images: [] as string[],
								color: undefined,
								icon: undefined,
								...pick(
									opt,
									'key',
									'label',
									'icon',
									'color',
									'description',
									'images'
								),
							}))}
				>
					{#snippet children(option)}
						{@const { label, icon, color, description, images, disabled, selected } =
							option}
						<div class="with-image" class:disabled>
							{#if images && images.length > 0}
								<Lightbox>
									{#snippet trigger()}
										<img
											loading="lazy"
											src={corsfixIfLocalhost(images[0])}
											alt=""
										/>
									{/snippet}
									{#snippet content()}
										<img
											class="fullscreen"
											src={corsfixIfLocalhost(images[0])}
											alt=""
										/>
									{/snippet}
								</Lightbox>
							{/if}
							<div class="label">
								<div class="first-line">
									{#if icon || color}
										<div
											class="icon"
											style:background-color={color}
											style:color={color ? readableOn(color) : undefined}
										>
											{#if icon}
												<Icon {icon} />
											{/if}
										</div>
									{/if}
									<LoadingText value={label} />
								</div>
								{#if description}
									<p class="subtext">{description}</p>
								{/if}
							</div>

							{#if enumOptionsExtraContent}
								<div class="extra-content">
									{@render enumOptionsExtraContent({
										option,
										disabled,
										selected,
										confidence: confidences[serializeMetadataValue(option.key)],
									})}
								</div>
							{/if}
						</div>
					{/snippet}
				</EnumButtons>
			{:else}
				<!-- If we have less than like, 10 options, don't show selected +suggestions first, as in that case we can easily see all options at once anyways and it allows sorting by the metadata definition's order, which will be prettier (e.g. conservation status' color gradient) -->
				<MetadataCombobox
					{id}
					{options}
					{optionIsDisabled}
					{confidences}
					{alternatives}
					multiple={addToAlternativesBySelect}
					bind:focuser={comboboxFocuser}
					metadata={definition}
					type="single"
					disabled={disabled ?? false}
					value={deserializeValueIfNeeded(value)}
					sorter={(options ?? []).length <= 10
						? compareBy((opt) => opt.index)
						: undefined}
					onValueChange={async (picked, selection) => {
						if (addToAlternativesBySelect) {
							const [value, ...alternatives] = selection;
							await onblur(value, undefined, alternatives);
						} else {
							await onblur(picked);
						}

						if (!addToAlternativesBySelect) comboboxFocuser?.('blur');
					}}
				/>
			{/if}
		{/snippet}
		{#snippet boolean(value)}
			<div class="boolean-switch">
				<Switch
					value={value ?? false}
					onchange={async (value) => {
						await onblur(value);
					}}
				/>
				{#if value}
					Oui
				{:else if value === false}
					Non
				{/if}
			</div>
		{/snippet}
		{#snippet string(value)}
			<input
				type="text"
				{value}
				{id}
				{disabled}
				onblur={async (e) => {
					await onblur(e.currentTarget.value);
				}}
			/>
		{/snippet}
		{#snippet numeric(val, { range: intervalInBaseUnit, unit: baseUnit, display })}
			{@const interval = intervalInBaseUnit
				? mapValues(pick(intervalInBaseUnit, 'min', 'max'), (v) =>
						valueUnit && baseUnit && v !== undefined
							? Number(convert(v, baseUnit).to(valueUnit))
							: v
					)
				: undefined}
			<div class="value-and-unit">
				<div class="underscored">
					{#if display?.prefix}
						<div class="prefix">{display.prefix.replaceAll(' ', '\u00A0')}</div>
					{/if}
					<input
						{id}
						{disabled}
						type="text"
						inputmode={display?.parse ? undefined : 'numeric'}
						{...interval}
						onblur={async ({ currentTarget }) => {
							if (!(currentTarget instanceof HTMLInputElement)) return;
							const newValue = currentTarget.value;
							if (!newValue) {
								await onblur(undefined);
								return;
							}

							let parsedValue: number | undefined = display?.parse
								? await display.parse.evaluate({ value: newValue })
								: definition.type === 'integer'
									? Number.parseInt(newValue, 10)
									: Number.parseFloat(newValue);

							if (Number.isNaN(parsedValue)) {
								parsedValue = undefined;
							}

							await onblur(parsedValue, selectedUnit);
						}}
						value={formattedNumericValue}
					/>
					{#if display?.suffix}
						<div class="suffix">{display.suffix.replaceAll(' ', '\u00A0')}</div>
					{/if}
				</div>

				{#if baseUnit}
					<DropdownMenu
						scrollable
						items={[
							{
								label: 'Unité',
								items: availableUnitsFor(baseUnit).map((u) => {
									const { symbol, name } = displayUnit(u);

									return {
										data: { symbol, name },
										key: symbol || name,
										type: 'selectable',
										label: name || symbol,
										selected: u === selectedUnit,
										async onclick() {
											if (val === undefined) return;
											const converted = convert(
												val,
												valueUnit ?? baseUnit
											).to(u);
											await onblur(converted, u);
											valueUnit = u;
										},
									};
								}),
							},
						]}
					>
						{#snippet trigger(props)}
							{#if selectedUnit}
								{@const { symbol, name } = displayUnit(selectedUnit)}
								<ButtonIcon help="Utiliser une autre unité" {...props}>
									{symbol || name}
								</ButtonIcon>
							{/if}
						{/snippet}

						{#snippet item({ name, symbol }, { selected })}
							<div class="unit">
								<span class="symbol">{symbol}</span>
								<span class="name">{name}</span>
								<div class="icon">
									{#if selected}
										<IconCheck />
									{/if}
								</div>
							</div>
						{/snippet}
					</DropdownMenu>
				{/if}
			</div>

			<div class="controls">
				{#if interval?.min !== undefined && interval?.max !== undefined}
					<div class="range-input">
						<InputRange
							min={interval.min}
							max={interval.max}
							granularity={definition.type === 'integer' ? 1 : 1e-6}
							ticks={selectedUnit && unitKind(selectedUnit) === MeasureKind.Angle
								? // Every 45deg from -360 to 360
									Array.from({ length: (360 * 2) / 45 }).map(
										(_, i) => i * 45 - 360
									)
								: 1}
							value={val}
							onvalue={(v) => {
								temporaryValue = v;
							}}
							onblur={async () => {
								await onblur(temporaryValue, valueUnit);
							}}
						/>
					</div>
				{/if}

				<div class="increment-decrement-buttons">
					<button
						class="decrement"
						aria-label="Décrémenter"
						onclick={async () => {
							if (value !== undefined && typeof value !== 'number') return;
							if (temporaryValue !== undefined && typeof temporaryValue !== 'number')
								return;
							temporaryValue = round((temporaryValue ?? value ?? 0) - 1, 5);
							await debouncedOnblur();
						}}
					>
						<IconDecrement />
					</button>
					<button
						class="increment"
						aria-label="Incrémenter"
						onclick={async () => {
							if (value !== undefined && typeof value !== 'number') return;
							if (temporaryValue !== undefined && typeof temporaryValue !== 'number')
								return;
							temporaryValue = round((temporaryValue ?? value ?? 0) + 1, 5);
							await debouncedOnblur();
						}}
					>
						<IconIncrement />
					</button>
				</div>
			</div>
		{/snippet}
		{#snippet date(value)}
			<!-- TODO use bits-ui datepicker -->
			<input
				class="underscored"
				type="date"
				{id}
				{disabled}
				value={value === undefined ? undefined : dates.format(value, 'yyyy-MM-dd')}
				onblur={async ({ currentTarget }) => {
					const newValue = currentTarget.value;

					if (newValue === undefined) {
						await onblur(undefined);
						return undefined;
					}

					const parsed = dates.parse(newValue, 'yyyy-MM-dd', value ?? new Date());
					await onblur(parsed);
					return newValue;
				}}
			/>

			<input
				class="underscored"
				type="time"
				id="{id}-time"
				{disabled}
				value={value === undefined ? undefined : dates.format(value, 'HH:mm')}
				onblur={async ({ currentTarget }) => {
					const newValue = currentTarget.value;

					if (newValue === undefined) {
						await onblur(undefined);
						return undefined;
					}

					const parsed = dates.parse(newValue, 'HH:mm', value ?? new Date());
					await onblur(parsed);
					return newValue;
				}}
			/>
		{/snippet}
		{#snippet location(value)}
			<div class="location-input">
				<WorldLocationCombobox
					points={value ? [value as RuntimeValue<'location'>] : []}
					onblur={async (value) =>
						await onblur(value.length === 0 ? undefined : value[0])}
				/>

				<ButtonIcon
					loading
					help="Utiliser la position actuelle"
					onclick={async () => {
						const location = await getCurrentLocation();
						if (location) await onblur(location);
					}}
				>
					<IconGPS />
				</ButtonIcon>
			</div>
		{/snippet}
		{#snippet surface(value)}
			<div class="location-input">
				<WorldLocationCombobox
					multiple
					points={(value as RuntimeValue<'surface'>) ?? []}
					onblur={async (value) => await onblur(value)}
				/>

				<ButtonIcon
					loading
					help="Utiliser la position actuelle"
					onclick={async () => {
						const location = await getCurrentLocation();
						if (!location) return;

						const existing = (value as RuntimeValue<'surface'>) ?? [];

						await onblur(addPointToGeoPolygon(existing, location));
					}}
				>
					<IconGPS />
				</ButtonIcon>
			</div>
		{/snippet}
		{#snippet file(currentFileId)}
			{@const { accept, size } = definition as typeof MetadataFile.infer}
			<div class="file-input">
				{#await resolveObjectWithBytes(databaseHandle(), 'MetadataValueFile', currentFileId ?? '')}
					<div class="current">
						<code class="size">
							<LoadingText value={Loading} mask={formatBytesSize(100e3)} />
						</code>
						<div class="name">
							<LoadingText value={Loading} />
						</div>
						<div class="actions"></div>
					</div>
					<div class="preview">
						<FilePreview file={undefined} />
					</div>
				{:then fileObject}
					<div class="current">
						{#if fileObject}
							<code
								class="size"
								use:tooltip={size.maximum
									? `La taille maximale est de ${formatBytesSize(size.maximum)}`
									: undefined}
								style:color={size.maximum !== undefined
									? fileObject.size > size.maximum
										? 'var(--fg-error)'
										: gradientedColor(
												fileObject.size / size.maximum,
												'fg-success',
												'fg-warning'
											)
									: undefined}
							>
								{formatBytesSize(fileObject.size)}
							</code>
							<span class="name">
								<OverflowableText text={fileObject.filename} />
							</span>
						{:else}
							<code
								class="size"
								class:infinite={size.maximum === undefined}
								use:tooltip={size.maximum
									? `La taille maximale est de ${formatBytesSize(size.maximum)}`
									: 'Aucune limite de taille'}
							>
								{#if size.maximum}
									&lt;{formatBytesSize(size.maximum, 'narrow')}
								{:else}
									<span>∞</span>
								{/if}
							</code>
							<div class="name empty">Aucun fichier</div>
						{/if}

						<div class="actions">
							<ButtonInk
								onclick={async () => {
									const [file] = await promptForFiles({ accept });

									const savingStart = performance.now();
									savingFile = true;

									if (fileObject) {
										await deleteObjectWithBytes(
											databaseHandle(),
											'MetadataValueFile',
											fileObject.id
										);
									}

									if (!file) {
										savingFile = false;
										await onblur(undefined);
										return;
									}

									if (!uiState.currentSessionId) {
										toasts.error(
											null,
											"Aucune session active. Impossible d'enregistrer le fichier."
										);
										savingFile = false;
										return;
									}

									const id = await idb.set('MetadataValueFile', {
										id: generateId('MetadataValueFile'),
										lastModifiedAt: new Date(
											file.lastModified || Date.now()
										).toISOString(),
										contentType: file.type,
										...(await createBytes('MetadataValueFile', {
											filename: file.name,
											sessionId: uiState.currentSessionId,
											bytes: await file.arrayBuffer(),
											type: file.type,
										})),
									});

									const timeElapsed = performance.now() - savingStart;

									sendNotification(`${file.name} enregistré`, {
										awayOnly: timeElapsed < ms('5s'),
										body: 'Le fichier a été enregistré avec succès',
									});

									savingFile = false;
									await onblur(id);
								}}
							>
								{#if savingFile}
									Chargement…
								{:else if fileObject}
									Modifier
								{:else}
									Ajouter
								{/if}
							</ButtonInk>
						</div>
					</div>
					{#if fileObject}
						{@const file = new File([fileObject.bytes], fileObject.filename, {
							type: fileObject.contentType,
							lastModified: new Date(fileObject.lastModifiedAt).getTime(),
						})}
						<div class="preview" in:fade>
							<FilePreview {file} />
						</div>
					{/if}
				{:catch error}
					<div class="preview errored" in:fade>
						{errorMessage(error, 'Fichier introuvable')}
					</div>
				{/await}
			</div>
		{/snippet}
		{#snippet boundingbox()}
			<div class="unrepresentable" use:tooltip={JSON.stringify(value, null, 2)}>
				<IconError />
				<p>Irreprésentable</p>
			</div>
		{/snippet}
		{#snippet error()}
			<div
				class="unrepresentable"
				use:tooltip={`${JSON.stringify(value, null, 2)} n'est pas une valeur valide de type ${type}`}
			>
				<IconError />
				<p>Mismatch</p>
			</div>
		{/snippet}
	</MetadataTypeswitch>
</div>

<style>
	input {
		font-size: 1.1em;
		font-weight: bold;
		border: none;
	}

	.metadata-input.compact-enum {
		width: 100%;
	}

	.metadata-input.compact-enum .with-image {
		display: flex;
		gap: 1em;
		align-items: center;

		.label {
			gap: 0.75em;
			margin-left: 0.25em;
			max-width: 67ch;
		}

		.label:not(:has(.subtext)) {
			display: inline-flex;
			align-items: center;
		}

		.first-line {
			display: flex;
			align-items: center;
			gap: 0.5em;
			flex-wrap: nowrap;
		}

		.icon {
			border-radius: 50%;
			font-size: 1.2em;
			display: flex;
			align-items: center;
			height: 0.9em;
			width: 0.9em;
		}

		.subtext {
			margin: 0;
			margin-top: 0.25em;
			font-size: 0.9em;
			color: var(--gay);
		}

		img:not(.fullscreen) {
			width: 4em;
			height: 4em;
			flex-shrink: 0;
			object-fit: contain;
			overflow: hidden;
			border-radius: var(--corner-radius);
		}

		.extra-content {
			margin-left: auto;
		}
	}

	img.fullscreen {
		width: auto;
		height: 85vh;
		overflow: hidden;
		object-fit: contain;
		border-radius: var(--corner-radius);
		background-color: var(--bg);
	}

	.metadata-input:not(
		:is([data-type='boolean'], [data-type='file'], [data-type='boundingbox'], .compact-enum)
	) {
		display: flex;
		align-items: center;

		.underscored {
			max-width: 30vw;
		}

		&:not(:has(.underscored)):not(:has(.no-underscore)) {
			border-bottom: 2px dashed var(--fg-neutral);

			&:focus-within {
				border-bottom-style: solid;
			}

			&.has-validation-errors {
				border-color: var(--fg-error);
			}
		}
	}

	.metadata-input:is([data-type='integer'], [data-type='float']) {
		.value-and-unit,
		.controls {
			display: flex;
			align-items: center;
		}
	}

	.metadata-input:has(.range-input) {
		.range-input {
			width: 12ch;
			margin-left: 1em;
			display: flex;
			align-items: center;
		}

		.underscored input {
			width: 8ch;

			@media (max-width: 600px) {
				width: 5ch;
			}
		}

		/* .increment, .decrement {
			display: none;
		} */
	}

	.unit {
		display: grid;
		grid-template-columns: 5ch 1fr 2em;

		.icon {
			display: flex;
			align-items: center;
			justify-content: end;
		}
	}

	.increment-decrement-buttons {
		display: flex;
		gap: 0.25em;
		margin-left: 0.5em;
		align-items: center;
	}

	.metadata-input:has(.underscored) {
		.underscored {
			display: flex;
			align-items: center;
			border-bottom: 2px dashed var(--fg-neutral);
		}

		&:focus-within .underscored {
			border-bottom-style: solid;
		}

		&.has-validation-errors .underscored {
			border-color: var(--fg-error);
		}

		&.has-validation-errors .range-input {
			--track-fill: var(--fg-error);
		}
	}

	.unrepresentable {
		display: flex;
		align-items: center;
		gap: 0.5em;
		color: var(--fg-error);
	}

	.boolean-switch {
		display: flex;
		align-items: center;
		gap: 0.5em;
	}

	.metadata-input[data-type='file'] {
		flex-grow: 1;
		width: 100%;
	}

	.location-input {
		display: flex;
		align-items: center;
		gap: 0.5em;
	}

	.metadata-input:is([data-type='integer'], [data-type='float']) .underscored {
		text-align: right;
		max-width: 10ch;
	}

	.file-input {
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: 0.5em;

		.current {
			display: flex;
			gap: 1em;
			align-items: center;
		}

		.size {
			font-size: 0.8em;
			/* "000" + " " + "kB" */
			width: calc(3ch + 1ch + 2ch);
		}

		.size.infinite {
			text-align: center;

			span {
				font-weight: 100;
				font-size: 2em;
			}
		}

		.name.empty {
			color: var(--gay);
		}

		.name {
			display: flex;
			align-items: center;
			line-height: 1.2;
			vertical-align: middle;
		}

		.actions {
			margin-left: auto;
		}

		.preview {
			height: 25vh;

			&.errored {
				color: var(--fg-error);
				background: var(--bg-error);
				border-radius: var(--corner-radius);
				display: flex;
				justify-content: center;
				align-items: center;
				text-align: center;
				padding: 1em;
			}
		}
	}
</style>
