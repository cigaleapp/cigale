import { ArkErrors } from 'arktype';
import { type } from 'arktype';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { JsonataExpression } from './schemas/expressions.js';
import { NetworkStreamedLines } from './schemas/network.js';
import { httpStreamLines, httpStreamProcessLines } from './http-streaming.js';

/**
 * A fetch mock that serves `content` like a static file server:
 * HEAD requests return the Content-Length, GET requests honour the Range
 * header and reply 206 with the slice (or 416 when past the end of file).
 */
function mockFileServer(
	content: string,
	{
		ignoreRanges = false,
		headStatus = 200,
	}: {
		/** Reply 200 with the whole file instead of 206 when a Range header is sent */
		ignoreRanges?: boolean;
		headStatus?: number;
	} = {}
) {
	const bytes = new TextEncoder().encode(content);
	const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
		if (init.method === 'HEAD') {
			return {
				ok: headStatus === 200,
				status: headStatus,
				headers: new Headers(
					headStatus === 200 ? { 'Content-Length': String(bytes.length) } : {}
				),
			} as Response;
		}

		const range = new Headers(init.headers).get('Range');

		if (range && !ignoreRanges) {
			const match = range.match(/^bytes=(\d+)-(\d+)$/);

			if (match) {
				const start = Number.parseInt(match[1]);
				const end = Math.min(Number.parseInt(match[2]), bytes.length - 1);

				if (start >= bytes.length) {
					return {
						ok: false,
						status: 416,
						statusText: 'Range Not Satisfiable',
					} as Response;
				}

				return {
					ok: true,
					status: 206,
					statusText: 'Partial Content',
					arrayBuffer: async () => bytes.slice(start, end + 1).buffer,
				} as Response;
			}
		}

		return {
			ok: true,
			status: 200,
			statusText: 'OK',
			text: async () => content,
		} as Response;
	});

	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

beforeEach(() => {
	vi.unstubAllGlobals();
});

describe('httpStreamLines', () => {
	test('streams a file in several range requests, splitting lines across chunks', async () => {
		const lines = ['first line', 'second line is longer', 'third', 'fourth line'];
		const content = lines.join('\n') + '\n';
		mockFileServer(content);

		const streamed = await Array.fromAsync(
			httpStreamLines('https://files.example/options.txt', { chunkSize: 10 })
		);

		expect(streamed.map((l) => l.text)).toEqual(lines);
		expect(streamed.map((l) => l.index)).toEqual([0, 1, 2, 3]);
	});

	test('reports the total size from the HEAD request and per-line byte sizes', async () => {
		const content = 'abc\ndef\nghi\n';
		mockFileServer(content);

		const streamed = await Array.fromAsync(
			httpStreamLines('https://files.example/options.txt', { chunkSize: 4 })
		);

		expect(content.length).toBe(12);
		for (const line of streamed) {
			expect(line.totalBytes).toBe(12);
			expect(line.byteSize).toBeGreaterThan(0);
		}

		// The sum of the byte sizes of all lines is the size of the file
		const sum = streamed.reduce((acc, l) => acc + (l.byteSize ?? 0), 0);
		expect(sum).toBe(content.length);
	});

	test('counts the bytes of skipped empty lines into the next line', async () => {
		const content = 'one\n\n\nthree\n';
		mockFileServer(content);

		const streamed = await Array.fromAsync(
			httpStreamLines('https://files.example/options.txt', { chunkSize: 4 })
		);

		expect(streamed.map((l) => l.text)).toEqual(['one', 'three']);
		expect(streamed.map((l) => l.index)).toEqual([0, 1]);

		const sum = streamed.reduce((acc, l) => acc + (l.byteSize ?? 0), 0);
		expect(sum).toBe(content.length);
	});

	test('emits the final line when the file does not end with a newline', async () => {
		mockFileServer('one\ntwo');

		const streamed = await Array.fromAsync(
			httpStreamLines('https://files.example/options.txt', { chunkSize: 3 })
		);

		expect(streamed.map((l) => l.text)).toEqual(['one', 'two']);
	});

	test('works when a chunk ends right in the middle of a line', async () => {
		mockFileServer('0123456789abcdefgh\n');

		const streamed = await Array.fromAsync(
			httpStreamLines('https://files.example/options.txt', { chunkSize: 5 })
		);

		expect(streamed.map((l) => l.text)).toEqual(['0123456789abcdefgh']);
	});

	test('does not require Content-Length on the HEAD request', async () => {
		mockFileServer('one\ntwo\n', { headStatus: 206 }); // no Content-Length header

		const streamed = await Array.fromAsync(
			httpStreamLines('https://files.example/options.txt', { chunkSize: 4 })
		);

		expect(streamed.map((l) => l.text)).toEqual(['one', 'two']);
		for (const line of streamed) {
			expect(line.totalBytes).toBeUndefined();
			expect(line.progressInFile).toBeUndefined();
		}
	});

	test('progressInFile is monotonically increasing', async () => {
		const content = 'alpha\nbravo\ncharlie\ndelta\n';
		mockFileServer(content);

		const streamed = await Array.fromAsync(
			httpStreamLines('https://files.example/options.txt', { chunkSize: 7 })
		);

		const progresses = streamed.map((l) => l.progressInFile ?? 0);
		expect(progresses[0]).toBe(0);
		for (let i = 1; i < progresses.length; i++) {
			expect(progresses[i]).toBeGreaterThan(progresses[i - 1]);
		}
		expect(progresses.at(-1)).toBeLessThan(1);
	});

	test('throws when the server does not support range requests and fallback is not enabled', async () => {
		mockFileServer('whatever', { ignoreRanges: true });

		await expect(
			Array.fromAsync(httpStreamLines('https://files.example/options.txt', { chunkSize: 4 }))
		).rejects.toThrow(/does not support range requests/);
	});

	test('falls back to a full request when the server ignores the Range header', async () => {
		mockFileServer('one\ntwo\nthree', { ignoreRanges: true });

		const streamed = await Array.fromAsync(
			httpStreamLines('https://files.example/options.txt', {
				chunkSize: 4,
				fallback: true,
			})
		);

		expect(streamed.map((l) => l.text)).toEqual(['one', 'two', 'three']);

		const sum = streamed.reduce((acc, l) => acc + (l.byteSize ?? 0), 0);
		expect(sum).toBe('one\ntwo\nthree'.length);
	});

	test('propagates errors from a failed full request in fallback mode', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_input: RequestInfo | URL, init: RequestInit = {}) => {
				if (init.method === 'HEAD') {
					return {
						ok: true,
						status: 200,
						headers: new Headers({ 'Content-Length': '10' }),
					} as Response;
				}
				return {
					ok: false,
					status: 500,
					statusText: 'Internal Server Error',
					text: async () => 'boom',
				} as Response;
			})
		);

		await expect(
			Array.fromAsync(
				httpStreamLines('https://files.example/options.txt', { fallback: true })
			)
		).rejects.toThrow('boom');
	});
});

describe('httpStreamProcessLines', () => {
	const Option = type({
		key: 'string',
		label: 'string',
	});

	test('parses csv-commas files, the first line being the header', async () => {
		mockFileServer('key,label\none,Un\ntwo,Deux\n');

		const lines = await Array.fromAsync(
			httpStreamProcessLines(Option, {
				at: 'https://files.example/options.csv',
				format: 'csv-commas',
			})
		);

		expect(lines.map((l) => l.parsed)).toEqual([
			{ key: 'one', label: 'Un' },
			{ key: 'two', label: 'Deux' },
		]);
		// The header line is not given to the consumer, indices start after it
		expect(lines.map((l) => l.index)).toEqual([1, 2]);
	});

	test('parses csv-semicolons files', async () => {
		mockFileServer('key;label\none;Un\ntwo;Deux\n');

		const lines = await Array.fromAsync(
			httpStreamProcessLines(Option, {
				at: 'https://files.example/options.csv',
				format: 'csv-semicolons',
			})
		);

		expect(lines.map((l) => l.parsed)).toEqual([
			{ key: 'one', label: 'Un' },
			{ key: 'two', label: 'Deux' },
		]);
	});

	test('skips empty lines in csv files', async () => {
		mockFileServer('key,label\none,Un\n\ntwo,Deux\n');

		const lines = await Array.fromAsync(
			httpStreamProcessLines(Option, {
				at: 'https://files.example/options.csv',
				format: 'csv-commas',
			})
		);

		expect(lines.map((l) => l.parsed?.key)).toEqual(['one', 'two']);
	});

	test('reports an error on lines that do not match the schema', async () => {
		mockFileServer('key,label\none,Un\nonlyonecell\n');

		const lines = await Array.fromAsync(
			httpStreamProcessLines(Option, {
				at: 'https://files.example/options.csv',
				format: 'csv-commas',
			})
		);

		expect(lines[0].parsed).toEqual({ key: 'one', label: 'Un' });
		expect(lines[1].parsed).toBeUndefined();
		expect(lines[1].error).toBeInstanceOf(Error);
		expect((lines[1].error as Error).message).toMatch(/label/);
		expect(lines[1].context?.object).toEqual({ key: 'onlyonecell' });
	});

	test('lets postprocess transform each line (txt format)', async () => {
		mockFileServer('andrena-cerata\nandrena-furfuracea\n');

		const lines = await Array.fromAsync(
			httpStreamProcessLines(Option, {
				at: 'https://files.example/options.txt',
				format: 'txt',
				postprocess: JsonataExpression(type({}), Option).assert(
					'{ "key": raw, "label": raw }'
				),
			})
		);

		expect(lines.map((l) => l.parsed)).toEqual([
			{ key: 'andrena-cerata', label: 'andrena-cerata' },
			{ key: 'andrena-furfuracea', label: 'andrena-furfuracea' },
		]);
	});

	test('parses json-lines files, reading the total count from the header line', async () => {
		mockFileServer(
			[
				JSON.stringify({ count: 2 }),
				JSON.stringify({ key: 'one', label: 'Un' }),
				JSON.stringify({ key: 'two', label: 'Deux' }),
			].join('\n')
		);

		const lines = await Array.fromAsync(
			httpStreamProcessLines(Option, {
				at: 'https://files.example/options.jsonl',
				format: 'json-lines',
				// totalCount is only available for json-lines
				postprocess: JsonataExpression(type({}), Option).assert(
					'{ "key": line.key, "label": line.label, "total": totalCount }'
				),
			})
		);

		expect(lines.map((l) => l.parsed)).toEqual([
			{ key: 'one', label: 'Un', total: 2 },
			{ key: 'two', label: 'Deux', total: 2 },
		]);
		// The header line does not count in the index
		expect(lines.map((l) => l.index)).toEqual([1, 2]);
	});

	test('postprocess can drop a line by returning undefined', async () => {
		mockFileServer('keep\ndrop\n');

		const lines = await Array.fromAsync(
			httpStreamProcessLines(Option.or('undefined'), {
				at: 'https://files.example/options.txt',
				format: 'txt',
				postprocess: JsonataExpression(type({}), Option.or('undefined')).assert(
					'raw = "keep" ? { "key": raw, "label": raw } : undefined'
				),
			})
		);

		expect(lines.map((l) => l.parsed)).toEqual([{ key: 'keep', label: 'keep' }, undefined]);
	});

	test('postprocess errors are reported on the line', async () => {
		mockFileServer('one\ntwo\n');

		const lines = await Array.fromAsync(
			httpStreamProcessLines(Option, {
				at: 'https://files.example/options.txt',
				format: 'txt',
				// Wrong argument count for $substring: parses fine, errors at evaluation
				postprocess: JsonataExpression(type({}), Option).assert('$substring("abc")'),
			})
		);

		expect(lines.every((l) => l.parsed === undefined)).toBe(true);
		expect(lines.every((l) => l.error !== undefined)).toBe(true);
	});

	test('validates the config against the NetworkStreamedLines schema', async () => {
		mockFileServer('key,label\n');

		// Not a valid URL: the fetch fails, so every line reports an error
		const lines = await Array.fromAsync(
			httpStreamProcessLines(Option, { at: 'not a url', format: 'csv-commas' })
		);
		expect(lines.every((l) => l.error !== undefined)).toBe(true);

		// @ts-expect-error testing an invalid config
		const result = NetworkStreamedLines(Option)({
			at: 'https://x.example/a.csv',
			format: 'tsv',
		});
		expect(result instanceof ArkErrors).toBe(true);
	});
});
