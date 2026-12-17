<script lang="ts">
	import type { NamespacedMetadataID } from '#lib/schemas/common.js';
	import type { NeuralInference } from '#lib/schemas/neural';
	import type { Snippet } from 'svelte';

	import { dequal } from 'dequal';
	import { scale } from 'svelte/transition';

	import IconAdd from '~icons/ri/add-line';
	import IconSelect from '~icons/ri/arrow-down-s-line';
	import IconSubmenu from '~icons/ri/arrow-right-s-line';
	import IconCamera from '~icons/ri/camera-line';
	import IconCheck from '~icons/ri/check-line';
	import IconInferenceDisabled from '~icons/ri/forbid-2-line';
	import IconRecorder from '~icons/ri/record-mail-line';
	import IconSortAsc from '~icons/ri/sort-asc';
	import IconSortDesc from '~icons/ri/sort-desc';
	import IconInferenceEnabled from '~icons/ri/sparkling-line';
	import IconImport from '~icons/ri/upload-2-line';
	import IconWaveform from '~icons/ri/voiceprint-line';
	import IconModelCustom from '~icons/ri/wrench-line';
	import ButtonIcon from '#lib/ButtonIcon.svelte';
	import DropdownMenu from '#lib/DropdownMenu.svelte';
	import { promptForFiles } from '#lib/files.js';
	import { assertHardwareRequirements } from '#lib/hardware-requirements.js';
	import { tables } from '#lib/idb.svelte.js';
	import { ACCEPTED_IMPORT_TYPES } from '#lib/import/index.js';
	import { IsMobile } from '#lib/mobile.svelte.js';
	import { globalModals } from '#lib/modals.svelte.js';
	import { goto } from '#lib/paths.js';
	import { metadataDefinitionComparator } from '#lib/protocols.js';
	import { importMore } from '#lib/queue.svelte.js';
	import { removeNamespaceFromMetadataId } from '#lib/schemas/metadata.js';
	import {
		GROUP_FIELDS,
		GROUPING_TOLERANCES,
		GroupSettings,
		NeuralModelSelector,
		SORT_FIELDS,
		sortOrGroupFieldNeedsMetadata,
		SortSettings,
	} from '#lib/schemas/sessions.js';
	import { toasts } from '#lib/toasts.svelte.js';
	import { tooltip } from '#lib/tooltips.js';
	import { uiState } from '#lib/uistate.svelte.js';
	import { entries, nonnull, orEmpty, switchValue } from '#lib/utils.js';

	type ModelSelector = (typeof NeuralModelSelector)['infer'];

	interface Props {
		tab: 'crop' | 'classify' | 'import';
		label: string;
		models: NeuralInference[];
		currentModel: ModelSelector;
		trigger?: Snippet<[{ help: string; onclick: () => void } & Record<string, unknown>]>;
	}

	const { tab, models, currentModel, label, trigger: customTrigger }: Props = $props();

	function selectableModel(
		metadata: NamespacedMetadataID,
		selector: ModelSelector,
		label: string
	) {
		const model = uiState.neuralModelBySelector(selector, metadata);

		return {
			type: 'selectable' as const,
			data: {
				direction: null,
				customModel: selector.kind === 'custom',
				inputType: model?.input.type,
			},
			key: `${metadata}:${JSON.stringify(selector)}`,
			label,
			selected: dequal(currentModel, selector),
			async onclick() {
				try {
					if (model?.requirements) await assertHardwareRequirements(model.requirements);
					await uiState.selectNeuralModel(selector, metadata);
				} catch (error) {
					console.error(error);
					toasts.error(error, 'Impossible de choisir ce modèle');
				}
			},
		};
	}

	function selectableModels(
		metadata: NamespacedMetadataID,
		purpose: 'detection' | 'classification'
	) {
		const models =
			purpose === 'detection'
				? uiState.cropModels
				: uiState.allClassificationModels[metadata];

		return [
			selectableModel(metadata, { kind: 'disabled' }, 'Aucune inférence'),
			...models.map((model, i) =>
				selectableModel(
					metadata,
					{ kind: 'protocol', metadataId: metadata, i },
					model.name ?? `Modèle ${i + 1}`
				)
			),
			...tables.CustomNeuralNetwork.state
				.filter((nn) => nn.purpose === purpose)
				.map((model) =>
					selectableModel(metadata, { kind: 'custom', id: model.id }, model.name)
				),
			{
				type: 'clickable',
				label: 'Modèle personnalisé…',
				key: 'new',
				data: { direction: null, icon: IconAdd },
				icon: IconAdd,
				onclick() {
					globalModals.modal_create_custom_neural_network.open?.({
						purpose,
					});
				},
			},
		];
	}

	const protocol = $derived(uiState.currentProtocol);

	const compareMetadataDefs = $derived(
		metadataDefinitionComparator(protocol ?? { metadataOrder: undefined })
	);

	const metadataOfProtocol = $derived(
		protocol
			? protocol.metadata
					.map((id) => tables.Metadata.getFromState(id))
					.filter(nonnull)
					.sort(compareMetadataDefs)
			: []
	);

	const sortableMetadata = $derived(metadataOfProtocol.filter((m) => m.sortable));
	const groupableMetadata = $derived(metadataOfProtocol.filter((m) => m.groupable));

	const currentSettings = $derived(
		uiState.currentSession
			? {
					sort: uiState.currentSession.sort[tab] ?? uiState.currentSession.sort.global,
					group: uiState.currentSession.group[tab] ?? uiState.currentSession.group.global,
				}
			: undefined
	);

	async function setSettings<Task extends 'sort' | 'group'>(
		task: Task,
		settings: Partial<
			Task extends 'sort' ? typeof SortSettings.infer : typeof GroupSettings.infer
		>
	) {
		if (!uiState.currentSession) return;
		if (!currentSettings) return;

		const updated = {
			...currentSettings[task],
			...settings,
		};

		if (sortOrGroupFieldNeedsMetadata(task, updated.field) && !updated.metadata) {
			console.warn('Not updating in DB yet, user needs to select metadata too');
			return;
		}

		if (task === 'sort') {
			const value = $state.snapshot({
				...uiState.currentSession.sort,
				[tab]: { direction: 'asc', ...updated },
			});

			await tables.Session.update(uiState.currentSession.id, 'sort', value);
		} else {
			const value = $state.snapshot({
				...uiState.currentSession.group,
				[tab]: { ...updated },
			});

			await tables.Session.update(uiState.currentSession.id, 'group', value);
		}
	}

	type ItemExtras = {
		direction: 'asc' | 'desc' | null;
		neural?: boolean;
		icon?: string | import('svelte').Component;
	};

	const mobile = IsMobile();

	const bottomNavHasCapture = $derived(
		mobile.current && Boolean(uiState.currentProtocol?.capture)
	);
</script>

<div class="inference">
	<DropdownMenu
		title={label}
		testid="{tab}-settings"
		items={[
			...orEmpty(tab === 'import', {
				label: '',
				items: [
					...orEmpty(bottomNavHasCapture, {
						type: 'clickable' as const,
						label: 'Ajouter des photos',
						data: {
							direction: null,
							icon: IconImport,
						} as ItemExtras,
						async onclick() {
							importMore(
								await promptForFiles({
									accept: ACCEPTED_IMPORT_TYPES,
									multiple: true,
								})
							);
						},
					}),
					...orEmpty(!bottomNavHasCapture, {
						type: 'clickable' as const,
						label: switchValue(uiState.acceptedMediaType, {
							both: 'Capturer photos ou son',
							image: 'Prendre des photos',
							audio: 'Enregistrer du son',
						}),
						data: {
							direction: null,
							icon: switchValue(uiState.acceptedMediaType, {
								both: IconRecorder,
								image: IconCamera,
								audio: IconWaveform,
							}),
						} as ItemExtras,
						async onclick() {
							await goto('/(app)/capture');
						},
					}),
				],
			}),
			{
				testid: `${tab}-settings-sort`,
				label: 'Trier par…',
				items: entries(SORT_FIELDS).map(([key, { label }]) => {
					const direction = currentSettings?.sort.direction ?? null;
					const field = currentSettings?.sort.field;
					const metadata = currentSettings?.sort.metadata;
					const selected = field === key;
					const needsMetadata = sortOrGroupFieldNeedsMetadata('sort', key);

					if (needsMetadata) {
						return {
							type: 'submenu',
							data: { direction: null } as ItemExtras,
							label,
							selected,
							submenu: {
								label: 'Métadonnée',
								testid: `${tab}-settings-sort-by-${key}-metadata`,
								empty: 'Le protocole ne définit aucune métadonnée triable.',
								items: sortableMetadata.map((m) => ({
									type: 'selectable',
									data: { direction },
									key: m.id,
									label: m.label || removeNamespaceFromMetadataId(m.id),
									selected: selected && metadata === m.id,
									closeOnSelect: false,
									async onclick() {
										if (selected && metadata === m.id) {
											await setSettings('sort', {
												direction: direction === 'asc' ? 'desc' : 'asc',
											});
										} else {
											await setSettings('sort', {
												metadata: m.id,
												field: key,
											});
										}
									},
								})),
							},
						};
					}

					return {
						key,
						label,
						selected,
						data: { direction } as ItemExtras,
						type: 'selectable',
						closeOnSelect: false,
						async onclick() {
							if (selected) {
								// Toggle direction
								await setSettings('sort', {
									direction: direction === 'asc' ? 'desc' : 'asc',
								});
							} else {
								await setSettings('sort', { field: key });
							}
						},
					};
				}),
			},
			{
				label: 'Regrouper par…',
				items: entries(GROUP_FIELDS).map(([key, { label }]) => {
					const field = currentSettings?.group.field;
					const metadata = currentSettings?.group.metadata;
					const selected = field === key;
					const needsMetadata = sortOrGroupFieldNeedsMetadata('group', key);

					if (needsMetadata) {
						return {
							type: 'submenu',
							data: { direction: null },
							label,
							selected,
							submenu: {
								label: 'Métadonnée',
								testid: `${tab}-settings-group-by-${key}-metadata` as const,
								empty: 'Le protocole ne définit aucune métadonnée groupable.',
								items: groupableMetadata.map((m) => ({
									type: 'selectable',
									data: { direction: null },
									key: m.id,
									label: m.label || removeNamespaceFromMetadataId(m.id),
									selected: selected && metadata === m.id,
									closeOnSelect: false,
									async onclick() {
										if (selected && metadata === m.id) {
											await setSettings('group', {
												field: 'none',
											});
										} else {
											await setSettings('group', {
												metadata: m.id,
												field: key,
											});
										}
									},
								})),
							},
						};
					}

					return {
						type: 'selectable',
						data: { direction: null },
						key,
						label,
						selected,
						closeOnSelect: false,
						async onclick() {
							await setSettings('group', { field: key });
						},
					};
				}),
			},
			...orEmpty(GROUP_FIELDS[currentSettings?.group.field ?? 'none'].needsTolerance, {
				label: 'Précision des groupes',
				testid: `${tab}-settings-group-tolerances` as const,
				items: entries(GROUPING_TOLERANCES)
					.filter(([, { affectedTypes }]) => {
						if (!currentSettings?.group.metadata) return false;
						const groupingByMetadata = tables.Metadata.getFromState(
							currentSettings.group.metadata
						);
						if (!groupingByMetadata) return false;
						return affectedTypes.includes(groupingByMetadata.type);
					})
					.map(([field, { options, label, help }]) => ({
						type: 'submenu' as const,
						data: { direction: null },
						label,
						submenu: {
							label: help,
							items: entries(options).map(([key, { scientific, casual }]) => ({
								type: 'selectable' as const,
								label: casual,
								data: { direction: null, icon: scientific },
								closeOnSelect: false,
								key: scientific,
								selected: currentSettings?.group.tolerances[field] === key,
								async onclick() {
									if (!currentSettings) return;
									await setSettings('group', {
										tolerances: {
											...currentSettings.group.tolerances,
											[field]: key,
										},
									});
								},
							})),
						},
					})),
			}),
			...orEmpty(tab !== 'classify' && uiState.currentProtocol && models.length > 0, {
				label: "Modèle d'inférence",
				testid: `${tab}-settings-inference-model` as const,
				items: selectableModels(uiState.cropMetadataId, 'detection'),
			}),
			...orEmpty(
				tab === 'classify' &&
					uiState.currentProtocol &&
					uiState.allClassificationMetadata.length > 0,
				{
					label: "Modèle d'inférence",
					testid: `${tab}-settings-inference-model` as const,
					items: uiState.allClassificationMetadata.map((metadata) => {
						const metadataLabel =
							metadata.label || removeNamespaceFromMetadataId(metadata.id);
						const selectedModelIndex =
							uiState.selectedClassificationModels[metadata.id]?.kind ?? 'disabled';

						return {
							type: 'submenu' as const,
							data: { direction: null, neural: true },
							label: metadataLabel,
							selected: selectedModelIndex !== 'disabled',
							submenu: {
								label: `Inférence pour ${metadataLabel}`,
								testid: `${tab}-settings-inference-model-${metadata.id}`,
								empty: 'Le protocole ne définit aucun modèle pour cette métadonnée.',
								items: selectableModels(metadata.id, 'classification'),
							},
						};
					}),
				}
			),
		]}
	>
		{#snippet trigger(props)}
			{#if customTrigger}
				{@render customTrigger({ label, ...props })}
			{:else}
				<ButtonIcon help={label} {...props}>
					<IconSelect />
				</ButtonIcon>
			{/if}
		{/snippet}
		{#snippet item(
			{ direction, icon, neural, inputType, customModel = false },
			{ label, selected, type }
		)}
			{#snippet stateIcon(Icon: null | import('svelte').Component, extraClasses = '')}
				<div in:scale={{ start: 0.75, duration: 200 }} class="icon {extraClasses}">
					{#if Icon}<Icon />{/if}
				</div>
			{/snippet}

			{#if icon && typeof icon !== 'string'}
				{@render stateIcon(icon)}
			{:else if selected && direction === 'asc'}
				{@render stateIcon(IconSortAsc)}
			{:else if selected && direction === 'desc'}
				{@render stateIcon(IconSortDesc)}
			{:else if selected && neural}
				{@render stateIcon(IconInferenceEnabled, 'neural-on')}
			{:else if !selected && neural}
				{@render stateIcon(IconInferenceDisabled, 'neural-off')}
			{:else if selected}
				{@render stateIcon(IconCheck)}
			{:else}
				{@render stateIcon(null)}
			{/if}
			<div class="label">
				{#if icon && typeof icon === 'string'}
					<code>{icon}</code>
				{/if}
				{label}
			</div>
			<div
				class="icon"
				class:subdued={type !== 'submenu'}
				use:tooltip={[
					customModel ? 'Modèle personalisé' : '',
					inputType === 'audio' ? 'Modèle audio' : '',
				]
					.filter(Boolean)
					.join(', ')}
			>
				{#if type === 'submenu'}
					<IconSubmenu />
				{/if}
				{#if customModel}
					<IconModelCustom />
				{/if}
				{#if inputType === 'audio'}
					<IconWaveform />
				{/if}
			</div>
		{/snippet}
	</DropdownMenu>
</div>

<style>
	.inference {
		display: flex;
		align-items: center;
		font-size: 0.9em;
	}

	.icon {
		width: 1.5em;
		display: flex;
		justify-content: center;
		align-items: center;
		color: var(--fg-primary);

		&.neural-on {
			color: var(--fg-primary);
		}

		&.neural-off {
			color: var(--gay);
		}

		&.subdued {
			color: var(--gray);
		}
	}

	.label code {
		display: inline-flex;
		font-size: 0.8em;
		width: 5ch;
	}

	.label {
		flex-grow: 1;
	}
</style>
