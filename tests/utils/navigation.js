import { expect } from '@playwright/test';

import { makeRegexpUnion } from './core.js';

/**
 * @import { Page } from '@playwright/test';
 */

/**
 * @param {Page} page
 */
export async function goToProtocolManagement(page) {
	await goHome(page);
	await goToTab(page, 'protocols');
}

/**
 *
 * @param {Page} page
 */
export async function goHome(page) {
	await page.getByTestId('goto-home').click();
	await waitForRoute(page, '/(app)/sessions');
}

/**
 * @param {Page} page
 */
export async function goToSessionPage(page) {
	await page.getByTestId('goto-current-session').click();
	await waitForRoute(page, '/(app)/sessions/[id]');
}

/**
 *
 * @param {import('#lib/i18n.js').Language} lang
 */
const appNavTabs = (lang = 'fr') =>
	/** @type {const}, @satisfies {Record<string, { name: string; route: import('$app/types').ResolvedPathname }>} */ ({
		import: {
			name: lang === 'fr' ? 'Importer' : 'Import',
			route: '/import/',
		},

		crop: {
			name: lang === 'fr' ? 'Recadrer' : 'Crop',
			route: '/crop/',
		},

		classify: {
			name: lang === 'fr' ? 'Classifier' : 'Classify',
			route: '/classify/',
		},

		results: {
			name: lang === 'fr' ? 'Résultats' : 'Results',
			route: '/results/',
		},

		sessions: {
			name: lang === 'fr' ? 'Sessions' : 'Sessions',
			route: '/sessions/',
		},

		protocols: {
			name: lang === 'fr' ? 'Protocoles' : 'Protocols',
			route: '/protocols/',
		},

		accounts: {
			name: lang === 'fr' ? 'Comptes' : 'Accounts',
			route: '/accounts/',
		},
	});

/**
 * @typedef {keyof ReturnType<typeof appNavTabs>} NavigationTab
 */

/**
 *
 * @param {Page} page
 * @param {NavigationTab} tabName
 * @param {object} [options]
 * @param {boolean} [options.waitForModel=true] wait for the model to be loaded (only for crop and classify)
 * @param {boolean} [options.force=false] bypass disabled tab by navigating directly to the tab route
 * @param {import('#lib/i18n.js').Language} [options.language=fr]
 */
export async function goToTab(
	page,
	tabName,
	{ waitForModel = true, force = false, language = 'fr' } = {}
) {
	const tab = appNavTabs(language)[tabName];
	if (force) {
		await page.goto(basePath(tab.route));
	} else {
		await getTab(page, tabName).click();
	}
	await waitForRoute(page, tab.route);

	if (waitForModel && (tabName === 'crop' || tabName === 'classify')) {
		await expect(page.getByTestId('app-main')).not.toHaveText(
			makeRegexpUnion(
				tabName === 'crop'
					? 'Chargement du modèle de recadrage…'
					: 'Chargement du modèle de classification'
			),
			{
				timeout: 20_000,
			}
		);
	}
}

/**
 *
 * @param {Page} page
 * @param {NavigationTab} tabName
 * @param {'fr'|'en'} [language=fr]
 */
export function getTab(page, tabName, language = 'fr') {
	const tab = appNavTabs(language)[tabName];

	if (!tab) throw new Error(`Unknown tab: ${tabName}`);

	return page.getByTestId('app-nav').getByRole('link', {
		name: tab.name,
	});
}

/**
 * @param {Page} page
 * @param {import('$app/types').ResolvedPathname | import('$app/types').RouteId} route
 */
export async function waitForRoute(page, route) {
	/** @type {string | RegExp} */
	let path = basePath(route);

	// (app), etc
	const groupFragment = /\(.+\)/;
	// [id], [[from]], etc
	const paramFragment = /(\[.+\]|\[\[.+\]\])/;

	if (groupFragment.test(path)) {
		path = path
			.split('/')
			.filter((part) => !groupFragment.test(part))
			.join('/');
	}

	// Normalize path (remove leading/trailing slashes)
	path = path.split('/').filter(Boolean).join('/');

	if (paramFragment.test(path)) {
		// TODO: use URLPattern when it's on NodeJS
		path = new RegExp(
			'^/' +
				path
					.split('/')
					.map((part) => {
						if (paramFragment.test(part)) {
							return '[^/]+';
						}

						if (!/^[\w-]+$/.test(part)) {
							throw new Error(
								`The part "${part}" contains special characters and cannot be used in a RegExp`
							);
						}

						return part;
					})
					.join('/') +
				'/?$'
		);
	}

	if (typeof path === 'string') {
		path = '/' + path;
	}

	// `page.waitForURL` hangs on SPA same-document (pushState) navigations:
	// the navigation event fires and the URL predicate matches, but Playwright
	// then waits for a document lifecycle event that is never re-emitted for
	// same-document navigations, so the promise never resolves (this happens
	// with both `waitUntil: 'load'` and `waitUntil: 'commit'`). Poll the URL
	// directly instead, which is robust for both full and same-document
	// navigations.
	await expect
		.poll(
			() => {
				const pathname = new URL(page.url()).pathname;
				return path instanceof RegExp
					? path.test(pathname)
					: [path, path + '/'].includes(pathname);
			},
			{
				message: `waiting for route ${route}`,
				timeout: 30_000,
			}
		)
		.toBe(true);
}

/**
 * @param {`/${string}`} [route] append
 * @returns
 */
export function basePath(route) {
	return (
		new URL(process.env.APP_URL || 'http://localhost:5173').pathname.replace(/\/$/, '') +
		(route || '')
	);
}
