import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';

import { chooseInDropdown, entries, mockUrl } from './core.js';

type InferenceModelName = 'Aucune inférence' | (string & {}) | RegExp;

/**
 * Names of tasks to names of models to select. For classification, the keys of the object are the metadata labels. Pass a model name directly to use the same preference for all options.
 */
export async function setInferenceModels(
	page: Page,
	models: {
		crop?: InferenceModelName;
		classify?:
			| InferenceModelName
			| Partial<Record<'Morphogroupe' | 'Espèce' | (string & {}), InferenceModelName>>;
	}
) {
	for (const [tab, model] of entries(models)) {
		if (!model) continue;

		const trigger = page.getByRole('button', {
			name: { crop: 'Réglages de recadrage', classify: 'Réglages de classification' }[tab],
		});

		if (tab === 'crop') {
			await chooseInDropdown(page, trigger, "Modèle d'inférence", model);
		} else {
			let preferences: Array<[string, InferenceModelName]>;

			if (typeof model === 'string' || model instanceof RegExp) {
				// Retrieve all options for this task
				await trigger.click();
				preferences = await page
					.getByTestId('classify-settings-inference-model')
					.getByRole('menuitem')
					.allTextContents()
					.then((options) => options.map((option) => [option, model]));
				await page.keyboard.press('Escape');
			} else {
				preferences = Object.entries(model).filter(
					(entry): entry is [string, InferenceModelName] => Boolean(entry[1])
				);
			}

			for (const [metadata, model] of preferences) {
				await chooseInDropdown(page, trigger, "Modèle d'inférence", metadata, model);
			}
		}
	}
}

/**
 * A pre-downloaded model (or classmapping) file, and the URL it should be served from.
 */
export type PredownloadedModel = {
	url: string;
	path: string;
};

/**
 * Reads the URL→filename mapping written by the predownload job (models/urls.json)
 * and loads each referenced file from models/.
 */
export async function loadPredownloadedModels(): Promise<PredownloadedModel[]> {
	const raw = await readFile('models/urls.json', 'utf-8').catch(() => {
		if (process.env.CI) {
			console.warn(
				"Warning: cannot find 'models/urls.json'. Tests will use the network to fetch models."
			);
		}

		return null;
	});
	if (!raw) return [];

	const mapping = JSON.parse(raw) as Record<string, string>;
	const models: PredownloadedModel[] = [];
	for (const [url, filename] of Object.entries(mapping)) {
		const filePath = path.join('models', filename);
		const exists = await stat(filePath).then(
			() => true,
			() => false
		);
		if (!exists) {
			if (process.env.CI) {
				console.warn(
					`Warning: cannot find '${filename}' in models/. Tests will use the network to fetch ${url}.`
				);
			}
			continue;
		}
		models.push({ url, path: filePath });
	}

	return models;
}

/**
 * Mocks the given pre-downloaded models, serving each from its local file instead of the network.
 */
export async function mockPredownloadedModels(
	page: Page,
	context: BrowserContext,
	models: readonly PredownloadedModel[]
) {
	for (const { url, path: filePath } of models) {
		// Model requests add a cache marker for the service worker. Ignore it when
		// matching the original predownloaded URL.
		await mockUrl(
			page,
			context,
			(u) => {
				u.searchParams.delete('x-cigale-cache-as');
				return new URLPattern(url).test(u);
			},
			{ path: filePath }
		);
	}
}
