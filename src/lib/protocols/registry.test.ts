import { beforeEach, describe, expect, test, vi } from 'vitest';

import 'fake-indexeddb/auto';

import { openDatabase } from '../idb.svelte.js';
import { Protocol } from '../schemas/protocols.js';

const DEFAULT_REGISTRY_URLS: string[] = JSON.parse(
	import.meta.env.protocolRegistryUrls ?? '[]',
);

type RegistryProtocol = {
	id: string;
	url: string;
	name: string;
	logo?: string | null;
	version: number;
	summary?: string;
	manifestVersion: string;
	suggested: boolean;
	older: { version: number; manifestVersion: string; url: string }[];
};

function protocolEntry(overrides: Partial<RegistryProtocol> = {}): RegistryProtocol {
	return {
		id: 'com.example.proto',
		url: 'https://files.example/com.example.proto.cigaleprotocol.json',
		name: 'Example protocol',
		version: 1,
		manifestVersion: '1.0',
		suggested: true,
		older: [],
		...overrides,
	};
}

function json(body: unknown, { ok = true, status = 200 } = {}) {
	return {
		ok,
		status,
		statusText: '',
		json: async () => body,
		text: async () => JSON.stringify(body),
	} as Response;
}

function mockFetch(routes: Record<string, () => Response | Promise<Response>>) {
	const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
		const url = input instanceof URL ? input.toString() : String(input);
		const route = routes[url];
		if (!route) throw new Error(`Unexpected fetch to ${url}`);
		return await route();
	});
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

/**
 * The registry module keeps module-level state (a cache of fetched registries
 * and the list of registry URLs), so every test uses its own registry URLs to
 * stay isolated from the others
 */
let counter = 0;
function freshRegistryURL(name: string) {
	return `https://registry-${name}-${counter++}.example/registry.json`;
}

function defaultRoutes(): Record<string, () => Response | Promise<Response>> {
	return Object.fromEntries(
		DEFAULT_REGISTRY_URLS.map((u) => [
			u,
			() => json({ protocols: [] }) as Response,
		]),
	);
}

beforeEach(async () => {
	const db = await openDatabase();
	await db.clear('Protocol');
	vi.unstubAllGlobals();
});

describe('fetchProtocolsFromRegistries', () => {
	test('merges all registries', async () => {
		const registry = await import('./registry.js');
		const urlA = freshRegistryURL('merge-a');
		const urlB = freshRegistryURL('merge-b');
		registry.addProtocolRegistry(urlA);
		registry.addProtocolRegistry(urlB);

		mockFetch({
			...defaultRoutes(),
			[urlA]: () => json({ protocols: [protocolEntry({ id: 'from-a' })] }),
			[urlB]: () => json({ protocols: [protocolEntry({ id: 'from-b' })] }),
		});

		const protocols = await registry.fetchProtocolsFromRegistries();

		expect(protocols.map((p) => p.id).toSorted()).toEqual(['from-a', 'from-b']);
	});

	test('dedupes protocols sharing an id, the highest priority registry takes precedence', async () => {
		const registry = await import('./registry.js');
		const urlA = freshRegistryURL('dedupe-a');
		const urlB = freshRegistryURL('dedupe-b');
		const id = 'com.example.dedupe';
		registry.addProtocolRegistry(urlA);
		registry.addProtocolRegistry(urlB, { priority: Infinity });

		mockFetch({
			...defaultRoutes(),
			[urlA]: () => json({ protocols: [protocolEntry({ id, version: 1 })] }),
			[urlB]: () => json({ protocols: [protocolEntry({ id, version: 2 })] }),
		});

		const protocols = await registry.fetchProtocolsFromRegistries();

		const entries = protocols.filter((p) => p.id === id);
		expect(entries).toHaveLength(1);
		expect(entries[0].version).toBe(2);
	});

	test('skips registries that fail to fetch, as long as at least one succeeds', async () => {
		const registry = await import('./registry.js');
		const urlA = freshRegistryURL('skip-a');
		const id = 'com.example.skipped';
		registry.addProtocolRegistry(urlA);

		// The default (empty) registry succeeds, urlA fails
		mockFetch({
			...defaultRoutes(),
			[urlA]: async () => {
				throw new Error('network down');
			},
		});

		// Resolves without throwing, and the protocol of the failed registry is absent
		const protocols = await registry.fetchProtocolsFromRegistries();
		expect(protocols.filter((p) => p.id === id)).toEqual([]);
	});

	test('caches fetched registries, so the same URL is only fetched once', async () => {
		const registry = await import('./registry.js');
		const urlA = freshRegistryURL('cache-a');
		registry.addProtocolRegistry(urlA);

		const fetchMock = mockFetch({
			...defaultRoutes(),
			[urlA]: () => json({ protocols: [protocolEntry({ id: 'cached' })] }),
		});

		await registry.fetchProtocolsFromRegistries();
		await registry.fetchProtocolsFromRegistries();

		expect(fetchMock.mock.calls.filter(([u]) => String(u) === urlA)).toHaveLength(1);
	});

	test('rejects a registry entry that does not match the schema', async () => {
		const registry = await import('./registry.js');
		const urlA = freshRegistryURL('invalid-a');
		registry.addProtocolRegistry(urlA);

		mockFetch({
			...defaultRoutes(),
			[urlA]: () => json({ protocols: [{ id: 'com.example.invalid' }] }) as Response,
		});

		// The invalid registry is skipped
		const protocols = await registry.fetchProtocolsFromRegistries();
		expect(protocols.filter((p) => p.id === 'com.example.invalid')).toEqual([]);
	});

	test('throws when no registry could be fetched', async () => {
		// A fresh module instance is needed here, since previous tests may have
		// cached a successful fetch of the default registry
		vi.resetModules();
		const registry = await import('./registry.js');
		const urlA = freshRegistryURL('allfail-a');
		registry.addProtocolRegistry(urlA);

		mockFetch({
			...Object.fromEntries(
				DEFAULT_REGISTRY_URLS.map((u) => [
					u,
					async () => {
						throw new Error('network down');
					},
				]),
			),
			[urlA]: async () => {
				throw new Error('network down');
			},
		});

		await expect(registry.fetchProtocolsFromRegistries()).rejects.toThrow(
			'Failed to fetch any protocol registry',
		);
	}, 60_000);
});

describe('addProtocolRegistry', () => {
	async function setup(sameId: string) {
		const registry = await import('./registry.js');
		const urls = {
			A: freshRegistryURL('prio-a'),
			B: freshRegistryURL('prio-b'),
			C: freshRegistryURL('prio-c'),
		};
		mockFetch({
			...defaultRoutes(),
			[urls.A]: () =>
				json({ protocols: [protocolEntry({ id: sameId, version: 1 })] }),
			[urls.B]: () =>
				json({ protocols: [protocolEntry({ id: sameId, version: 2 })] }),
			[urls.C]: () =>
				json({ protocols: [protocolEntry({ id: sameId, version: 3 })] }),
		});

		return { registry, urls };
	}

	test('default priority (-Infinity) places the registry before all others (lowest precedence)', async () => {
		const id = 'com.example.prio-default';
		const { registry, urls } = await setup(id);
		registry.addProtocolRegistry(urls.A, { priority: Infinity });
		registry.addProtocolRegistry(urls.B); // default priority: unshifted before A

		const protocols = await registry.fetchProtocolsFromRegistries();
		expect(protocols.filter((p) => p.id === id)[0].version).toBe(1);
	});

	test('priority Infinity adds the registry last (highest precedence)', async () => {
		const id = 'com.example.prio-infinity';
		const { registry, urls } = await setup(id);
		registry.addProtocolRegistry(urls.A);
		registry.addProtocolRegistry(urls.B, { priority: Infinity });

		const protocols = await registry.fetchProtocolsFromRegistries();
		expect(protocols.filter((p) => p.id === id)[0].version).toBe(2);
	});

	test('numeric priority inserts the registry at that index', async () => {
		const id = 'com.example.prio-numeric';
		const { registry, urls } = await setup(id);
		registry.addProtocolRegistry(urls.B);
		registry.addProtocolRegistry(urls.A, { priority: Infinity });
		// Insert C at the very beginning, making A (at the end) the winner again
		registry.addProtocolRegistry(urls.C, { priority: 0 });

		const protocols = await registry.fetchProtocolsFromRegistries();
		expect(protocols.filter((p) => p.id === id)[0].version).toBe(1);
	});
});

describe('lookupMostRecentCompatibleProtocol', () => {
	async function setup(entries: RegistryProtocol[]) {
		const registry = await import('./registry.js');
		const urlA = freshRegistryURL('lookup');
		registry.addProtocolRegistry(urlA, { priority: Infinity });

		mockFetch({
			...defaultRoutes(),
			[urlA]: () => json({ protocols: entries }),
		});

		return registry;
	}

	test('returns the URL of the protocol when its manifest version is compatible', async () => {
		const registry = await setup([protocolEntry({ id: 'com.example.lookup1' })]);

		const url = await registry.lookupMostRecentCompatibleProtocol('com.example.lookup1');
		expect(url.toString()).toBe(
			'https://files.example/com.example.proto.cigaleprotocol.json',
		);
	});

	test('falls back to the newest compatible older version', async () => {
		const registry = await setup([
			protocolEntry({
				id: 'com.example.lookup2',
				manifestVersion: '2.0',
				older: [
					{ version: 5, manifestVersion: '1.0', url: 'https://files.example/v5.json' },
					{ version: 3, manifestVersion: '0.9', url: 'https://files.example/v3.json' },
					{ version: 1, manifestVersion: '0.8', url: 'https://files.example/v1.json' },
				],
			}),
		]);

		const url = await registry.lookupMostRecentCompatibleProtocol('com.example.lookup2');
		expect(url.toString()).toBe('https://files.example/v5.json');
	});

	test('throws when no version of the protocol is compatible', async () => {
		const registry = await setup([
			protocolEntry({
				id: 'com.example.lookup3',
				manifestVersion: '99.0',
				older: [{ version: 1, manifestVersion: '98.0', url: 'https://files.example/v1.json' }],
			}),
		]);

		await expect(
			registry.lookupMostRecentCompatibleProtocol('com.example.lookup3'),
		).rejects.toThrow("Mettez à jour l'app pour installer ce protocole");
	});

	test('throws when the protocol is not in any registry', async () => {
		const registry = await setup([]);

		await expect(
			registry.lookupMostRecentCompatibleProtocol('com.example.unknown'),
		).rejects.toThrow('Protocol com.example.unknown not in registry');
	});
});

describe('listAllProtocols', () => {
	async function setup({
		local = [],
		registryProtocols = [],
		failRegistry = false,
	}: {
		local?: { id: string; name: string }[];
		registryProtocols?: RegistryProtocol[];
		failRegistry?: boolean;
	}) {
		const registry = await import('./registry.js');
		const urlA = freshRegistryURL('list');
		registry.addProtocolRegistry(urlA, { priority: Infinity });

		const db = await openDatabase();
		for (const p of local) {
			await db.put(
				'Protocol',
				Protocol.in.from({
					id: p.id,
					name: p.name,
					description: '',
					authors: [],
					metadata: [],
				}),
			);
		}

		const fail = async () => {
			throw new Error('network down');
		};

		mockFetch({
			...Object.fromEntries(
				DEFAULT_REGISTRY_URLS.map((u) => [
					u,
					failRegistry ? (fail as () => Promise<Response>) : () => json({ protocols: [] }) as Response,
				]),
			),
			[urlA]: failRegistry
				? (fail as () => Promise<Response>)
				: () => json({ protocols: registryProtocols }) as Response,
		});

		return { db, listAllProtocols: registry.listAllProtocols.bind(registry) };
	}

	test('lists installed protocols first, then suggested registry protocols', async () => {
		const { db, listAllProtocols } = await setup({
			local: [{ id: 'local.proto', name: 'Local' }],
			registryProtocols: [
				protocolEntry({ id: 'local.proto', name: 'Local (registry)' }),
				protocolEntry({ id: 'registry.proto', name: 'Registry' }),
				protocolEntry({ id: 'hidden.proto', name: 'Hidden', suggested: false }),
			],
		});

		const entries = await Array.fromAsync(listAllProtocols(db));
		// Filter out entries cached by other tests
		const ids = entries
			.filter((e) =>
				['local.proto', 'registry.proto', 'hidden.proto'].includes(e.protocol.id),
			)
			.map((e) => [e.protocol.id, e.installed]);

		expect(ids).toEqual([['local.proto', true], ['registry.proto', false]]);

		// Installed protocols are listed before registry protocols
		const localIndex = entries.findIndex((e) => e.protocol.id === 'local.proto');
		const registryIndex = entries.findIndex((e) => e.protocol.id === 'registry.proto');
		expect(localIndex).toBeLessThan(registryIndex);
	});

	test('marks registry protocols with an incompatible manifest version', async () => {
		const { db, listAllProtocols } = await setup({
			registryProtocols: [
				protocolEntry({ id: 'compatible.proto' }),
				protocolEntry({ id: 'incompatible.proto', manifestVersion: '99.0' }),
			],
		});

		const entries = await Array.fromAsync(listAllProtocols(db));

		const marked = entries
			.filter((e) =>
				['compatible.proto', 'incompatible.proto'].includes(e.protocol.id),
			)
			.toSorted((a, b) => a.protocol.id.localeCompare(b.protocol.id));

		expect(marked).toMatchObject([
			{ protocol: { id: 'compatible.proto' }, installed: false, compatible: true },
			{ protocol: { id: 'incompatible.proto' }, installed: false, compatible: false },
		]);
	});

	test('registry entries get their `source` set to the registry URL', async () => {
		const { db, listAllProtocols } = await setup({
			registryProtocols: [protocolEntry({ id: 'registry.proto' })],
		});

		const [entry] = await Array.fromAsync(listAllProtocols(db));

		expect(entry.protocol.source).toBe(
			'https://files.example/com.example.proto.cigaleprotocol.json',
		);
	});

	test('does not throw when every registry fails, still lists local protocols', async () => {
		const { db, listAllProtocols } = await setup({
			local: [{ id: 'local.proto', name: 'Local' }],
			failRegistry: true,
		});

		const entries = await Array.fromAsync(listAllProtocols(db));

		expect(entries).toContainEqual(
			expect.objectContaining({ protocol: expect.objectContaining({ id: 'local.proto' }), installed: true }),
		);
	});
});
