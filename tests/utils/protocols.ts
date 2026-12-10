import { readFileSync } from 'node:fs';
import type { ExportedProtocol } from '../../src/lib/schemas/protocols.js';
import type { Page } from '@playwright/test';

import { expect } from '@playwright/test';
import { ms } from 'convert';
import { isAfter } from 'date-fns';
import YAML from 'yaml';

import { RealPaths } from '../filepaths.js';
import { pickFiles } from './core.js';
import { getDatabaseRowById } from './database.js';

/**
 * Must already be on the /protocols management page
 * @param tweaks modify (in-place) the protocol before importing
 * @param options
 * @param options.wait wait for the protocol to appear in the list after importing (default: true)
 */
export async function importProtocol(
	page: Page,
	protocol: RealPaths.Absolute<RealPaths.Protocols> | typeof ExportedProtocol.inferIn,
	tweaks?: (protocol: typeof ExportedProtocol.inferIn) => void,
	options: { wait?: boolean } = { wait: true }
) {
	const importStart = new Date();
	let protocolData: typeof ExportedProtocol.inferIn;
	if (typeof protocol === 'string' && protocol.endsWith('.json')) {
		protocolData = JSON.parse(readFileSync(protocol, 'utf-8'));
	} else if (typeof protocol === 'string') {
		protocolData = YAML.parse(readFileSync(protocol, 'utf-8'));
	} else {
		protocolData = protocol;
	}

	tweaks?.(protocolData);

	let file: File;
	if (typeof protocol === 'string' && protocol.endsWith('.json')) {
		file = new File([JSON.stringify(protocolData)], protocol, { type: 'application/json' });
	} else if (typeof protocol === 'string') {
		file = new File([YAML.stringify(protocolData)], protocol, { type: 'application/yaml' });
	} else {
		file = new File([JSON.stringify(protocolData)], `${protocolData.id}.cigaleprotocol.json`, {
			type: 'application/json',
		});
	}

	const importButton = page.locator('main').getByRole('button', { name: 'Importer' });
	await pickFiles(importButton, file);

	if (options.wait) {
		let waitedMs = 0;
		while (waitedMs < ms('4min')) {
			const found = await getDatabaseRowById(page, 'Protocol', protocolData.id);
			if (found && found.importedAt && isAfter(found.importedAt, importStart)) break;
			await page.waitForTimeout(ms('500ms'));
			waitedMs += 500;
		}

		const entry = page
			.getByRole('main')
			.getByRole('listitem')
			.filter({ has: page.getByRole('heading', { name: protocolData.name }) });

		await expect(entry).toBeVisible();

		await expect.soft(entry.getByRole('button', { name: 'Installer' })).not.toBeVisible();
	}
}
