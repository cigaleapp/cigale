import type { Locator, Page } from '@playwright/test';
import type { FixturePaths } from '#e2e/filepaths.ts';
import type { NavigationTab } from '#e2e/utils/navigation.js';
import type { GalleryCardSpecifier } from '#e2e/utils/observations.js';
import type * as DB from '#lib/database.js';
import type { IDBDatabaseType } from '#lib/idb.svelte.js';
import type { RuntimeValue } from '#lib/schemas/metadata.js';
import type { Toast } from '#lib/toasts.svelte.js';

import { ms } from 'convert';

import {
	basePath,
	confirmDeletionModal,
	DontWait,
	galleryCard,
	getDatabaseRowByField,
	getDatabaseRowById,
	getSettings,
	getTab,
	goToTab,
	listTable,
	metadataSections,
	modal,
	safeJSONParse,
	setSettings,
	toast,
	waitForLoadingEnd,
	waitForRoute,
} from '#e2e/utils/index.js';

const springtailsProtocolId = 'io.github.cigaleapp.examples.springtails';

// type RemoveNamespace<Key extends `io.github.cigaleapp.examples.springtails__${string}`> =
// 	Key extends `io.github.cigaleapp.examples.springtails__${infer Rest}` ? Rest : never;

type RemoveSuffix<
	Suffix extends string,
	Subject extends `${string}${Suffix}`,
> = Subject extends `${infer S}${Suffix}` ? S : never;

type Autocomplete<Suggestions extends string> = Suggestions | (string & {});

export class AppFixture {
	constructor(private page: Page) {}

	get sidepanel(): Locator {
		return this.page.getByTestId('sidepanel');
	}

	get metadata(): ReturnType<typeof metadataSections> {
		return metadataSections(this.page);
	}

	get gallery() {
		const page = this.page;
		return {
			area: page.getByTestId('observations-area'),
			/** Get a gallery card in the observations area. Use null to get a locator for all cards */
			card: (specifier: GalleryCardSpecifier | null) => galleryCard(page, specifier),
			/** Get all cards in the observations area. */
			async *cards() {
				const cardsCount = await galleryCard(page, null).count();

				for (let i = 0; i < cardsCount; i++) {
					yield galleryCard(page, '#' + i);
				}
			},
			/** Add to selected cards. Previously selected cards remain selected */
			async selectMore(...specifiers: GalleryCardSpecifier[]) {
				await page.keyboard.down('ControlOrMeta');
				for (const specifier of specifiers) {
					await galleryCard(page, specifier).click();
				}
				await page.keyboard.up('ControlOrMeta');
			},
			async isSelected(specifier: GalleryCardSpecifier) {
				return (
					(await galleryCard(page, specifier).getAttribute('data-selected')) === 'true'
				);
			},
			/** Select cards. Clears any previous selection. Use continueSelecting to select without clearing */
			async select(...specifiers: GalleryCardSpecifier[]) {
				const [first, ...rest] = specifiers;
				await galleryCard(page, first).click();
				await this.selectMore(...rest);
			},
		};
	}

	async wait(duration: number | `${number}${'ms' | 's'}`): Promise<void> {
		await this.page.waitForTimeout(typeof duration === 'number' ? duration : ms(duration));
	}

	db = {
		ready: async (): Promise<void> => {
			await this.page.waitForFunction(() =>
				Boolean(window.devalue && window.DB && window.refreshDB)
			);
		},
		refresh: async (): Promise<void> => {
			await this.page.evaluate(async () => {
				window.refreshDB();
			});
		},
		list: async <T extends keyof IDBDatabaseType>(name: T) => {
			return this.page.evaluate(async (name) => window.DB.getAll(name), name);
		},
		get: async <T extends keyof IDBDatabaseType>(name: T, key: string) => {
			return getDatabaseRowById(this.page, name, key);
		},
		set: async <T extends keyof IDBDatabaseType>(
			name: T,
			object: IDBDatabaseType[T]['value']
		) => {
			return this.page.evaluate(async ({ name, object }) => window.DB.put(name, object), {
				name,
				object,
			});
		},
		modify: async <T extends keyof IDBDatabaseType>(
			name: T,
			key: string,
			mutator: (object: IDBDatabaseType[T]['value']) => void | Promise<void>
		) => {
			const object = await this.db.get(name, key);
			if (!object) throw new Error(`${name} ${key} not found in database`);
			await mutator(object);
			await this.db.set(name, object);
		},
		count: async (name: keyof IDBDatabaseType) => {
			return this.page.evaluate(async (name) => window.DB.count(name), name);
		},
		protocol: {
			byId: async (id: string) => getDatabaseRowById(this.page, 'Protocol', id),
			byName: async (name: string) =>
				getDatabaseRowByField(this.page, 'Protocol', 'name', name),
		},
		observation: {
			list: async () => listTable(this.page, 'Observation'),
			byId: async (id: string) => getDatabaseRowById(this.page, 'Observation', id),
			byLabel: async (label: string) =>
				getDatabaseRowByField(this.page, 'Observation', 'label', label),
		},
		image: {
			list: async () => listTable(this.page, 'Image'),
			byId: async (id: string) => getDatabaseRowById(this.page, 'Image', id),
			byFilename: async (fname: FixturePaths.Photos | (string & {})) =>
				getDatabaseRowByField(this.page, 'Image', 'filename', fname),
		},
		session: {
			list: async () => listTable(this.page, 'Session'),
			byId: async (id: string) => getDatabaseRowById(this.page, 'Session', id),
			byName: async (name: string) =>
				getDatabaseRowByField(this.page, 'Session', 'name', name),
		},
		metadata: {
			get: async (id: string) => getDatabaseRowById(this.page, 'Metadata', id),
			of: async ({
				session,
				image,
				imageId,
				observation: obs,
				protocolId,
			}: {
				/** The image's filename */
				image?: string | undefined;
				/** The image's ID */
				imageId?: string | undefined;
				/** The observation's label */
				observation?: string | undefined;
				/** The session's name */
				session?: string | undefined;
				/** Remove namespace from metadata id (keys of returned object). By default, removes namespaces from ALL protocols */
				protocolId?: string | null | undefined;
			}) => {
				let object:
					undefined | IDBDatabaseType['Image' | 'Observation' | 'Session']['value'];

				if (imageId) {
					object = await getDatabaseRowById(this.page, 'Image', imageId);
				} else if (image) {
					object = await getDatabaseRowByField(this.page, 'Image', 'filename', image);
				} else if (obs) {
					object = await getDatabaseRowByField(this.page, 'Observation', 'label', obs);
				} else if (session) {
					object = await getDatabaseRowByField(this.page, 'Session', 'name', session);
				} else {
					throw new Error(
						'At least one of image, observation or session must be provided'
					);
				}

				if (!object) {
					throw new Error(
						`Could not find database object for provided parameters: ${JSON.stringify({
							session,
							image,
							observation: obs,
							imageId,
						})}`
					);
				}

				const values =
					'metadataOverrides' in object ? object.metadataOverrides : object.metadata;

				return Object.fromEntries(
					Object.entries(values)
						.filter(([id]) => (protocolId ? id.startsWith(`${protocolId}__`) : true))
						.map(([id, { value, ...rest }]) => [
							id.replace(protocolId ? `${protocolId}__` : /^.+__/, ''),
							{ ...rest, rawValue: value, parsedValue: safeJSONParse(value) },
						])
				);
			},
			async values({
				image,
				imageId,
				observation,
				session,
				protocolId,
			}: {
				/** The image's filename */
				image?: Autocomplete<FixturePaths.Photos>;
				/** The image's ID */
				imageId?: string;
				/** The observation's label */
				observation?: Autocomplete<
					RemoveSuffix<'.CR2' | '.jpg' | '.jpeg' | '.png' | '.json', FixturePaths.Photos>
				>;
				/** The session's name */
				session?: string;
				/** Remove namespace from metadata id (keys of returned object). By default, removes from all protocols */
				protocolId?: string | null;
			}) {
				const vals = await this.of({
					image,
					imageId,
					observation,
					session,
					protocolId,
				});
				return Object.fromEntries(
					Object.entries(vals).map(([key, { parsedValue }]) => [key, parsedValue])
				);
			},
			set: async (
				/** The image/observation's ID  */
				subjectId: string,
				/** The metadata key. If not namespaced, it'll be namespaced to the lightweight protocol's id */
				key: string,
				/** The new value to set it as. Use null to remove the value  */
				value: null | RuntimeValue | { confidence: number; value?: RuntimeValue }
			) => {
				const original =
					(await getDatabaseRowById(this.page, 'Image', subjectId)) ??
					(await getDatabaseRowById(this.page, 'Observation', subjectId)) ??
					(await getDatabaseRowById(this.page, 'Session', subjectId));
				if (!original) {
					throw new Error(
						`Could not find image, observation or session with ID ${subjectId}`
					);
				}

				const isSession = 'protocol' in original;
				const isObservation = 'metadataOverrides' in original;
				const property = isObservation ? 'metadataOverrides' : 'metadata';
				const subjectType = isSession ? 'Session' : isObservation ? 'Observation' : 'Image';

				if (!key.includes('__')) {
					key = `${springtailsProtocolId}__${key}`;
				}

				if (value === null) {
					await this.page.evaluate(
						async ([subjectType, subjectId, property, key]) => {
							const subject = await window.DB.get(subjectType, subjectId);
							if (!subject) {
								throw new Error(
									`Could not find ${subjectType} with ID ${subjectId}`
								);
							}

							// @ts-expect-error type narrowing doesnt tie subject & property together
							delete subject[property][key];

							await window.DB.put(subjectType, subject);
						},
						[subjectType, subjectId, property, key] as const
					);
					return;
				}

				const newValue =
					typeof value === 'object' && 'value' in value
						? {
								confidence: value.confidence,
								value: JSON.stringify(value.value),
							}
						: typeof value === 'object' && 'confidence' in value
							? {
									confidence: value.confidence,
									value: original.metadata[key]?.value,
								}
							: { confidence: 1, value: JSON.stringify(value) };

				const updated: IDBDatabaseType['Image' | 'Observation']['value'] = {
					...original,
					[property]: {
						...original[property],
						[key]: {
							alternatives: [],
							confidences: { [newValue.value]: newValue.confidence },
							...newValue,
						},
					},
				};

				await this.page.evaluate(
					async ([subjectType, updated]) => {
						await window.DB.put(subjectType, updated);
					},
					[subjectType, updated] as const
				);
			},
		},
	};

	modals = {
		byKey: (key: `modal_${string}`) => modal(this.page, { key }),
		byTitle: (message: string) => modal(this.page, { title: message }),
		/**
		 * Confirms deletion if a deletion-confirm modal is open
		 * @param key
		 * @param type text to type before hitting confirm button
		 */
		confirmDeletion: async (key: `modal_${string}`, type?: string) =>
			confirmDeletionModal(this.page, { type, modalKey: key }),
	};

	toasts = {
		byMessage: (type: Toast<unknown>['type'] | null, message: string | RegExp) =>
			toast(this.page, message, { type: type ?? undefined }),
		byType: (type: Toast<unknown>['type']) => toast(this.page, null, { type }),
	};

	settings = {
		open: async (options?: Parameters<Locator['click']>[0]) =>
			this.page.getByTestId('app-nav').getByLabel('Réglages', { exact: true }).click(options),
		set: async (values: Partial<DB.Settings>) => setSettings({ page: this.page }, values),
		get: async <Key extends keyof DB.Settings>(...maybeKey: [] | [Key]) => {
			const settings = await getSettings({ page: this.page });
			const key = maybeKey[0];
			return key ? settings[key] : settings;
		},
	};

	tabs = {
		go: async (tab: NavigationTab, options?: Parameters<typeof goToTab>[2]) =>
			goToTab(this.page, tab, options),
		get: (tab: NavigationTab) => getTab(this.page, tab),
	};

	path = {
		wait: async (route: Parameters<typeof waitForRoute>[1]) => waitForRoute(this.page, route),
		go: async (path: import('$app/types').ResolvedPathname) => {
			await this.page.goto(basePath(path));
		},
	};

	loading = {
		wait: async (timeout?: number) => waitForLoadingEnd(this.page, timeout),
		waitIn: async (area: Locator, timeout?: number) => waitForLoadingEnd(area, timeout),
		/** Don't wait for loading text to appear, only wait for it to disappear */
		maybeWait: async (timeout?: number) =>
			waitForLoadingEnd(this.page, {
				begin: DontWait,
				...(timeout ? { finish: timeout } : {}),
			}),
	};
}

export async function app({ page }: { page: Page }, use: (fixture: AppFixture) => Promise<void>) {
	await use(new AppFixture(page));
}
