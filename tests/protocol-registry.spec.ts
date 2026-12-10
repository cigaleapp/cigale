import type { BrowserContext, Page } from '@playwright/test';

import { ms } from 'convert';

import { assert, expect, test } from './fixtures.js';
import { goToProtocolManagement, importPhotos, mockUrl, newSession } from './utils/index.js';

/**
 * In dev mode (localhost), the app adds `http://localhost:3000/registry.json`
 * as a protocol registry. This spec mocks that registry (and all the prod ones)
 * so the tests do not depend on what is actually served on port 3000
 * nor on any remote registry.
 */

const REGISTRY_URLS = [
	'http://localhost:3000/registry.json',
	...(process.env.PROTOCOL_REGISTRY_URLS || '').split(',').filter(Boolean),
	'https://cigale-protocols-biodimedia-data-terra.ai.meso.umontpellier.fr/registry.json',
];

const baseProtocol = {
	id: 'com.e2e.base',
	name: 'Base protocol',
	description: 'A base protocol, not meant to be used directly',
	authors: [],
	version: 1,
	manifest: 'v1.0',
	usable: false,
	metadata: {
		color: {
			type: 'enum',
			label: 'Couleur',
			description: '',
			required: false,
			mergeMethod: 'max',
			options: [
				{ key: 'red', label: 'Rouge' },
				{ key: 'blue', label: 'Bleu' },
			],
		},
	},
};

const childProtocol = {
	id: 'com.e2e.child',
	name: 'Child protocol',
	description: 'Imports the base protocol',
	authors: [],
	version: 1,
	manifest: 'v1.0',
	imports: [{ from: 'com.e2e.base', metadata: ['color'] }],
	metadata: {
		local: {
			type: 'boolean',
			label: 'Local',
			description: '',
			required: false,
			mergeMethod: 'none',
		},
	},
};

const externalOptionsProtocol = {
	id: 'com.e2e.external',
	name: 'External options protocol',
	description: 'Has an enum metadata whose options are streamed from a remote file',
	authors: [],
	version: 1,
	manifest: 'v1.0',
	metadata: {
		species: {
			type: 'enum',
			label: 'Espèce',
			description: '',
			required: false,
			mergeMethod: 'max',
			groupable: true,
			presentation: 'dropdown',
			externalOptions: [
				{
					at: 'http://localhost:3000/e2e/options/species.jsonl',
					format: 'json-lines',
				},
			],
		},
	},
};

const incompatibleProtocol = {
	id: 'com.e2e.incompatible',
	name: 'Incompatible protocol',
	description: 'Requires a newer version of the app',
	authors: [],
	version: 9,
	manifest: 'v2.0',
	metadata: {},
};

const hiddenProtocol = {
	id: 'com.e2e.hidden',
	name: 'Hidden protocol',
	description: 'Not suggested, so it does not show in the list',
	authors: [],
	version: 1,
	manifest: 'v1.0',
	metadata: {},
};

const speciesOptionsFile =
	[
		JSON.stringify({ count: 2 }),
		JSON.stringify({ key: 'andrena-cerata', label: 'Andrena cerata' }),
		JSON.stringify({ key: 'andrena-furfuracea', label: 'Andrena furfuracea' }),
	].join('\n') + '\n';

function registryFixture() {
	return {
		protocols: [
			{
				id: baseProtocol.id,
				url: 'http://localhost:3000/e2e/base.cigaleprotocol.json',
				name: baseProtocol.name,
				version: baseProtocol.version,
				manifestVersion: '1.0',
				suggested: true,
				older: [],
			},
			{
				id: childProtocol.id,
				url: 'http://localhost:3000/e2e/child.cigaleprotocol.json',
				name: childProtocol.name,
				version: childProtocol.version,
				manifestVersion: '1.0',
				suggested: true,
				older: [],
			},
			{
				id: externalOptionsProtocol.id,
				url: 'http://localhost:3000/e2e/external.cigaleprotocol.json',
				name: externalOptionsProtocol.name,
				version: externalOptionsProtocol.version,
				manifestVersion: '1.0',
				suggested: true,
				older: [],
			},
			{
				id: incompatibleProtocol.id,
				url: 'http://localhost:3000/e2e/incompatible.cigaleprotocol.json',
				name: incompatibleProtocol.name,
				version: incompatibleProtocol.version,
				manifestVersion: '2.0',
				suggested: true,
				older: [],
			},
			{
				id: hiddenProtocol.id,
				url: 'http://localhost:3000/e2e/hidden.cigaleprotocol.json',
				name: hiddenProtocol.name,
				version: hiddenProtocol.version,
				manifestVersion: '1.0',
				suggested: false,
				older: [],
			},
		],
	};
}

/** Mocks a URL serving `content` with HTTP range request support (HEAD + 206/416) */
async function mockRangeFile(page: Page, context: BrowserContext, url: string, content: string) {
	const bytes = Buffer.from(content, 'utf8');

	await mockUrl(page, context, url, (route) => {
		const request = route.request();

		if (request.method() === 'HEAD') {
			return {
				status: 200,
				headers: { 'content-length': String(bytes.length) },
			};
		}

		const range = request.headers()['range'];
		const match = range?.match(/^bytes=(\d+)-(\d+)$/);

		if (match) {
			const start = Number.parseInt(match[1]);
			const end = Math.min(Number.parseInt(match[2]), bytes.length - 1);

			if (start >= bytes.length) {
				return { status: 416 };
			}

			return {
				status: 206,
				headers: { 'content-range': `bytes ${start}-${end}/${bytes.length}` },
				body: bytes.subarray(start, end + 1),
			};
		}

		return { status: 200, body: bytes };
	});
}

/**
 * Mocks the protocol registries and the e2e protocol files, then reloads the
 * app so it fetches the registries with the mocks in place
 */
async function mockProtocolRegistry(page: Page, context: BrowserContext) {
	// The app adds the local registry (localhost:3000) on top of the default
	// one, but the worker only knows the default one. Mock both with the same
	// fixture so that dependency lookups in the worker (e.g. `com.e2e.base`)
	// resolve to the mocked protocol files.
	const fixture = registryFixture();
	await mockUrl(page, context, REGISTRY_URLS, { json: fixture });
	await mockUrl(page, context, 'http://localhost:3000/e2e/base.cigaleprotocol.json', {
		json: baseProtocol,
	});
	await mockUrl(page, context, 'http://localhost:3000/e2e/child.cigaleprotocol.json', {
		json: childProtocol,
	});
	await mockUrl(page, context, 'http://localhost:3000/e2e/external.cigaleprotocol.json', {
		json: externalOptionsProtocol,
	});
	await mockRangeFile(
		page,
		context,
		'http://localhost:3000/e2e/options/species.jsonl',
		speciesOptionsFile
	);

	await page.reload();
}

test('lists installed protocols alongside protocols from the registries', async ({
	page,
	context,
	app,
}) => {
	await mockProtocolRegistry(page, context);
	await app.db.ready();
	await goToProtocolManagement(page);

	const list = page.getByTestId('protocols-list');

	// The protocol installed in the storage state
	await expect(
		list.getByRole('listitem').filter({ hasText: 'Collemboles (exemple)' })
	).toBeVisible();

	// Uninstalled protocols from the registry, with an install button
	for (const name of ['Base protocol', 'Child protocol', 'External options protocol']) {
		const li = list.getByRole('listitem').filter({ hasText: name });
		await expect(li).toBeVisible();
		await expect(li.getByRole('button', { name: 'Installer' })).toBeVisible();
	}

	// A protocol with an incompatible manifest version cannot be installed
	const incompatible = list.getByRole('listitem').filter({ hasText: 'Incompatible protocol' });
	await expect(incompatible).toBeVisible();
	await expect(incompatible.getByRole('button', { name: 'Non installable' })).toBeVisible();

	// A protocol that is not suggested does not show up
	await expect(list.getByRole('listitem').filter({ hasText: 'Hidden protocol' })).toHaveCount(0);

	// Uninstalled protocols are below the « Non installés » divider
	await expect(list.getByRole('heading', { name: 'Non installés' })).toBeVisible();
	// The installed protocol's base dependencies are listed under the « Bases » divider
	await expect(list.getByRole('heading', { name: 'Bases' })).toBeVisible();
});

test('installs a protocol from the registry, including its external enum options', async ({
	page,
	context,
	app,
}) => {
	await mockProtocolRegistry(page, context);
	await app.db.ready();
	await goToProtocolManagement(page);

	const list = page.getByTestId('protocols-list');
	const li = list.getByRole('listitem').filter({ hasText: 'External options protocol' });

	await li.getByRole('button', { name: 'Installer' }).click();

	// The row switches to the installed state
	await expect(li.getByRole('button', { name: 'Supprimer' })).toBeVisible({
		timeout: ms('30s'),
	});

	const protocol = await app.db.protocol.byId('com.e2e.external');
	assert(protocol).toHaveProperty('id', 'com.e2e.external');
	assert(protocol).toHaveProperty('usable', true);

	// The external options were streamed from the remote file and imported
	const options = (await app.db.list('MetadataOption')).filter(
		(o) => o.metadataId === 'com.e2e.external__species'
	);
	expect(options.map((o) => o.key).toSorted()).toEqual(['andrena-cerata', 'andrena-furfuracea']);
	expect(options.map((o) => o.label).toSorted()).toEqual([
		'Andrena cerata',
		'Andrena furfuracea',
	]);

	// And they can be used in a session
	await app.tabs.go('sessions');
	await newSession(page, { protocol: 'External options protocol' });

	await importPhotos({ page }, 'leaf.jpeg');
	await page.getByText('leaf.jpeg').first().click();

	await app.metadata.selectInCombobox('Espèce', 'Andrena cerata');

	await expect(app.metadata.combobox('Espèce')).toHaveValue('Andrena cerata');

	const values = await app.db.metadata.values({
		image: 'leaf.jpeg',
		protocolId: 'com.e2e.external',
	});

	console.log('values are', values);

	// FIXME: broken on CI
	expect(values.species).toBe('andrena-cerata');
});

test('installing a protocol also installs the protocols it depends on', async ({
	page,
	context,
	app,
}) => {
	await mockProtocolRegistry(page, context);
	await app.db.ready();
	await goToProtocolManagement(page);

	const list = page.getByTestId('protocols-list');
	const li = list.getByRole('listitem').filter({ hasText: 'Child protocol' });

	await li.getByRole('button', { name: 'Installer' }).click();

	await expect(li.getByRole('button', { name: 'Supprimer' })).toBeVisible({
		timeout: ms('30s'),
	});

	// The dependency was imported as well
	const base = await app.db.protocol.byId('com.e2e.base');
	assert(base).toHaveProperty('usable', false);

	const child = await app.db.protocol.byId('com.e2e.child');
	assert(child).toBeDefined();
	if (!child) throw new Error('Expected the child protocol to have been installed');
	// The child's metadata list includes the metadata imported from the base
	expect(child.metadata).toContain('com.e2e.base__color');
	expect(await app.db.get('MetadataOption', 'com.e2e.base__color:red')).toBeDefined();

	// The base protocol is listed under the « Bases » divider
	await expect(list.getByRole('heading', { name: 'Bases' })).toBeVisible();
	const baseLi = list.getByRole('listitem').filter({ hasText: 'Base protocol' });
	await baseLi.locator('details').click();
	await expect(baseLi.getByRole('button', { name: 'Supprimer' })).toBeVisible();
	await expect(baseLi.getByRole('button', { name: 'Installer' })).toHaveCount(0);
});

test('deleting a protocol also deletes the protocols that depend on it', async ({
	page,
	context,
	app,
}) => {
	await mockProtocolRegistry(page, context);
	await app.db.ready();
	await goToProtocolManagement(page);

	const list = page.getByTestId('protocols-list');

	// Install the child protocol, which pulls in the base protocol
	const childLi = list.getByRole('listitem').filter({ hasText: 'Child protocol' });
	await childLi.getByRole('button', { name: 'Installer' }).click();
	await expect(childLi.getByRole('button', { name: 'Supprimer' })).toBeVisible({
		timeout: ms('30s'),
	});

	// Delete the base protocol
	const baseLi = list.getByRole('listitem').filter({ hasText: 'Base protocol' });
	await baseLi.locator('details').click();
	await baseLi.getByRole('button', { name: 'Supprimer', exact: true }).click();

	const deletionModal = page
		.locator('dialog')
		.filter({ has: page.getByText('Base protocol', { exact: true }) });
	await expect(deletionModal).toBeVisible();

	// The modal warns that the child protocol will be deleted too
	await expect(
		deletionModal.getByText('La suppression du protocole Child protocol')
	).toBeVisible();

	await app.modals.confirmDeletion('modal_delete_protocol', 'Base protocol');

	await expect(app.toasts.byMessage('success', 'Protocole supprimé')).toBeVisible();

	// Both protocols are gone from the database
	await expect(app.db.protocol.byId('com.e2e.base')).resolves.toBeUndefined();
	await expect(app.db.protocol.byId('com.e2e.child')).resolves.toBeUndefined();
	expect(await app.db.get('Metadata', 'com.e2e.base__color')).toBeUndefined();

	// and are no longer shown as installed in the UI
	await expect(baseLi).toHaveCount(1);
	await expect(baseLi.getByRole('button', { name: 'Installer' })).toBeVisible();
	await expect(childLi).toHaveCount(1);
	await expect(childLi.getByRole('button', { name: 'Installer' })).toBeVisible();
});

test('imports multiple protocols from files at once', async ({ page, context, app, tempfiles }) => {
	await mockProtocolRegistry(page, context);
	await app.db.ready();
	await goToProtocolManagement(page);

	const multiOne = {
		id: 'com.e2e.multi1',
		name: 'Multi one',
		description: 'First of a multi import',
		authors: [],
		metadata: {
			a: {
				type: 'string',
				label: 'A',
				description: '',
				required: false,
				mergeMethod: 'none',
			},
		},
	};
	const multiTwo = {
		id: 'com.e2e.multi2',
		name: 'Multi two',
		description: 'Second of a multi import',
		authors: [],
		metadata: {
			b: {
				type: 'string',
				label: 'B',
				description: '',
				required: false,
				mergeMethod: 'none',
			},
		},
	};

	const fileOne = tempfiles.new('XXXX.cigaleprotocol.json', JSON.stringify(multiOne));
	const fileTwo = tempfiles.new('XXXX.cigaleprotocol.json', JSON.stringify(multiTwo));

	const filechooser = page.waitForEvent('filechooser');
	await page.locator('header').getByRole('button', { name: 'Importer' }).click();
	await (
		await filechooser
	).setFiles([`tests/results/${fileOne.filename}`, `tests/results/${fileTwo.filename}`]);

	const list = page.getByTestId('protocols-list');
	await expect(list.getByRole('heading', { name: 'Multi one' })).toBeVisible({
		timeout: ms('30s'),
	});
	await expect(list.getByRole('heading', { name: 'Multi two' })).toBeVisible();

	expect(await app.db.protocol.byId('com.e2e.multi1')).toBeDefined();
	expect(await app.db.protocol.byId('com.e2e.multi2')).toBeDefined();

	await expect(app.toasts.byMessage('success', /2 protocoles importés/)).toBeVisible();
});

test('debug mode: uninstall all protocols', async ({ page, context, app }) => {
	await mockProtocolRegistry(page, context);
	await app.db.ready();

	await app.settings.set({ debugMode: true });
	await goToProtocolManagement(page);

	const countBefore = await app.db.count('Protocol');
	expect(countBefore).toBeGreaterThan(0);

	await page.locator('header').getByRole('button', { name: 'Tout désinstaller' }).click();

	await expect.poll(async () => app.db.count('Protocol'), { timeout: ms('30s') }).toBe(0);

	// The registry protocols are all listed as not installed
	const list = page.getByTestId('protocols-list');
	await expect(list.getByRole('heading', { name: 'Non installés' })).toBeVisible();
	await expect(list.getByRole('button', { name: 'Supprimer' })).toHaveCount(0);
});
