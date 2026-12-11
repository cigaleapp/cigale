import type { Locator, Page } from '@playwright/test';
import type * as DB from '#lib/database.js';

import { ms } from 'convert';

export async function setImageMetadata(
	{ page }: { page: Page },
	id: string,
	metadata: Record<string, DB.MetadataValue>,
	{
		refreshDB = true,
	}: {
		/** whether to refresh the database after updating */
		refreshDB?: boolean;
	} = {}
) {
	await page.evaluate(
		async ([id, metadata, refreshDB]) => {
			const image = await window.DB.get('Image', id);

			if (!image) throw new Error(`Image ${id} not found in the database`);

			await window.DB.put('Image', {
				...image,

				metadata: {
					...image.metadata,

					...Object.fromEntries(
						Object.entries(metadata).map(([key, { value, ...rest }]) => [
							key,
							{
								...rest,
								value: JSON.stringify(value),
							},
						])
					),
				},
			});
			if (refreshDB) {
				console.info('Image updated, refreshing DB', {
					id,
					metadata,
				});

				window.refreshDB();
			}
		},
		[id, metadata, refreshDB] as const
	);
}

export function metadataSections(page: Page) {
	const section = (label: string | RegExp, metadataType?: DB.MetadataType) => {
		return page
			.getByTestId('sidepanel')
			.or(page.getByTestId('session-metadata'))
			.or(page.getByTestId('descriptors'))
			.locator(`.metadata${metadataType ? `[data-metadata-type="${metadataType}"]` : ''}`)
			.filter({
				has: page.locator('label').filter({ hasText: label }),
			});
	};

	return {
		section,
		textbox: (label: string | RegExp, type?: 'date' | 'time' | 'number') =>
			type
				? section(label).locator(`input[type="${type}"]`)
				: section(label).getByRole('textbox'),
		combobox: (label: string | RegExp) => section(label).getByRole('combobox'),
		selectInCombobox: (label: string | RegExp, option: string) =>
			selectInCombobox(section(label).getByRole('combobox'), option),
		switch: (label: string | RegExp) => section(label).getByRole('switch'),
		radio(
			label: string | RegExp,
			option: string | RegExp,
			{
				exact = true,
			}: {
				/**  whether to use exact matching for the option name */
				exact?: boolean;
			} = { exact: true }
		) {
			return section(label)
				.getByRole('radiogroup')
				.getByRole('radio', { name: option, exact });
		},
		/**
		 * Used in multi-select enums
		 */
		checkbox(
			label: string | RegExp,
			option: string | RegExp,
			{
				exact = true,
			}: {
				/** whether to use exact matching for the option name */
				exact?: boolean;
			} = { exact: true }
		) {
			return section(label).getByRole('group').getByRole('checkbox', { name: option, exact });
		},
	};
}

async function selectInCombobox(locator: Locator, search: string) {
	await locator.focus();
	await locator.fill(search);

	const option = locator
		.page()
		.getByTestId('metadata-combobox-viewport')
		.getByRole('option', { name: search });

	try {
		try {
			await option.click();
		} catch {
			await option.click({ force: true });
		}
	} catch {
		// Sometimes, the combobox doesnt get positionned by bits-ui and stays outside the viewport
		// In that case, a workaround is to use the keyboard
		await locator.press('Enter');
	}

	await locator.page().waitForTimeout(ms('250ms'));
}
