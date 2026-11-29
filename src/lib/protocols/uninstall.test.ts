import { beforeEach, describe, expect, test } from 'vitest';

import 'fake-indexeddb/auto';

import { Schemas } from '../database.js';
import { Protocol } from '../schemas/protocols.js';
import { openDatabase } from '../idb.svelte.js';

import { uninstallProtocol } from './uninstall.js';

beforeEach(async () => {
	const db = await openDatabase();
	await db.clear('Protocol');
	await db.clear('Metadata');
	await db.clear('MetadataOption');
	await db.clear('Settings');
});

async function putProtocol(id: string, imports: { from: string }[] = []) {
	const db = await openDatabase();
	await db.put(
		'Protocol',
		Protocol.in.from({
			id,
			name: id,
			description: '',
			authors: [],
			metadata: [],
			imports,
		}),
	);
}

async function putMetadata(id: `${string}__${string}`) {
	const db = await openDatabase();
	await db.add('Metadata', {
		id,
		type: 'string',
		label: id,
		description: '',
		mergeMethod: 'none',
		required: false,
		sortable: false,
		groupable: false,
	});
}

async function putOption(id: `${string}__${string}:${string}`, metadataId: `${string}__${string}`) {
	const db = await openDatabase();
	await db.add('MetadataOption', {
		id,
		metadataId,
		key: id.slice(id.indexOf(':') + 1),
		label: 'Option',
		description: '',
		synonyms: [],
		namespacedLabel: id,
		namespacedExtraKeys: [],
	});
}

async function seed() {
	const db = await openDatabase();

	await db.put(
		'Settings',
		Schemas.Settings.in.from({
			id: 'defaults',
			protocols: [],
			theme: 'auto',
			gridSize: 1,
			showInputHints: false,
			autoUpdateProtocols: { 'com.test.base': true },
		}),
	);

	await putProtocol('com.test.base');
	await putProtocol('com.test.mid', [{ from: 'com.test.base' }]);
	await putProtocol('com.test.top', [{ from: 'com.test.mid' }]);
	await putProtocol('com.test.unrelated');

	await putMetadata('com.test.base__m1');
	await putMetadata('com.test.mid__m2');
	await putMetadata('com.test.top__m3');
	await putMetadata('com.test.unrelated__m4');

	await putOption('com.test.base__m1:opt', 'com.test.base__m1');
	await putOption('com.test.mid__m2:opt', 'com.test.mid__m2');
	await putOption('com.test.unrelated__m4:opt', 'com.test.unrelated__m4');
}

describe('uninstallProtocol', () => {
	test('removes the protocol, its namespaced metadata and options', async () => {
		await seed();
		const db = await openDatabase();

		await uninstallProtocol(db, 'com.test.base');
		// Let the un-awaited transaction commit
		await new Promise((r) => setTimeout(r, 0));

		expect(await db.get('Protocol', 'com.test.base')).toBeUndefined();
		expect(await db.get('Metadata', 'com.test.base__m1')).toBeUndefined();
		expect(await db.get('MetadataOption', 'com.test.base__m1:opt')).toBeUndefined();

		// Unrelated protocols, metadata and options are left alone
		expect(await db.get('Protocol', 'com.test.unrelated')).toBeDefined();
		expect(await db.get('Metadata', 'com.test.unrelated__m4')).toBeDefined();
		expect(await db.get('MetadataOption', 'com.test.unrelated__m4:opt')).toBeDefined();
	});

	test('removes transitive dependent protocols too', async () => {
		await seed();
		const db = await openDatabase();

		await uninstallProtocol(db, 'com.test.base');
		await new Promise((r) => setTimeout(r, 10));

		expect(await db.get('Protocol', 'com.test.mid')).toBeUndefined();
		expect(await db.get('Protocol', 'com.test.top')).toBeUndefined();
		expect(await db.get('Metadata', 'com.test.mid__m2')).toBeUndefined();
		expect(await db.get('Metadata', 'com.test.top__m3')).toBeUndefined();
		expect(await db.get('MetadataOption', 'com.test.mid__m2:opt')).toBeUndefined();
	});

	test('removes the protocol from the auto update settings', async () => {
		await seed();
		const db = await openDatabase();

		await uninstallProtocol(db, 'com.test.base');
		await new Promise((r) => setTimeout(r, 0));

		const settings = await db.get('Settings', 'user');
		expect(settings?.autoUpdateProtocols).toEqual({});
	});
});
