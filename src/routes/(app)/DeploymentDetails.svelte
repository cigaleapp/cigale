<script>
	import ButtonSecondary from '#lib/ButtonSecondary.svelte';
	import Datetime from '#lib/Datetime.svelte';
	import { nukeDatabase, previewingPrNumber } from '#lib/idb.svelte.js';
	import Markdown from '#lib/Markdown.svelte';
	import Modal from '#lib/Modal.svelte';

	const buildCommit = import.meta.env.buildCommit;

	/**
	 * @typedef {object} Props
	 * @property {undefined | (() => void)} [open]
	 */

	/** @type {Props} */
	let { open = $bindable() } = $props();

	/**
	 *
	 * @param {"playwright" | "vitest" | "coverage" | "node-modules"} umbrellaDir
	 */
	function pageURL(umbrellaDir) {
		return `https://cigale-dev-biodimedia-data-terra.ai.meso.umontpellier.fr/pr-${previewingPrNumber}-reports/${umbrellaDir}`;
	}

	/**
	 * @param {"playwright" | "vitest" | "coverage" | "node-modules"} umbrellaDir
	 */
	async function hasPage(umbrellaDir) {
		return fetch(pageURL(umbrellaDir), { method: 'HEAD' })
			.then((res) => res.ok)
			.catch(() => false);
	}

	/**
	 * Fetches JSON from the GitHub API, throwing on error responses (e.g. rate limiting).
	 * Without this, error payloads (which lack the expected fields) would crash rendering.
	 * @param {string} url
	 */
	async function fetchGithubJSON(url) {
		const res = await fetch(url);
		if (!res.ok) throw new Error(`GitHub API responded with ${res.status}`);
		return res.json();
	}

	const prLink = $derived(`https://github.com/cigaleapp/cigale/pull/${previewingPrNumber}`);
</script>

{#snippet githubUser(
	/** @type {{ url: string; html_url: string; login: string; avatar_url: string } | undefined} */ user
)}
	{#if user}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
		<a class="github-user" href={user.html_url} title={`@${user.login}`}>
			<img src={user.avatar_url} alt="Avatar de {user.login}" />
			{#await fetchGithubJSON(user.url)}
				{user.login}
			{:then { name }}
				{name || user.login}
			{:catch _}
				{user.login}
			{/await}
		</a>
	{/if}
{/snippet}

<Modal
	key="modal_preview_pr"
	bind:open
	title="Déploiement de preview pour la PR #{previewingPrNumber}"
>
	{#await fetchGithubJSON(`https://api.github.com/repos/cigaleapp/cigale/pulls/${previewingPrNumber}`)}
		<p>
			Déploiement de preview pour la <a href={prLink}>PR #{previewingPrNumber}</a>
		</p>
	{:then { title, user, body }}
		{@const issueNumber = /(Closes|Fixes) #(\d+)/i.exec(body)?.[2]}
		{#if buildCommit}
			{#await fetchGithubJSON(`https://api.github.com/repos/cigaleapp/cigale/commits/${buildCommit}`)}
				<span class="build-date">Chargement…</span>
			{:then { commit: { committer: { date } } }}
				<Datetime value={date} show="both" />
			{:catch _}
				<!-- no build date available (GitHub API errored) -->
			{/await}
		{/if}
		<p>Ceci est un déploiement de preview</p>
		<ul>
			<li>
				<!-- @wc-context: continuation of sentence "deployment PR for..." -->
				pour la PR <a href={prLink}>#{previewingPrNumber} {title}</a> de
				{@render githubUser(user)}
			</li>
			{#if issueNumber}
				<li>
					{#await fetchGithubJSON(`https://api.github.com/repos/cigaleapp/cigale/issues/${issueNumber}`) then { title, number, user, html_url }}
						<!-- @wc-context: continuation of sentence "deployment PR for..." -->
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
						pour l'issue <a href={html_url}>#{number} {title}</a> de
						{@render githubUser(user)}
					{:catch _}
						<!-- issue unavailable (GitHub API errored) -->
					{/await}
				</li>
			{/if}
			<br />
		</ul>
		<Markdown source={body} />
	{:catch _}
		#{previewingPrNumber}
	{/await}
	{#snippet footer({ close })}
		{@const open = (/** @type {string} */ url) => () => {
			window.open(url);
			close?.();
		}}
		<ButtonSecondary
			help="Supprime toutes les données pour ce déploiement de preview"
			onclick={() => {
				nukeDatabase();
				window.location.reload();
			}}
		>
			Nettoyer la base de données
		</ButtonSecondary>

		<ButtonSecondary
			onclick={open(`https://github.com/cigaleapp/cigale/pull/${previewingPrNumber}`)}
		>
			Voir sur Github
		</ButtonSecondary>

		{#await hasPage('playwright') then ok}
			{#if ok}
				<ButtonSecondary onclick={open(pageURL('playwright'))}>Tests E2E</ButtonSecondary>
			{/if}
		{/await}

		{#await hasPage('vitest') then ok}
			{#if ok}
				<ButtonSecondary onclick={open(pageURL('vitest'))}>Tests unitaires</ButtonSecondary>
			{/if}
		{/await}

		{#await hasPage('coverage') then ok}
			{#if ok}
				<ButtonSecondary onclick={open(pageURL('coverage'))}>Coverage</ButtonSecondary>
			{/if}
		{/await}
	{/snippet}
</Modal>

<style>
	p,
	li {
		line-height: 1.5;
	}
	.github-user {
		display: inline-flex;
		align-items: center;
		gap: 0.5em;
		vertical-align: middle;
	}

	.github-user img {
		width: 1.5em;
		height: 1.5em;
		border-radius: 100%;
	}
</style>
