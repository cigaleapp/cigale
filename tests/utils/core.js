import { expect } from '@playwright/test';

// TODO: remove once we get on Node >=25
import 'urlpattern-polyfill';

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { ms } from 'convert';
import { XMLParser } from 'fast-xml-parser';
import { nanoid } from 'nanoid';

import { FixturePaths } from '../filepaths.js';

/**
 * @import { Page, Locator } from '@playwright/test'
 */

/**
 *
 * @param {Page} page
 * @param {string|RegExp|null} message null to not filter on the message
 * @param {object} options
 * @param {undefined | import('#lib/toasts.svelte').Toast<null>['type']} [options.type]
 */
export function toast(page, message, { type = undefined } = {}) {
	let loc = page.getByTestId('toasts-area');

	if (type) {
		loc = loc.locator(`[data-type=${type}]`);
	}

	if (message) {
		loc = loc.filter({
			hasText: message,
		});
	}

	return loc;
}

export const browserConsole = {
	/**
	 * Log messages to the browser console
	 * @param {import('@playwright/test').Page} page
	 * @param {...any} args
	 */
	async log(page, ...args) {
		await page.evaluate(
			// oxlint-disable-next-line no-console
			(args) => console.log(...args),
			args.map((arg) => (typeof arg === 'object' ? JSON.stringify(arg, null, 2) : arg))
		);
	},
};

/**
 * @param {Page} page
 * @param {import('@playwright/test').Locator} locator
 * @param {object} [options]
 * @param {number} [options.timeout]
 */
async function tooltipOf(page, locator, { timeout } = {}) {
	await browserConsole.log(page, `Looking for tooltip of locator:`, await locator.innerHTML());

	await expect(locator).toHaveAttribute('aria-describedby', /tippy-\d+/, {
		timeout: timeout ?? 1_000,
	});

	const tippyId = await locator.getAttribute('aria-describedby', timeout ? { timeout } : {});

	return page.locator(`#${tippyId}`);
}

/**
 * Hovers the locator, then asserts that it has a tooltip with content matching `content`.
 * Falls back to the element's data-tooltip-content attribute if the tooltip is not found.
 * @param {Page} page
 * @param {import('@playwright/test').Locator} locator
 * @param {string|RegExp} content
 * @param {object} [options]
 * @param {number} [options.timeout]
 */
export async function expectTooltipContent(page, locator, content, { timeout } = {}) {
	await locator.hover({
		force: true,
	});

	try {
		const tooltip = await tooltipOf(page, locator, { timeout });
		await expect(tooltip).toHaveText(content, timeout ? { timeout } : {});
	} catch {
		await expect(locator).toHaveAttribute(
			'data-tooltip-content',
			content,
			timeout ? { timeout } : {}
		);
	}

	return locator.getAttribute('data-tooltip-content');
}

/**
 * @template {any[]} Args
 * @template T
 * @typedef {T | ((...args: Args) => T) | ((...args: Args) => Promise<T>)} MaybeAsyncFunction
 */

/**
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').BrowserContext} context
 * @param {string | string[] | URLPattern | URLPattern[] | ((u: URL) => boolean)} url  string form is passed to new URLPattern(...)
 * @param {MaybeAsyncFunction<[import('@playwright/test').Route, URLPatternResult|undefined], {json:object}|{status?: number; headers?: Record<string,string>; body?:string|Buffer; path?:string}|{file: import('../filepaths.js').FixturePaths.Any }>} result
 */
export async function mockUrl(page, context, url, result) {
	if (Array.isArray(url)) {
		for (const u of url) {
			await mockUrl(page, context, u, result);
		}

		return;
	}

	if (typeof url === 'string') {
		return mockUrl(page, context, new URLPattern(url), result);
	}

	await Promise.all(
		// Context: service workers. Page: regular fetch() requests (for browsers that don't support service worker instrumentation)
		[context, page].map(async (target) =>
			target.route(url instanceof URLPattern ? (u) => url.test(u) : url, async (route) => {
				let match = url instanceof URLPattern ? url.exec(route.request().url()) : undefined;

				const response =
					typeof result === 'function' ? await result(route, match ?? undefined) : result;

				if ('file' in response) {
					return route.fulfill({
						...response,
						body: readFileSync(path.join(FixturePaths.root, response.file)),
					});
				}

				route.fulfill(response);
			})
		)
	);
}

/**
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').BrowserContext} context
 * @param {string} source
 * @param {{json: object} | {body: string | Buffer}} mockedResult
 */
export async function mockProtocolSourceURL(page, context, source, mockedResult) {
	await mockUrl(
		page,
		context,
		(u) => {
			u.searchParams.delete('v');
			return new URLPattern(
				source.replace('/cigaleapp/cigale/main/', '/cigaleapp/cigale/:branch/')
			).test(u);
		},
		mockedResult
	);
}

/**
 *
 * @param {Page} page
 * @param {string | {title: string} | {key: `modal_${string}`}} query providing a string is equivalent to providing {title: string}
 */
export function modal(page, query) {
	if (typeof query === 'string') {
		return modal(page, {
			title: query,
		});
	}

	if ('key' in query) {
		return page.locator(`dialog[data-key='${query.key}']`);
	}

	return page.getByRole('dialog').filter({
		visible: true,

		has: page.locator('header').getByRole('heading', {
			name: query.title,
			exact: true,
		}),
	});
}

/**
 * Expects an open deletion confirmation modal, and confirms deletion
 * @param {Page} page
 * @param {object} [opts]
 * @param {string} [opts.type] text to type before hitting confirm button
 * @param {string} [opts.title='Êtes-vous sûr·e?'] title of the modal
 * @param {`modal_${string}`} [opts.modalKey] data-key of the modal to target
 */
export async function confirmDeletionModal(
	page,
	{ type, title = 'Êtes-vous sûr·e?', modalKey } = {}
) {
	const deletionModal = modal(
		page,
		modalKey
			? {
					key: modalKey,
				}
			: {
					title,
				}
	);

	await expect(deletionModal).toBeVisible();

	if (type) {
		const textbox = deletionModal.getByRole('textbox');
		await textbox.fill(type);
		await textbox.blur();
	}

	await deletionModal
		.getByRole('button', {
			name: 'Oui, supprimer',
		})
		.click();
}

/**
 * @param {...string} parts
 */
export function makeRegexpUnion(...parts) {
	return new RegExp(
		parts
			.filter((t) => {
				if (!/^[\p{Letter} …]+$/u.test(t)) {
					throw new Error(
						`The part "${t}" contains special characters and cannot be used in a RegExp`
					);
				}

				return true;
			})
			.join('|')
	);
}

/**
 * ⚠️ **Needs a navigation before taking effect**
 * @param {Page} page
 * @param {object} values
 */
export async function defineNavigatorProperties(page, values) {
	if (Object.keys(values).length === 0) return;

	await page.addInitScript((values) => {
		const proto = Object.getPrototypeOf(navigator);

		for (const [key, value] of Object.entries(values)) {
			Object.defineProperty(proto, key, {
				value,
				writable: false,
			});
		}
	}, values);
}

/**
 *
 * @param {import('node:stream').Readable} stream
 * @returns
 */
async function readStreamToBuffer(stream) {
	return Buffer.concat(await Array.fromAsync(stream));
}

/**
 * Only one of json, text or buffer should be provided.
 * @typedef {object} ZipFileEntryCheck
 * @property {(text: string) => void | Promise<void>} [text] function to call with the text content of the file
 * @property {(buffer: Buffer) => void | Promise<void>} [buffer] function to call with the buffer content of the file
 * @property {(json: any) => void | Promise<void>} [json] function to call with the parsed JSON content of the file
 * @property {(xml: any) => void | Promise<void>} [xml] function to call with the parsed XML content of the file
 * @property {(tsv: string[][]) => void | Promise<void>} [tsv] function to call with the parsed TSV content of the file
 * @property {(entry: import('yauzl-promise').Entry) => void | Promise<void>} [entry] function to call with the zip entry itself
 */

/**
 * @template {string} Files
 * Matches the files present in a zip file against an expected list of file names, without regard for order.
 * @param {import('yauzl-promise').ZipFile} zip
 * @param {Array<RegExp|Files>} expectedFiles
 * @param {Partial<Record<Files, ZipFileEntryCheck>>} [checks] additional checks to perform for specific files
 */
export async function expectZipFiles(zip, expectedFiles, checks = {}) {
	const zipFiles = [];

	const xmlparser = new XMLParser({
		attributeNamePrefix: '$',
		ignoreAttributes: false,
	});

	for await (const file of zip) {
		zipFiles.push(file.filename);

		if (file.filename in checks) {
			// @ts-expect-error
			const { json, text, buffer, entry, xml, tsv } = checks[file.filename];

			const buf = await file.openReadStream().then(readStreamToBuffer);

			if (buffer) {
				await buffer(buf);
			} else if (text) {
				await text(buf.toString('utf-8'));
			} else if (json) {
				await json(JSON.parse(buf.toString('utf-8')));
			} else if (xml) {
				await xml(xmlparser.parse(buf));
			} else if (tsv) {
				const lines = buf.toString('utf-8').split('\n');
				const cells = lines.map((line) => line.split('\t'));
				await tsv(cells);
			}

			if (entry) {
				await entry(file);
			}
		}
	}

	expect(zipFiles).toHaveLength(expectedFiles.length);

	for (const expectedFile of expectedFiles) {
		expect(zipFiles).toContainEqual(
			expectedFile instanceof RegExp ? expect.stringMatching(expectedFile) : expectedFile
		);
	}
}

/**
 * @template {object} T
 * @param {T} subject
 * @returns { { [K in keyof T]-?: [K, T[K]] }[keyof T][] }
 */
export function entries(subject) {
	// @ts-expect-error
	return Object.entries(subject);
}

/**
 * @param {string} message
 * @returns {never}
 */
export function throwError(message) {
	throw new Error(message);
}

/**
 * @template T
 * @template {1 | 2 | 3 | 4} Size
 * @typedef {Size extends 1 ? [T] : Size extends 2 ? [T, T] : Size extends 3 ? [T, T, T] : Size extends 4 ? [T, T, T, T] : never} Tuple
 */

/**
 * @template T
 * @template {Array<1 | 2 | 3 | 4>} Sizes
 * @param {Tuple<T, 1|2|3|4>} tuple
 * @param {Sizes} sizes
 * @returns {tuple is Tuple<T, Sizes[number]>}
 */
function tupleSizeIs(tuple, ...sizes) {
	return sizes.some((size) => tuple.length === size);
}

/**
 * Opens a dropdown and chooses an item by its name
 * @param {Page} page
 * @param {Locator} trigger locator or test id
 * @param {Tuple<string | RegExp, 1 | 2 | 3 | 4>} option [option name] or [group label, option name] or [group label, option name that opens a submenu, submenu option name] or [group label, option name that opens a submenu, submenu group name, submenu option name]
 */
export async function chooseInDropdown(page, trigger, ...option) {
	await clickInDropdown(page, trigger, ...option);
	await page.keyboard.press('Escape'); // Close the dropdown after selection
}

/**
 * Opens a dropdown and clicks on an item by its name. Just like {@link chooseInDropdown}, but doesn't close the dropdown after selection.
 * @param {Page} page
 * @param {Locator} trigger locator or test id
 * @param {Tuple<string | RegExp, 1 | 2 | 3 | 4>} option [option name] or [group label, option name] or [group label, option name that opens a submenu, submenu option name] or [group label, option name that opens a submenu, submenu group name, submenu option name]
 */
export async function clickInDropdown(page, trigger, ...option) {
	while (!(await trigger.getAttribute('aria-controls'))) {
		await trigger.click({ force: true });
	}

	await expect(trigger).toHaveAttribute('aria-controls');

	const options = await trigger
		.getAttribute('aria-controls')
		.then((id) => page.locator(`#${id}`));

	// We have a submenu, find the first option and hover over it
	if (tupleSizeIs(option, 3, 4)) {
		const [group, item, ...submenuOption] = option;

		const submenuTrigger = locateOption(options, group, item);

		// Hover over the first option
		await submenuTrigger.hover();

		try {
			await expect(submenuTrigger).toHaveAttribute('aria-controls');
		} catch {
			// Sometimes hovering doesn't work: click the submenu trigger in that case
			await submenuTrigger.click();
			await expect(submenuTrigger).toHaveAttribute('aria-controls');
		}

		// Find the submenu
		const submenu = await submenuTrigger
			.getAttribute('aria-controls')
			.then((id) => page.locator(`#${id}`));

		// Click its option
		await locateOption(submenu, ...submenuOption).click();
	} else {
		await locateOption(options, ...option).click();
	}

	/**
	 * @param {Locator} options
	 * @param {Tuple<string | RegExp, 1 | 2>} query
	 */
	function locateOption(options, ...query) {
		const [locator, sublocator] = query;

		if (sublocator) {
			const group = options.getByRole('group', { name: locator });

			return group
				.getByRole('menuitem', { name: sublocator })
				.or(group.getByRole('menuitemcheckbox', { name: sublocator }))
				.or(group.getByRole('menuitemradio', { name: sublocator }));
		}

		return options
			.getByRole('menuitemcheckbox', { name: locator })
			.or(options.getByRole('menuitemradio', { name: locator }))
			.or(options.getByRole('menuitem', { name: locator }));
	}
}

/**
 * Clicks the trigger, wait for a filechooser even and sets the files.
 * Filepaths are relative to {@link FixturePaths.root}
 * @param {Locator} trigger
 * @param {Array<(string & {}) | FixturePaths.Any> | File[]} files
 */
export async function pickFiles(trigger, ...files) {
	const filepicker = trigger.page().waitForEvent('filechooser');
	await trigger.click();
	const picker = await filepicker;

	const fileobjects = files.filter((f) => f instanceof File);
	const filenames = files.filter((f) => typeof f === 'string');

	if (filenames.length > 0) {
		await picker.setFiles(filenames.map((f) => `${FixturePaths.root}/${f}`));
	} else {
		await picker.setFiles(
			await Promise.all(
				fileobjects.map(async (f) => ({
					name: f.name,
					mimeType: f.type,
					buffer: Buffer.from(await f.arrayBuffer()),
				}))
			)
		);
	}
}

/**
 * @param {Page} page
 * @param {() => Promise<undefined>} trigger
 */
export async function waitForDownload(page, trigger) {
	const event = page.waitForEvent('download');
	const early = await Promise.race([event, trigger()]);
	return early || (await event);
}

/**
 *
 * @param {Locator} button
 * @param {string} [extension=""] including the dot
 * @param {() => Promise<undefined>} [after] things to run after the button was clicked but before the download event occurs
 */
export async function waitAndSaveDownload(button, extension = '', after) {
	const download = await waitForDownload(button.page(), async () => {
		await button.click();
		await after?.();
	});

	const path = `tests/results/${nanoid()}${extension}`;
	await download.saveAs(path);
	return path;
}

/**
 * Like Locator.scrollIntoView, but works on virtualized lists, by repeatedly scrolling for a small amount and checking if the locator exists with a very short timeout
 * @param {Locator} locator
 * @param {"up" | "down"} [direction] down by default
 */
export async function scrollIntoViewVirtualized(locator, direction = 'down') {
	const page = locator.page();
	const deltaY = { up: -50, down: 50 }[direction];
	let currentY = 0;
	const maxY = deltaY * 1_000;

	while (!(await locator.isVisible({ timeout: ms('100ms') }))) {
		await page.mouse.wheel(0, deltaY);
		currentY += deltaY;

		if (Math.abs(currentY) > Math.abs(maxY)) {
			await expect(locator).toBeVisible();
		}
	}
}

/**
 * See {@link scrollIntoViewVirtualized}. Calls .click() on the element when found
 * @param {Locator} locator
 * @param {object} [options]
 * @param {"down" | "up"} [options.scroll] direction to scroll. Defaults to "down"
 * @param {boolean} [options.force] option passed to Locator#click()
 */
export async function scrollAndClick(locator, { scroll = 'down', force = false } = {}) {
	await scrollIntoViewVirtualized(locator, scroll);
	await locator.click({ force });
}

/**
 * Always has slashes
 * @template {AllowedPath} Path
 * @template {FixturePaths.Any} [AllowedPath=FixturePaths.Any]
 * @param {Path} pathname
 * @returns {FixturePaths.Absolute<Path>}
 */
export function absoluteFixturePath(pathname) {
	return `${FixturePaths.root}/${pathname}`;
}

/**
 * @template {FixturePaths.Any} Path
 * @param {Path} pathname
 * @returns {string}
 */
export function absoluteFixtureFilepath(pathname) {
	return path.join(path.resolve(import.meta.dirname), '../..', FixturePaths.root, pathname);
}

/**
 * @param {FixturePaths.Any} pathname
 */
export function fixtureExists(pathname) {
	return existsSync(absoluteFixtureFilepath(pathname));
}

/**
 * @param {string} raw
 */
export function safeJSONParse(raw) {
	try {
		return JSON.parse(raw);
	} catch {
		return undefined;
	}
}
