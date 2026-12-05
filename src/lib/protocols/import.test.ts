import { beforeEach, describe, expect, test, vi } from 'vitest';

import 'fake-indexeddb/auto';

import { openDatabase } from '../idb.svelte.js';

let counter = 0;
function freshRegistryURL(name: string) {
	return `https://registry-${name}-${counter++}.example/registry.json`;
}

function jsonResponse(url: string, body: unknown) {
	return {
		ok: true,
		status: 200,
		statusText: '',
		url,
		json: async () => body,
		text: async () => JSON.stringify(body),
	} as Response;
}

/** A fetch handler serving `content` like a static file server with range support */
function fileHandler(content: string) {
	const bytes = new TextEncoder().encode(content);
	return (init: RequestInit = {}) => {
		if (init.method === 'HEAD') {
			return {
				ok: true,
				status: 200,
				headers: new Headers({ 'Content-Length': String(bytes.length) }),
			} as Response;
		}

		const range = new Headers(init.headers).get('Range');
		const match = range?.match(/^bytes=(\d+)-(\d+)$/);

		if (match) {
			const start = Number.parseInt(match[1]);
			const end = Math.min(Number.parseInt(match[2]), bytes.length - 1);
			if (start >= bytes.length) {
				return { ok: false, status: 416, statusText: 'Range Not Satisfiable' } as Response;
			}
			return {
				ok: true,
				status: 206,
				statusText: 'Partial Content',
				arrayBuffer: async () => bytes.slice(start, end + 1).buffer,
			} as Response;
		}

		return {
			ok: true,
			status: 200,
			statusText: 'OK',
			text: async () => content,
		} as Response;
	};
}

function mockFetch(routes: Record<string, (init?: RequestInit) => Response>) {
	const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const url = input instanceof URL ? input.toString() : String(input);
		const route = routes[url];
		if (!route) throw new Error(`Unexpected fetch to ${url}`);
		return route(init);
	});
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

const noopProgress = async () => {};

function enumMetadata(over: Record<string, unknown> = {}) {
	return {
		type: 'enum',
		label: 'Species',
		description: '',
		required: false,
		mergeMethod: 'max',
		...over,
	};
}

function stringMetadata(over: Record<string, unknown> = {}) {
	return {
		type: 'string',
		label: 'Note',
		description: '',
		required: false,
		mergeMethod: 'none',
		...over,
	};
}

beforeEach(async () => {
	const db = await openDatabase();
	await db.clear('Protocol');
	await db.clear('Metadata');
	await db.clear('MetadataOption');
	vi.unstubAllGlobals();
});

describe('importProtocol', () => {
	test('imports a protocol, namespacing metadata and storing options separately', async () => {
		const { importProtocol } = await import('./import.js');
		const db = await openDatabase();

		const manifestUrl = 'https://files.example/com.test.proto.cigaleprotocol.json';
		mockFetch({
			[manifestUrl]: () =>
				jsonResponse(manifestUrl, {
					id: 'com.test.proto',
					name: 'Test protocol',
					description: 'A test protocol',
					authors: [],
					metadata: {
						species: enumMetadata({
							options: [
								{ key: 'one', label: 'One' },
								{ key: 'two', label: 'Two', extraKeys: ['alias'] },
							],
						}),
						note: stringMetadata(),
					},
					sessionMetadata: {
						date: stringMetadata({ label: 'Date' }),
					},
				}),
		});

		await importProtocol(db, manifestUrl, { onProgress: noopProgress });

		const protocol = await db.get('Protocol', 'com.test.proto');
		expect(protocol).toMatchObject({
			id: 'com.test.proto',
			name: 'Test protocol',
			// `metadata` includes the session metadata as well
			metadata: ['com.test.proto__species', 'com.test.proto__note', 'com.test.proto__date'],
			sessionMetadata: ['com.test.proto__date'],
		});

		const species = await db.get('Metadata', 'com.test.proto__species');
		expect(species).toMatchObject({
			id: 'com.test.proto__species',
			type: 'enum',
			label: 'Species',
		});
		if (!species || species.type !== 'enum')
			throw new Error('Expected the species metadata to be an enum');
		// Options are stored in their own table, not in the metadata definition
		expect('options' in species).toBe(false);

		const options = await db.getAll('MetadataOption');
		expect(options.map((o) => o.id).toSorted()).toEqual([
			'com.test.proto__species:one',
			'com.test.proto__species:two',
		]);

		const two = options.find((o) => o.id === 'com.test.proto__species:two');
		expect(two).toMatchObject({
			metadataId: 'com.test.proto__species',
			key: 'two',
			label: 'Two',
			namespacedLabel: 'com.test.proto__species:Two',
			namespacedExtraKeys: ['com.test.proto__species:alias'],
		});
	});

	test('keeps the manifest version and `usable` flag from the manifest', async () => {
		const { importProtocol } = await import('./import.js');
		const db = await openDatabase();

		const manifestUrl = 'https://files.example/com.test.base.cigaleprotocol.json';
		mockFetch({
			[manifestUrl]: () =>
				jsonResponse(manifestUrl, {
					id: 'com.test.base',
					name: 'Base protocol',
					description: 'A base protocol',
					authors: [],
					manifest: 'v1.0',
					usable: false,
					metadata: {},
				}),
		});

		await importProtocol(db, manifestUrl, { onProgress: noopProgress });

		const protocol = await db.get('Protocol', 'com.test.base');
		expect(protocol).toMatchObject({ manifest: 'v1.0', usable: false });
	});

	test('defaults `usable` to true when the manifest omits it', async () => {
		const { importProtocol } = await import('./import.js');
		const db = await openDatabase();

		const manifestUrl = 'https://files.example/com.test.default.cigaleprotocol.json';
		mockFetch({
			[manifestUrl]: () =>
				jsonResponse(manifestUrl, {
					id: 'com.test.default',
					name: 'Default protocol',
					description: 'A protocol without a usable flag',
					authors: [],
					manifest: 'v1.0',
					metadata: {},
				}),
		});

		await importProtocol(db, manifestUrl, { onProgress: noopProgress });

		const protocol = await db.get('Protocol', 'com.test.default');
		expect(protocol).toMatchObject({ usable: true });
	});

	test('stores manifests with fields that do not match the Protocol schema', async () => {
		const { importProtocol } = await import('./import.js');
		const db = await openDatabase();

		// Real-world protocols (e.g. springtails) carry `crop: { metadata }`,
		// which does not match the `Protocol` schema's `crop: { padding }`.
		// Importing must not re-validate the whole manifest and reject it.
		const manifestUrl = 'https://files.example/com.test.crop.cigaleprotocol.json';
		mockFetch({
			[manifestUrl]: () =>
				jsonResponse(manifestUrl, {
					id: 'com.test.crop',
					name: 'Crop protocol',
					description: 'A protocol with a non-schema crop field',
					authors: [],
					manifest: 'v1.0',
					crop: { metadata: 'crop' },
					metadata: {},
				}),
		});

		await importProtocol(db, manifestUrl, { onProgress: noopProgress });

		const protocol = await db.get('Protocol', 'com.test.crop');
		expect(protocol).toMatchObject({ usable: true, crop: { metadata: 'crop' } });
	});

	test('imports external enum options streamed from a remote file', async () => {
		const { importProtocol } = await import('./import.js');
		const db = await openDatabase();

		const optionsFile =
			[
				JSON.stringify({ count: 2 }),
				JSON.stringify({ key: 'three', label: 'Three' }),
				JSON.stringify({ key: 'four', label: 'Four' }),
			].join('\n') + '\n';

		const manifestUrl = 'https://files.example/com.test.ext.cigaleprotocol.json';
		mockFetch({
			[manifestUrl]: () =>
				jsonResponse(manifestUrl, {
					id: 'com.test.ext',
					name: 'External options',
					description: 'A protocol with external options',
					authors: [],
					metadata: {
						species: enumMetadata({
							options: [{ key: 'one', label: 'One' }],
							externalOptions: [
								{
									at: 'http://localhost:3000/options/species.jsonl',
									format: 'json-lines',
								},
							],
						}),
					},
				}),
			'http://localhost:3000/options/species.jsonl': fileHandler(optionsFile),
		});

		await importProtocol(db, manifestUrl, { onProgress: noopProgress });

		const options = await db.getAll('MetadataOption');
		expect(options.map((o) => o.id).toSorted()).toEqual([
			'com.test.ext__species:four',
			'com.test.ext__species:one',
			'com.test.ext__species:three',
		]);
	});

	test('skips external options that do not match the schema', async () => {
		const { importProtocol } = await import('./import.js');
		const db = await openDatabase();

		const optionsFile =
			[
				JSON.stringify({ count: 3 }),
				JSON.stringify({ key: 'good', label: 'Good' }),
				// Missing the required `label`
				JSON.stringify({ key: 'bad' }),
				JSON.stringify({ key: 'also-good', label: 'Also good' }),
			].join('\n') + '\n';

		const manifestUrl = 'https://files.example/com.test.bad.cigaleprotocol.json';
		mockFetch({
			[manifestUrl]: () =>
				jsonResponse(manifestUrl, {
					id: 'com.test.bad',
					name: 'Bad options',
					description: '',
					authors: [],
					metadata: {
						species: enumMetadata({
							externalOptions: [
								{
									at: 'http://localhost:3000/options/bad.jsonl',
									format: 'json-lines',
								},
							],
						}),
					},
				}),
			'http://localhost:3000/options/bad.jsonl': fileHandler(optionsFile),
		});

		await importProtocol(db, manifestUrl, { onProgress: noopProgress });

		const options = await db.getAll('MetadataOption');
		expect(options.map((o) => o.id).toSorted()).toEqual([
			'com.test.bad__species:also-good',
			'com.test.bad__species:good',
		]);
	});

	test('reports progress by phase, ending at 1', async () => {
		const { importProtocol } = await import('./import.js');
		const db = await openDatabase();

		const optionsFile =
			[JSON.stringify({ count: 1 }), JSON.stringify({ key: 'one', label: 'One' })].join(
				'\n'
			) + '\n';

		const manifestUrl = 'https://files.example/com.test.progress.cigaleprotocol.json';
		mockFetch({
			[manifestUrl]: () =>
				jsonResponse(manifestUrl, {
					id: 'com.test.progress',
					name: 'Progress',
					description: '',
					authors: [],
					metadata: {
						species: enumMetadata({
							externalOptions: [
								{
									at: 'http://localhost:3000/options/progress.jsonl',
									format: 'json-lines',
								},
							],
						}),
						note: stringMetadata(),
					},
				}),
			'http://localhost:3000/options/progress.jsonl': fileHandler(optionsFile),
		});

		const phases: string[] = [];
		const progresses: number[] = [];
		await importProtocol(db, manifestUrl, {
			onProgress: async (id, phase, done) => {
				expect(id).toBe(manifestUrl);
				phases.push(phase);
				progresses.push(done);
			},
		});

		// The global progress always stays in [0, 1]
		// (it may drop to 0 when a phase starts with an unknown total,
		// e.g. metadata-options before the options count is known)
		expect(progresses[0]).toBe(0);
		for (const p of progresses) {
			expect(p).toBeGreaterThanOrEqual(0);
			expect(p).toBeLessThanOrEqual(1);
		}

		// And it reaches 1 at the end
		expect(progresses.at(-1)).toBe(1);

		// All the expected phases were traversed, in order
		const expectedOrder = [
			'get-manifest',
			'check-imports',
			'metadata-options',
			'metadata',
			'resolve-imported-items',
			'protocol',
		];
		const seen = phases.filter((p, i) => phases[i - 1] !== p);
		expect(seen).toEqual(expectedOrder);
	});

	async function setupRegistry(entries: Record<string, { version: number; url: string }>) {
		const DEFAULT_REGISTRY_URLS: string[] = JSON.parse(
			import.meta.env.protocolRegistryUrls ?? '[]'
		);
		const registry = await import('./registry.js');
		const url = freshRegistryURL('deps');
		registry.addProtocolRegistry(url, { priority: Infinity });

		const routes: Record<string, (init?: RequestInit) => Response> = Object.fromEntries(
			DEFAULT_REGISTRY_URLS.map((u) => [u, () => jsonResponse(u, { protocols: [] })])
		);
		routes[url] = () =>
			jsonResponse(url, {
				protocols: Object.entries(entries).map(([id, { version, url: purl }]) => ({
					id,
					version,
					url: purl,
					name: id,
					manifestVersion: '1.0',
					older: [],
				})),
			});

		return routes;
	}

	test('auto-imports missing imported protocols from the registries', async () => {
		const { importProtocol } = await import('./import.js');
		const db = await openDatabase();

		const parentUrl = 'https://files.example/com.test.parent.cigaleprotocol.json';
		const childUrl = 'https://files.example/com.test.child.cigaleprotocol.json';

		const routes = await setupRegistry({
			'com.test.parent': { version: 1, url: parentUrl },
		});

		mockFetch({
			...routes,
			[parentUrl]: () =>
				jsonResponse(parentUrl, {
					id: 'com.test.parent',
					name: 'Parent',
					description: '',
					authors: [],
					metadata: {
						species: enumMetadata({ options: [{ key: 'x', label: 'X' }] }),
					},
					sessionMetadata: {
						note: stringMetadata(),
					},
				}),
			[childUrl]: () =>
				jsonResponse(childUrl, {
					id: 'com.test.child',
					name: 'Child',
					description: '',
					authors: [],
					imports: [
						{
							from: 'com.test.parent',
							metadata: ['species'],
							sessionMetadata: ['note'],
						},
					],
					metadata: {
						local: {
							type: 'boolean',
							label: 'Local',
							description: '',
							required: false,
							mergeMethod: 'none',
						},
					},
				}),
		});

		await importProtocol(db, childUrl, { onProgress: noopProgress });

		// Both protocols were imported
		expect(await db.get('Protocol', 'com.test.parent')).toMatchObject({
			id: 'com.test.parent',
		});
		const child = await db.get('Protocol', 'com.test.child');
		expect(child).toMatchObject({
			id: 'com.test.child',
			sessionMetadata: ['com.test.parent__note'],
			imports: [
				{ from: 'com.test.parent', metadata: ['species'], sessionMetadata: ['note'] },
			],
		});
		if (!child) throw new Error('Expected the child protocol to have been imported');
		// The child's metadata list contains its own metadata and the imported ones
		expect(new Set(child.metadata)).toEqual(
			new Set(['com.test.child__local', 'com.test.parent__species', 'com.test.parent__note'])
		);

		// The imported metadata and its options are in the database
		expect(await db.get('Metadata', 'com.test.parent__species')).toMatchObject({
			id: 'com.test.parent__species',
			type: 'enum',
		});
		expect(await db.get('MetadataOption', 'com.test.parent__species:x')).toMatchObject({
			id: 'com.test.parent__species:x',
		});
	});

	test('throws when an imported protocol is not in the database nor in any registry', async () => {
		const { importProtocol } = await import('./import.js');
		const db = await openDatabase();

		const childUrl = 'https://files.example/com.test.orphan.cigaleprotocol.json';

		const routes = await setupRegistry({});

		mockFetch({
			...routes,
			[childUrl]: () =>
				jsonResponse(childUrl, {
					id: 'com.test.orphan',
					name: 'Orphan',
					description: '',
					authors: [],
					imports: [{ from: 'com.test.unknown' }],
					metadata: {},
				}),
		});

		await expect(importProtocol(db, childUrl, { onProgress: noopProgress })).rejects.toThrow(
			'Protocol com.test.unknown not in registry'
		);
	});

	test('wraps errors with the protocol URL', async () => {
		const { importProtocol } = await import('./import.js');
		const db = await openDatabase();

		const manifestUrl = 'https://files.example/broken.cigaleprotocol.json';
		mockFetch({
			[manifestUrl]: () =>
				// Missing required `name`
				jsonResponse(manifestUrl, {
					id: 'com.test.broken',
					description: '',
					authors: [],
					metadata: {},
				}),
		});

		await expect(importProtocol(db, manifestUrl, { onProgress: noopProgress })).rejects.toThrow(
			`Could not import protocol ${manifestUrl}`
		);
	});
});
