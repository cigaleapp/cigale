import { ms } from 'convert';

import { assert } from '../assertions.js';
import {
	chooseInDropdown,
	confirmDeletionModal,
	goHome,
	goToSessionPage,
	goToTab,
	modal,
	setInferenceModels,
	waitForRoute,
} from './index.js';

/**
 * @import { Page } from '@playwright/test';
 */

/**
 *
 * @param {Page} page
 * @param {object} [options]
 * @param {string} [options.protocol] name of protocol to use
 * @param {Parameters<typeof setInferenceModels>[1]} [options.models]
 * @param {string} [options.name] name of the session
 * @param {import('./navigation.js').NavigationTab | ""} [options.goto] goto page after session was created. Empty string to stay here
 */
// TODO change goto default to ""
export async function newSession(page, { name, protocol, models, goto = 'import' } = {}) {
	await goHome(page);
	await goToTab(page, 'sessions');

	// XXX: Wait until page is ready
	await page.waitForTimeout(500);

	await page.getByTestId('new-session').click();

	const protocolPicker = modal(page, { key: 'modal_pick_protocol' });
	await protocolPicker.waitFor({ state: 'visible' });
	await protocolPicker
		.getByRole('menuitem', { name: protocol ?? 'Collemboles (exemple)' })
		.click();

	// XXX: doesnt work on webkit sometimes, the url doesnt change even though it navigates...
	// await waitForRoute(page, '/(app)/sessions/[id]');

	await assert(page.getByTestId('session-details-page')).toBeVisible();

	if (name) {
		const textbox = page.getByRole('textbox', {
			name: 'Nom de la session',
		});

		await textbox.fill(name);
		await textbox.blur();
		// The rename is asynchronous; wait until it is visible in IndexedDB
		// before returning to tests that query the session directly.
		await page.waitForFunction(async (sessionName) => {
			const sessions = await window.DB.getAll('Session');
			return sessions.some((session) => session.name === sessionName);
		}, name);
	}

	if (models) {
		await setInferenceModels(page, models);
	}

	if (goto !== '') {
		// XXX: Sometimes clicking the open button does nothing for some reason
		// Can't reproduce outside of the testing environment though
		while (page.url().includes('/sessions/')) {
			if (!page.url().includes('/sessions/')) {
				break;
			}

			const open = page.getByRole('button', {
				name: 'Ouvrir la session',
				exact: true,
			});

			if (await open.isVisible()) await open.click({ timeout: ms('3s') }).catch(() => {});

			await page.waitForTimeout(500);
		}

		await waitForRoute(page, '/(app)/(sidepanel)/import');

		if (goto !== 'import') await goToTab(page, goto);
	}
}

/**
 * @param {Page} page
 * @param {string} name
 */
export async function switchSession(page, name) {
	await goHome(page);
	await goToTab(page, 'sessions');

	// XXX: Wait until page is ready
	await page.waitForTimeout(500);

	await page
		.getByRole('heading', {
			name,
		})
		.click();

	await waitForRoute(page, '/import/');
}

/**
 * @param {Page} page
 * @param {string} name
 */
export async function deleteSession(page, name) {
	await goHome(page);
	await goToTab(page, 'sessions');

	// XXX: Wait until page is ready
	await page.waitForTimeout(500);

	const sessionCard = page.getByRole('article').filter({
		has: page.getByRole('heading', {
			name,
		}),
	});

	await sessionCard.click();

	await Promise.race([
		waitForRoute(page, '/(app)/(sidepanel)/import'),
		waitForRoute(page, '/(app)/sessions/[id]'),
	]);

	await goToSessionPage(page);

	await page
		.getByRole('button', {
			name: 'Supprimer',
			exact: true,
		})
		.click();

	await confirmDeletionModal(page, {
		type: name,
		modalKey: 'modal_delete_session',
	});

	await waitForRoute(page, '/(app)/sessions');
}

/**
 *
 * @param {Page} page
 */
export async function chooseFirstSession(page) {
	await goHome(page);
	await goToTab(page, 'sessions');
	await page.locator('main article:not([pw-testid=new-session-card])').first().click();
	await waitForRoute(page, '/import');
}

/**
 *
 * @param {Page} page
 * @param {string} name
 */
export async function changeSessionProtocol(page, name) {
	await page.getByTestId('goto-current-session').click();
	await waitForRoute(page, '/(app)/sessions/[id]');
	await chooseInDropdown(page, page.getByRole('button', { name: 'Choisir un protocole' }), name);
	await goToTab(page, 'import');
}
