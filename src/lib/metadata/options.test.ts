import 'fake-indexeddb/auto';

import { beforeEach, describe, expect, test } from 'vitest';

import { openDatabase } from '../idb.svelte.js';
import { Schemas } from '../database.js';

import {
	findMetadataOption,
	metadataOptionId,
	namespaceToMetadataOptionInDB,
	parseMetadataOptionId,
} from './options.js';

beforeEach(async () => {
	const db = await openDatabase();
	await db.clear('MetadataOption');
});

describe('metadataOptionId', () => {
	test('concatenates the namespaced metadata id and the key with a colon', () => {
		expect(metadataOptionId('proto__meta', 'some-key')).toBe('proto__meta:some-key');
	});

	test('stringifies non-string keys', () => {
		expect(metadataOptionId('proto__meta', 42)).toBe('proto__meta:42');
	});
});

describe('namespaceToMetadataOptionInDB', () => {
	test('prefixes the given value with the namespaced metadata id', () => {
		expect(namespaceToMetadataOptionInDB('proto__meta', 'a label')).toBe(
			'proto__meta:a label',
		);
	});

	test('keeps colons in the value intact', () => {
		expect(namespaceToMetadataOptionInDB('proto__meta', 'a:b')).toBe('proto__meta:a:b');
	});
});

describe('parseMetadataOptionId', () => {
	test('splits on the first colon only', () => {
		expect(parseMetadataOptionId('proto__meta:key')).toEqual({
			metadataId: 'proto__meta',
			key: 'key',
		});
	});

	test('keys can themselves contain colons', () => {
		expect(parseMetadataOptionId('proto__meta:a:b:c')).toEqual({
			metadataId: 'proto__meta',
			key: 'a:b:c',
		});
	});

	test('is the inverse of metadataOptionId', () => {
		const id = metadataOptionId('proto__meta', 'a:b');
		expect(parseMetadataOptionId(id)).toEqual({
			metadataId: 'proto__meta',
			key: 'a:b',
		});
	});
});

describe('findMetadataOption', () => {
	async function seedOption() {
		const db = await openDatabase();
		await db.add('MetadataOption', {
			id: metadataOptionId('proto__meta', 'one'),
			metadataId: 'proto__meta',
			namespacedLabel: namespaceToMetadataOptionInDB('proto__meta', 'One'),
			namespacedExtraKeys: [namespaceToMetadataOptionInDB('proto__meta', 'alias')],
			...Schemas.MetadataEnumVariant.in.from({
				description: '',
				key: 'one',
				label: 'One',
				synonyms: [],
			}),
		});
	}

	test('finds an option by its key', async () => {
		const db = await openDatabase();
		await seedOption();

		await expect(findMetadataOption(db, 'proto__meta', 'one')).resolves.toMatchObject({
			id: 'proto__meta:one',
			key: 'one',
			label: 'One',
		});
	});

	test('finds an option by one of its extraKeys', async () => {
		const db = await openDatabase();
		await seedOption();

		await expect(findMetadataOption(db, 'proto__meta', 'alias')).resolves.toMatchObject({
			id: 'proto__meta:one',
			key: 'one',
		});
	});

	test('does not find an option of another metadata', async () => {
		const db = await openDatabase();
		await seedOption();

		// The extraKeys index is namespaced, so `alias` under another metadata
		// does not match
		await expect(findMetadataOption(db, 'otherproto__meta', 'alias')).resolves.toBeUndefined();
	});

	test('returns undefined when nothing matches', async () => {
		const db = await openDatabase();
		await seedOption();

		await expect(findMetadataOption(db, 'proto__meta', 'missing')).resolves.toBeUndefined();
	});
});
