import path from 'node:path';

import { expect } from '@playwright/test';
import { nanoid } from 'nanoid';
import * as yauzl from 'yauzl-promise';

import { FixturePaths } from '../filepaths.js';
import {
	absoluteFixturePath,
	goToTab,
	modal,
	newSession,
	pickFiles,
	setSettings,
	waitForDownload,
	waitForLoadingEnd,
} from './index.js';

/**
 * @import { Page } from '@playwright/test';
 */

/**
 * @param {Page} page
 * @param {FixturePaths.Exports} filepath to the zip file, relative to tests/fixtures/exports
 * @param {object} [options]
 * @param {boolean} [options.waitForLoading] wait for loading to finish
 */
export async function importResults(page, filepath, { waitForLoading = true } = {}) {
	await setSettings({ page }, { debugMode: false });

	await newSession(page);
	await goToTab(page, 'import');

	// Import fixture zip
	await expect(page.getByText(/\(.zip\)/)).toBeVisible();

	// TODO: use drag & drop here so we test that :)
	await pickFiles(page.getByRole('button', { name: 'Choisir des fichiers' }), filepath);

	if (waitForLoading) await waitForLoadingEnd(page);
}

/**
 * Exports the results of the analysis.
 * @param {Page} page
 * @param {{ cropPadding?: `${number}${"%"|"px"}`, kind?: 'metadata' | 'cropped' | 'full', saveAs?: FixturePaths.Any, bypassValidation?: boolean }} options
 */
export async function exportResults(
	page,
	{
		cropPadding = '0px',
		kind = 'cropped',
		saveAs: _saveAs,
		/** Ignore the session metadata validation errors modal if one shows up */
		bypassValidation = true,
	} = {}
) {
	const saveAs = _saveAs ? absoluteFixturePath(_saveAs) : `tests/results/${nanoid()}.zip`;

	const area = page.getByTestId('export-results');

	if (cropPadding === '0px') {
		await area.getByRole('radio', { name: 'Aucune' }).check();
	} else if (cropPadding.endsWith('px')) {
		await area.getByRole('textbox', { name: 'en pixels' }).fill(cropPadding.replace(/px$/, ''));
	} else if (['5%', '10%'].includes(cropPadding)) {
		await area.getByRole('radio', { name: cropPadding }).check();
	} else {
		await area
			.getByRole('textbox', { name: "en pourcentage des dimensions de l'image" })
			.fill(cropPadding.replace(/%$/, ''));
	}

	await area
		.getByText(
			{
				metadata: 'Métadonnées seulement',
				cropped: 'Métadonnées et images recadrées',
				full: 'Tout',
			}[kind]
		)
		.click();

	const download = await waitForDownload(page, async () => {
		await area.getByRole('button', { name: 'Archive ZIP' }).click();

		if (!bypassValidation) return;
		// The app shows a "Métadonnées incorrectes" confirmation modal when the
		// session metadata has validation errors (e.g. required fields left empty).
		// Confirm the export to proceed; if no modal appears the download starts directly.
		// The modal's <dialog> stays in the DOM when closed (opacity: 0), so waiting
		// for the button to be "visible" resolves immediately — wait for the dialog
		// to actually be open instead.
		const validationErrors = modal(page, { title: 'Métadonnées incorrectes' });
		await validationErrors
			.waitFor({ timeout: 2000 })
			.then(() => page.getByRole('button', { name: 'Exporter quand même' }).click())
			.catch(() => {});
	});

	expect(download.suggestedFilename()).toBe('results.zip');
	await download.saveAs(saveAs);

	return yauzl.open(saveAs);
}
