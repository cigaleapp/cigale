import { mkdir, rm } from 'node:fs/promises';
import type { PlaywrightWorkerArgs, TestInfo } from '@playwright/test';
import type { PredownloadedModel } from '#e2e/utils/index.js';

import { test as _test } from '@playwright/test';
import { ms } from 'convert';

import { parseNavigatorDefineAnnotations } from '#e2e/annotations.js';
import { type AllFixtures } from '#e2e/fixtures.ts';
import {
	defineNavigatorProperties,
	dumpDatabase,
	loadPredownloadedModels,
	mockPredownloadedModels,
} from '#e2e/utils/index.js';
import { mockOPFSOnWebWorkers, restoreOPFSState } from '#e2e/utils/opfs.ts';

let preloadedModels: PredownloadedModel[] = [];

export async function forEachTest(
	{ page, context, browserName, app, opfsState, permissions, baseURL }: AllFixtures,
	use: () => Promise<void>,
	info: TestInfo
) {
	if (!baseURL) throw new Error('baseURL not set, set it in playwright config');

	if (browserName === 'chromium') {
		await context.grantPermissions([...(permissions ?? []), 'local-network-access'], {
			origin: new URL(baseURL).origin,
		});
	}

	if (opfsState) {
		await restoreOPFSState(page, opfsState);
	}

	await context.route('**/*', async (route) => {
		const request = route.request();
		if (request.resourceType() !== 'document') {
			return route.fallback();
		}

		const url = new URL(request.url());
		const isLocalhost =
			url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1';
		if (!isLocalhost) {
			return route.fallback();
		}

		const response = await route.fetch();
		const headers = {
			...response.headers(),
			'Document-Policy': 'js-profiling',
		};

		await route.fulfill({ response, headers });
	});

	if (process.env.DEBUG_WORKERS) {
		let wwcount = 0;
		page.on('worker', (worker) => {
			console.debug(`Created WebWorker n°${wwcount + 1} with ${worker.url()}`);
			wwcount++;

			worker.on('close', () => {
				console.debug(`Closing WebWorker n°${wwcount}`);
				wwcount--;
			});
		});
	}

	await rm('./tests/results', { recursive: true, force: true });
	await mkdir('./tests/results', { recursive: true });

	await mockPredownloadedModels(page, context, preloadedModels);

	await defineNavigatorProperties(page, parseNavigatorDefineAnnotations(info.annotations));

	if (
		info.tags.includes('@webkit-no-parallelization') &&
		context.browser()?.browserType().name() === 'webkit'
	) {
		await defineNavigatorProperties(page, { hardwareConcurrency: 1 });
	}

	const deviceMemory = info.annotations.find((a) => a.type === 'deviceMemory')?.description;
	if (deviceMemory) {
		await defineNavigatorProperties(page, { deviceMemory: Number.parseInt(deviceMemory) });
	}

	const interval = setInterval(() => {
		// Fail test immediately if webServer has gone down
		page.evaluate(async (baseURL) => {
			fetch(baseURL, { method: 'HEAD' }).then(async (r) => {
				if (!r.ok) throw new Error(await r.text().catch(() => '(no body)'));
			});
		}, baseURL).catch((err) => {
			_test.abort(`Web server does not respond: ${err}`);
		});
	}, ms('10s'));

	try {
		if (!info.tags.includes('@blank')) {
			await page.goto('./');
			await mockOPFSOnWebWorkers(page);
			await app.db.ready();
		}

		await use();
	} finally {
		clearInterval(interval);
	}

	if (info.status !== info.expectedStatus) {
		info.attach('database snapshot', {
			contentType: 'application/x-devalue',
			body: await dumpDatabase(page),
		});

		info.attach('metadata errors', {
			contentType: 'application/json',
			body: JSON.stringify(
				Object.fromEntries(
					await Promise.all([app.db.list('Image'), app.db.list('Observation')]).then(
						([images, observations]) =>
							[...images, ...observations]
								.filter((i) => Object.keys(i.metadataErrors ?? {}).length > 0)
								.map(({ id, metadataErrors }) => [id, metadataErrors])
					)
				),
				null,
				2
			),
		});

		info.attach('UI state', {
			contentType: 'application/json',
			body: await page.evaluate(() =>
				JSON.stringify(window.uiState?.snapshot() ?? null, null, 2)
			),
		});
	}
}

// oxlint-disable-next-line no-empty-pattern required by playwright
export async function forEachWorker({}: PlaywrightWorkerArgs, use: () => Promise<void>) {
	preloadedModels = await loadPredownloadedModels();
	await use();
}
