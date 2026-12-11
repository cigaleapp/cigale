<script lang="ts">
	import { fade } from 'svelte/transition';

	import ButtonIcon from '#lib/ButtonIcon.svelte';
	import ButtonSecondary from '#lib/ButtonSecondary.svelte';
	import { promptForFiles } from '#lib/files.js';
	import { percent } from '#lib/i18n.js';
	import { databaseHandle, tables } from '#lib/idb.svelte.js';
	import LoadingScreen from '#lib/LoadingScreen.svelte';
	import { IsMobile } from '#lib/mobile.svelte.js';
	import { listAllProtocols } from '#lib/protocols/registry.js';
	import { uninstallProtocol } from '#lib/protocols/uninstall.ts';
	import { isDebugMode } from '#lib/settings.svelte.js';
	import { toasts } from '#lib/toasts.svelte.js';
	import { uiState } from '#lib/uistate.svelte.js';
	import IconImport from '~icons/ri/download-2-line';

	import TopbarBack from '../TopbarBack.svelte';
	import ModalCreateProtocol from './ModalCreateProtocol.svelte';
	import ModalDeleteProtocol from './ModalDeleteProtocol.svelte';
	import RowProtocol from './RowProtocol.svelte';

	const { data } = $props();

	const mobile = IsMobile();

	/**
	 * Protocol we're confirming deletion for
	 */
	let removingProtocol = $state('');

	let confirmDelete = $state<() => void>();

	let openProtocolCreation = $state<() => void>();

	let expandedProtocol = $state('');

	/** Auto-reload when protocol versions change */
	const protocolsReloadDbKey = $derived(
		tables.Protocol.state
			.flatMap((p) => [p.id, p.source, p.version])
			.map(String)
			.join(';')
	);

	async function importFromFiles(
		_event: MouseEvent,
		signals: {
			loadingStarted: () => void;
			loadingEnded: () => void;
			// eslint-disable-next-line no-unused-vars
			setText?: (text: string) => void;
		}
	) {
		const files = await promptForFiles({
			multiple: true,
			accept: '.json,.yaml,application/json',
		});

		signals.loadingStarted();

		const importedIds: string[] = [];

		for (const file of files) {
			const result = await data.swarpc.importProtocol({ source: file }, ({ done, total }) => {
				uiState.processing.task = 'install-protocol';
				uiState.processing.done = done;
				uiState.processing.total = total;
				signals.setText?.(percent(done / total));
			});

			importedIds.push(result.id);
		}

		if (importedIds.length === 1) {
			toasts.success(`Protocole ${importedIds[0]} importé`);
		} else {
			toasts.success(`${importedIds.length} protocoles importés`);
		}

		signals.loadingEnded();
	}
</script>

<ModalDeleteProtocol
	id={removingProtocol}
	bind:open={confirmDelete}
	ondelete={async () => {
		await tables.Protocol.refresh(null);
		await tables.Metadata.refresh(null);
	}}
/>

<ModalCreateProtocol bind:open={openProtocolCreation} />

<TopbarBack>
	Protocoles

	{#snippet actions()}
		<ButtonIcon loading help="Importer" onclick={importFromFiles}>
			<IconImport />
		</ButtonIcon>
	{/snippet}
</TopbarBack>

<main class="page" in:fade={{ duration: 100 }}>
	{#if isDebugMode() || !mobile.current}
		<header>
			<h1>Protocoles</h1>
			<section class="actions">
				{#if isDebugMode()}
					<ButtonSecondary
						danger
						loading
						onclick={async () => {
							for (const { id } of tables.Protocol.state) {
								await uninstallProtocol(databaseHandle(), id);
							}

							await tables.Protocol.refresh(null);
							await tables.Metadata.refresh(null);
						}}
					>
						Tout désinstaller
					</ButtonSecondary>
				{/if}
				{#if !mobile.current}
					<ButtonSecondary loading onclick={importFromFiles}>
						{#snippet children({ loading })}
							{#if !loading}
								<IconImport />
							{/if}
							Importer
						{/snippet}
					</ButtonSecondary>
				{/if}
				<!-- <ButtonSecondary onclick={() => openProtocolCreation?.()}>
				<IconCreate />
				Créer
			</ButtonSecondary> -->
			</section>
		</header>
	{/if}

	<ul class="protocols" pw-testid="protocols-list">
		{#key protocolsReloadDbKey}
			{#await Array.fromAsync(listAllProtocols(databaseHandle()))}
				<LoadingScreen loading="Chargement des protocoles…" />
			{:then protocols}
				{const installed = $derived(protocols.filter((p) => p.installed))}

				{const notinstalled = $derived(protocols.filter((p) => !p.installed))}

				{const usable = $derived(
					installed.filter((p) => ('usable' in p.protocol ? p.protocol.usable : true))
				)}

				{const unusable = $derived(
					installed.filter((p) => !('usable' in p.protocol ? p.protocol.usable : true))
				)}

				<!-- FIXME: weird each_key_duplicate error after installing a protocol -->

				{#each usable as entry, i (entry.protocol.id + i)}
					{@render row(entry)}
				{/each}

				{#if unusable.length > 0}
					<section class="divider">
						<hr />
						<h2>Bases</h2>
					</section>
				{/if}

				{#each unusable as entry, i (entry.protocol.id + i)}
					{@render row(entry)}
				{/each}

				{#if notinstalled.length > 0}
					<section class="divider">
						<hr />
						<h2>Non installés</h2>
					</section>
				{/if}

				{#each notinstalled as entry, i (entry.protocol.id + i)}
					{@render row(entry)}
				{:else}
					<li class="empty">
						<LoadingScreen empty="Tout est installé!" />
					</li>
				{/each}

				{#snippet row({ protocol: p, installed, compatible })}
					<RowProtocol
						{...p}
						{installed}
						{compatible}
						bind:expanded={
							() => expandedProtocol === p.id,
							(expanded) => {
								if (!installed) return;
								if (expanded) expandedProtocol = p.id;
								else if (expandedProtocol === p.id) expandedProtocol = '';
							}
						}
						oninstall={async (source, onProgress) => {
							try {
								await data.swarpc.importProtocol.once(
									{
										source,
									},
									({ done, total }) => {
										onProgress?.(done / total);
										uiState.processing.task = 'install-protocol';
										uiState.processing.done = done;
										uiState.processing.total = total;
									}
								);

								await tables.Protocol.refresh(null);
								await tables.Metadata.refresh(null);
							} catch (e) {
								console.error(e);
								toasts.error(e, `Impossible d'installer ${source}`);
							} finally {
								// Keep the freshly installed row expanded so its actions (Supprimer, …) are visible
								expandedProtocol = p.id;
								await uiState.processing.finish();
							}
						}}
						ondelete={() => {
							removingProtocol = p.id;
							confirmDelete?.();
						}}
					/>
				{/snippet}
			{:catch error}
				<LoadingScreen failure={error} />
			{/await}
		{/key}
	</ul>
</main>

<style>
	h1 {
		padding-top: 1rem;
		color: var(--fg-primary);
	}

	.page {
		max-width: 600px;
		width: 100%;
		margin: 1rem auto;
	}

	.protocols {
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 1em;
		width: 100%;
		list-style-position: inside;
		padding-left: 0;
		padding: 0;
		--loading-screen-min-height: 60vh;

		@media (max-width: 600px) {
			--row-corner-radius: 0;
		}
	}

	header {
		margin: 2rem 0;
		display: flex;
		justify-content: space-between;
		align-items: center;
		width: 100%;
		flex-wrap: wrap;
		gap: 2rem;

		@media (max-width: 600px) {
			justify-content: center;
		}
	}

	header h1 {
		padding: 0;
	}

	section.actions {
		display: flex;
		align-items: center;
		gap: 1em;
	}

	.protocols .divider {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;

		position: relative;
		hr {
			width: 100%;
			position: absolute;
			top: 50%;
			translate: 0 -50%;
			z-index: -1;
		}

		h2 {
			background: var(--bg-neutral);
			padding: 0 1rem;
		}
	}

	.protocols .divider h2 {
		text-align: center;
		font-weight: normal;
		font-size: 1.1rem;
	}

	hr {
		border: none;
		border-top: 1px solid var(--gray);
	}

	li.empty {
		--loading-screen-min-height: 12rem;
		height: var(--loading-screen-min-height);
	}
</style>
