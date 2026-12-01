import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import type { RemovePrefix } from '#lib/utils.js';

import { collectOPFSState } from '#e2e/utils/opfs.ts';

import { FixturePaths } from '../filepaths.js';
import { test as setup } from '../fixtures.js';
import {
	goHome,
	goToProtocolManagement,
	importPhotos,
	importProtocol,
	importResults,
	newSession,
} from '../utils/index.js';

setup.use({ storageState: { cookies: [], origins: [] }, opfsState: [] });

setup('empty, basic', async ({ page, app }) => {
	await goToProtocolManagement(page);
	await importProtocol(page, 'protocols/examples/springtails.cigaleprotocol.yaml', (p) => {
		p.updates = 'manual';
	});

	await writeStates(page, 'empty.json');

	await newSession(page, { name: 'Testing session' });
	await app.metadata.textbox('Code du site').fill('54');
	await app.metadata.textbox('Code du site').blur();

	await app.tabs.go('import');
	await importPhotos({ page }, 'cyan.jpeg', 'leaf.jpeg', 'lil-fella.jpeg', 'with-exif-gps.jpeg');
	await app.loading.wait();

	await app.tabs.go('crop');
	await app.loading.wait();

	await app.tabs.go('classify');
	await app.loading.wait();

	const withexifgps = await app.db.image.byFilename('with-exif-gps.jpeg');
	await app.db.metadata.set(withexifgps!.id, 'species', null);

	// Prevent storing current session state in localStorage
	await goHome(page);

	await writeStates(page, 'basic.json');
});

setup('kitchensink-protocol', async ({ page, app }) => {
	await goToProtocolManagement(page);
	await importProtocol(page, 'protocols/kitchensink.cigaleprotocol.yaml', (p) => {
		p.updates = 'manual';
	});

	await newSession(page, {
		goto: 'import',
		protocol: 'Kitchen sink',
	});

	await importPhotos({ page }, 'cyan.jpeg', 'leaf.jpeg');
	await app.wait('2s');

	// Prevent storing current session state in localStorage
	await goHome(page);

	await writeStates(page, 'kitchen-sink.json');
});

async function writeStates(
	page: Page,
	filename: RemovePrefix<'storage-states/', FixturePaths.StorageStates> &
		RemovePrefix<'opfs-states/', FixturePaths.OPFSStates>
) {
	await writeStorageState(page, `storage-states/${filename}`);
	await collectOPFSState(page, `opfs-states/${filename}`);
}

async function writeStorageState(
	page: Page,
	filename: FixturePaths.StorageStates,
	localStorageOverrides?: Record<string, string>
): Promise<void> {
	const destination = path.join(FixturePaths.root, filename);

	await page.evaluate((overrides) => {
		if (!overrides) return;
		for (const [key, value] of Object.entries(overrides)) {
			localStorage.setItem(key, value);
		}
	}, localStorageOverrides);

	mkdirSync(path.dirname(destination), { recursive: true });
	await page.context().storageState({
		indexedDB: true,
		path: destination,
	});
}
