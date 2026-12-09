import { mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';

import { expect } from '@playwright/test';
import { ms } from 'convert';
import * as yauzl from 'yauzl-promise';

import { FixturePaths } from '../filepaths.js';
import {
	absoluteFixtureFilepath,
	goToTab,
	modal,
	newSession,
	pickFiles,
	setSettings,
	waitAndSaveDownload,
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
		saveAs,
		/** Ignore the session metadata validation errors modal if one shows up */
		bypassValidation = true,
	} = {}
) {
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

	const button = area.getByRole('button', { name: 'Archive ZIP' });
	let savedAs = await waitAndSaveDownload(button, '.zip', async () => {
		if (!bypassValidation) return;
		// The app shows a "Métadonnées incorrectes" confirmation modal when the
		// session metadata has validation errors (e.g. required fields left empty).
		// Confirm the export to proceed; if no modal appears the download starts directly.
		// The modal's <dialog> stays in the DOM when closed (opacity: 0), so waiting
		// for the button to be "visible" resolves immediately — wait for the dialog
		// to actually be open instead.
		const validationErrors = modal(page, { title: 'Métadonnées incorrectes' });
		const bypassButton = validationErrors.getByRole('button', { name: 'Exporter quand même' });
		await page.waitForTimeout(ms('500ms'));
		if (await bypassButton.isVisible()) {
			await bypassButton.click();
		}
	});

	if (saveAs) {
		mkdirSync(path.dirname(absoluteFixtureFilepath(saveAs)), { recursive: true });
		renameSync(savedAs, absoluteFixtureFilepath(saveAs));
		savedAs = absoluteFixtureFilepath(saveAs);
	}

	return yauzl.open(savedAs);
}
