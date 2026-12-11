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
	newSession,
	supportsOpfs,
} from '../utils/index.js';

setup.use({ storageState: { cookies: [], origins: [] } });

setup('empty, basic', async ({ page, app }) => {
	await goToProtocolManagement(page);
	await importProtocol(page, 'protocols/examples/springtails.cigaleprotocol.yaml', (p) => {
		p.updates = 'manual';
	});

	await writeStates(page, 'empty.json');

	await newSession(page, { name: 'Testing session', goto: '' });
	await app.metadata.textbox('Date de début', 'date').fill('2026-12-01');
	await app.metadata.textbox('Date de début', 'time').fill('23:27:00');
	await app.metadata.textbox('Date de début', 'time').blur();
	await app.wait('500ms'); // for default computation to not override .fill() just after this
	await app.metadata.textbox('Code du transect').fill('202612012327GLB');
	await app.metadata.textbox("Température à l'ombre").fill('24');
	await app.metadata.textbox('Hauteur de la strate herbacée').fill('25');
	// await app.metadata.selectInCombobox('Point de départ', '0, 0');
	// await app.metadata.selectInCombobox("Point d'arrivée", '6, 7');
	await app.metadata.textbox('Distance parcourue').fill('67');
	await app.metadata.textbox('Distance parcourue').blur();
	await app.metadata.radio("Type d'appareil photo", 'Compact').check({ force: true });

	const session = await app.db.session.byName('Testing session');
	await app.db.metadata.set(session!.id, 'start_at', { latitude: 0, longitude: 0 });
	await app.db.metadata.set(session!.id, 'end_at', { latitude: 6, longitude: 7 });
	await app.db.metadata.set(session!.id, 'camera_type', 'compact');
	// Set deterministic sort order (name ascending) so navigation tests are stable.
	// Also disable the classify grouping set by createSession() (metadataConfidence on the
	// classification metadata), which would otherwise reorder observations by confidence.
	await page.evaluate(async (sessionId) => {
		const s = await window.DB.get('Session', sessionId);
		if (s) {
			s.sort.global = { field: 'name', direction: 'asc' };
			s.group.classify = { field: 'none' };
			await window.DB.put('Session', s);
		}
	}, session!.id);
	await app.db.refresh();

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
	filename: RemovePrefix<'storage-states/', FixturePaths.StorageStates>,
	overrides: { localStorage?: Record<string, string> } = {}
) {
	await writeStorageState(page, `storage-states/${filename}`, overrides?.localStorage);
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
		opfs: supportsOpfs(page),
		path: destination,
	});

	if (!supportsOpfs(page)) {
		await collectOPFSState(page, filename);
	}
}
