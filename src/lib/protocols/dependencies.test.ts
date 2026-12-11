import { beforeEach, describe, expect, test } from 'vitest';

import 'fake-indexeddb/auto';

import { Protocol } from '../schemas/protocols.js';
import { openDatabase } from '../idb.svelte.js';

import { dependentProtocols } from './dependencies.js';

beforeEach(async () => {
	const db = await openDatabase();
	await db.clear('Protocol');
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

/**
 * The recursion in dependentProtocols is not awaited, so give it a tick
 * to finish populating the shared set
 */
async function allDependents(childProtocol: string) {
	const db = await openDatabase();
	const dependants = await dependentProtocols(db, childProtocol);
	await new Promise((r) => setTimeout(r, 0));
	return [...dependants].toSorted();
}

describe('dependentProtocols', () => {
	test('returns nothing when no protocol imports the given one', async () => {
		await putProtocol('a');
		await expect(allDependents('a')).resolves.toEqual([]);
	});

	test('returns protocols that import the given one', async () => {
		await putProtocol('a');
		await putProtocol('b', [{ from: 'a' }]);
		await putProtocol('c'); // does not import a

		await expect(allDependents('a')).resolves.toEqual(['b']);
	});

	test('follows transitive dependencies', async () => {
		await putProtocol('a');
		await putProtocol('b', [{ from: 'a' }]);
		await putProtocol('c', [{ from: 'b' }]);
		await putProtocol('d', [{ from: 'c' }]);

		await expect(allDependents('a')).resolves.toEqual(['b', 'c', 'd']);
	});

	test('terminates on circular imports', async () => {
		await putProtocol('a', [{ from: 'b' }]);
		await putProtocol('b', [{ from: 'a' }]);

		// In a cycle, a protocol is transitively a dependent of itself
		const dependants = await allDependents('a');
		expect(dependants).toContain('b');
		expect(dependants).toContain('a');
	});
});
