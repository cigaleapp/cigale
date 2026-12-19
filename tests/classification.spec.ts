import type { AppFixture } from './fixtures/app.js';
import type { Page } from '@playwright/test';

import { ms } from 'convert';

import { issue, pr } from './annotations.js';
import { assert, expect, test, testBasic } from './fixtures.js';
import {
	chooseFirstSession,
	imagesByName,
	importPhotos,
	newSession,
	observationsByLabel,
	scrollAndClick,
	scrollIntoViewVirtualized,
	setInferenceModels,
} from './utils/index.js';
import { controlOrMeta } from './utils/keyboard.js';

const SPRINGTAILS_PROTOCOL_ID = 'io.github.cigaleapp.base.springtails';

const SPECIES_NAME_TO_COLXR_ID = {
	'Entomobrya muscorum': '6FF55',
	'Allacma fusca': '65VFB',
	'Dicyrtomina saundersi': '6CSXH',
} as const;

test('allows cancelling classification of an observation', issue(430), async ({ page, app }) => {
	await newSession(page);
	await app.tabs.go('import');
	await importPhotos({ page }, 'lil-fella.jpeg');
	await assert(app.gallery.card(0)).not.toHaveText(/Analyse…|En attente/, {
		timeout: ms('10s'),
	});
	await app.tabs.go('crop');
	await app.loading.wait();
	await app.tabs.go('classify');
	await assert(app.gallery.card(0)).toHaveText(/Analyse…|En attente/, {
		timeout: ms('10s'),
	});
	await app.wait('1s');
	await app.gallery.card(0).getByRole('button', { name: 'Supprimer' }).click();
	await assert(app.gallery.card(0)).not.toBeVisible({
		timeout: ms('1s'),
	});
	assert(await app.db.observation.byLabel('lil-fella')).toBeUndefined();
});

test.describe('full-screen classification view', pr(1071), () => {
	test.use({
		storageState: 'tests/fixtures/storage-states/basic.json',
		opfsState: 'tests/fixtures/opfs-states/basic.json',
	});

	test.beforeEach(async ({ page, app }) => {
		await page.setViewportSize({ width: 1280, height: 800 });

		await page.evaluate(async () => {
			// https://www.gbif.org/taxon/6CSXH
			const option = await window.DB.get(
				'MetadataOption',
				`io.github.cigaleapp.base.springtails__species:6CSXH`
			);

			window.DB.put('MetadataOption', {
				...option!,
				description:
					"A test description to test stuff out woooo here's some **markdown**. I hope you get rendered into a <strong> HTML tag buddy! See you soon in a expect() call down there :p",
			});
		});

		await chooseFirstSession(page);
		await setInferenceModels(page, {
			classify: 'Aucune inférence',
			crop: 'Aucune inférence',
		});

		await app.tabs.go('classify');

		const lilFella = await app.db.observation.byLabel('lil-fella');
		if (!lilFella) throw new Error('Missing lil-fella observation in database dump');

		// Set shoot_date for every image to ensure deterministic ordering, as some tests rely on it.
		// Make sure that cyan is sorted before leaf
		const { leaf, cyan } = await imagesByName(app);
		await app.db.metadata.set(leaf.id, 'shoot_date', '2023-01-02T12:00:00Z');
		await app.db.metadata.set(cyan.id, 'shoot_date', '2023-01-03T12:00:00Z');
		await app.db.refresh();

		await app.gallery.card('lil-fella').dblclick();
		await app.path.wait(`/o/${lilFella.id}/classify/suggestions/`);
	});

	for (const switchLayout of [false, true]) {
		test.describe(`with the ${switchLayout ? 'other' : 'default'} layout`, () => {
			if (switchLayout) {
				test.beforeEach(async ({ page }) => {
					await page.getByTestId('layout-switcher').getByRole('button').click();
				});
			}

			test('displays the correct information', async ({ page, app }) => {
				const lilFella = await app.db.observation.byLabel('lil-fella');
				if (!lilFella) throw new Error('Missing lil-fella observation in database dump');

				const panel = page.getByTestId('panel');
				const option = panel.getByTestId('focused-option');

				await expect(
					page
						.getByTestId('fullscreen-header')
						.getByRole('heading', { level: 1, name: lilFella.label, exact: true })
				).toBeVisible();

				await expect(option.getByRole('combobox')).toHaveValue('Dicyrtomina saundersi');
				await expect(option.getByTestId('current')).toHaveText(/25%\s*$/);

				const prev = option.getByRole('button', { name: 'Option précédente' });
				const next = option.getByRole('button', { name: 'Option suivante' });

				await expect(prev).toBeDisabled();
				await expect(next).not.toBeDisabled();

				await expect(next).toHaveTooltip(
					// [A-Z] is the keybind hint
					/^\s*Entomobrya muscorum [A-Z]\s*$/
				);
				await expect(next).toHaveText(/\s*(Suivante )?\s*22%\s*/);

				await expect(page.getByTestId('cascades')).toMatchAriaSnapshot(`
				  - img
				  - text: Métadonnées associées
				  - table:
				    - rowgroup:
				      - row "Règne Animalia":
				        - cell "Règne"
				        - cell "Animalia"
				      - row "Phylum Arthropoda":
				        - cell "Phylum"
				        - cell "Arthropoda"
				      - row "Classe Collembola":
				        - cell "Classe"
				        - cell "Collembola"
				      - row "Ordre Symphypleona":
				        - cell "Ordre"
				        - cell "Symphypleona"
				      - row "Famille Dicyrtomidae":
				        - cell "Famille"
				        - cell "Dicyrtomidae"
				      - row "Genre Dicyrtomina":
				        - cell "Genre"
				        - cell "Dicyrtomina"
				`);
				await expect(page.getByTestId('synonyms')).toMatchAriaSnapshot(`
				  - img
				  - text: Synonymes
				  - list:
				    - listitem: Papirius saundersii
				`);
				await expect(page.getByTestId('description')).toMatchAriaSnapshot(`
				  - img
				  - text: Description
				  - paragraph:
				    - text: A test description to test stuff out woooo here's some
				    - strong: markdown
				    - text: . I hope you get rendered into a
				    - strong: HTML tag buddy! See you soon in a expect() call down there :p
				  - strong
				  - link "En savoir plus gbif.org":
				    - /url: https://gbif.org/taxon/6CSXH
				    - img
				    - text: ""
				    - code: gbif.org
				`);
			});

			test.describe('can change the selected option', () => {
				async function assertValueInDB(
					app: AppFixture,
					expectedLabel: keyof typeof SPECIES_NAME_TO_COLXR_ID,
					/** between 0 and 100 */
					confidencePercentage: number
				) {
					const { species } = await app.db.metadata.values({
						protocolId: SPRINGTAILS_PROTOCOL_ID,
						observation: 'lil-fella',
					});

					expect(species).toBe(SPECIES_NAME_TO_COLXR_ID[expectedLabel]);

					const confidence = (await app.db.observation.byLabel('lil-fella'))
						?.metadataOverrides[`io.github.cigaleapp.base.springtails__species`]
						?.confidence;

					if (confidence === undefined)
						throw new Error('Missing confidence value in database');

					expect(confidence).toBeCloseTo(confidencePercentage / 100);
				}

				test('using the combobox', async ({ page, app }) => {
					const [{ id }] = await app.db.session.list();
					await app.db.modify('Session', id, (session) => {
						session.fullscreenClassifier ??= { layout: 'top-bottom' };
						session.fullscreenClassifier.layout = 'top-bottom';
					});

					const combobox = page
						.getByTestId('panel')
						.getByTestId('focused-option')
						.getByRole('combobox');

					await combobox.fill('Allacma fu');
					// Wait for search
					await app.wait('3s');
					await page
						.getByTestId('metadata-combobox-viewport')
						.getByRole('option')
						.first()
						.click();

					await expect(combobox).toHaveValue('Allacma fusca');
					await assertValueInDB(app, 'Allacma fusca', 12);
				});

				test('using the next/previous buttons', async ({ page, app }) => {
					const option = page.getByTestId('panel').getByTestId('focused-option');
					const next = option.getByRole('button', { name: 'Option suivante' });
					const prev = option.getByRole('button', { name: 'Option précédente' });

					await next.click();
					await expect(option.getByRole('combobox')).toHaveValue('Entomobrya muscorum');
					await assertValueInDB(app, 'Entomobrya muscorum', 22);

					await next.click();
					await expect(option.getByRole('combobox')).toHaveValue('Allacma fusca');
					await assertValueInDB(app, 'Allacma fusca', 12);

					await prev.click();
					await expect(option.getByRole('combobox')).toHaveValue('Entomobrya muscorum');
					await assertValueInDB(app, 'Entomobrya muscorum', 22);
				});
			});

			test('can go to the crop view and back', async ({ page, app }) => {
				const url = page.url();

				await page.getByRole('tab', { name: 'Recadrer' }).click();

				await app.path.wait('/(app)/(sidepanel)/o/[observation]/crop/[image]');

				await expect(page).toHaveTitle(/^Recadrer lil-fella.jpeg · /);

				await page.getByRole('tab', { name: 'Suggestions' }).click();

				await app.path.wait('/(app)/(sidepanel)/o/[observation]/classify/suggestions');
				await expect(page).toHaveURL(url);
			});

			test.describe('can exit out to the classification tab', () => {
				test('with the button', async ({ page, app }) => {
					await page
						.getByTestId('fullscreen-header')
						.getByRole('button', { name: 'Retour' })
						.click();

					await app.path.wait('/classify/');
				});

				test('with the keyboard', async ({ page, app }) => {
					await page.keyboard.press('Escape');
					await app.path.wait('/classify/');
				});
			});

			test('can navigate to other images', async ({ page }) => {
				const title = page
					.getByTestId('fullscreen-header')
					.getByRole('heading', { level: 1 })
					.first();
				const selectedOption = page
					.getByTestId('panel')
					.getByTestId('focused-option')
					.getByTestId('current');

				await expect(title).toHaveAccessibleName('lil-fella');
				await expect(selectedOption).toHaveText('25%');
				await expect(selectedOption.getByRole('combobox')).toHaveValue(
					'Dicyrtomina saundersi'
				);

				// Observations are sorted by name ascending: cyan, leaf, lil-fella, with-exif-gps.
				// lil-fella is at position 3 of 4.
				await page.keyboard.press(controlOrMeta(page, 'ArrowRight'));
				await expect(title).toHaveAccessibleName('with-exif-gps');
				await expect(selectedOption).toHaveText('--%');

				await page.keyboard.press(controlOrMeta(page, 'ArrowLeft'));
				await expect(title).toHaveAccessibleName('lil-fella');
				await expect(selectedOption).toHaveText('25%');
				await expect(selectedOption.getByRole('combobox')).toHaveValue(
					'Dicyrtomina saundersi'
				);

				await page.keyboard.press(controlOrMeta(page, 'ArrowLeft'));
				await expect(title).toHaveAccessibleName('leaf');
				await expect(selectedOption).toHaveText('26%');
				await expect(selectedOption.getByRole('combobox')).toHaveValue('Orchesella cincta');

				await page.keyboard.press(controlOrMeta(page, 'ArrowLeft'));
				await expect(title).toHaveAccessibleName('cyan');
				await expect(selectedOption).toHaveText('18%');
				await expect(selectedOption.getByRole('combobox')).toHaveValue('Allacma fusca');

				await page.keyboard.press(controlOrMeta(page, 'ArrowRight'));
				await expect(title).toHaveAccessibleName('leaf');
				await expect(selectedOption).toHaveText('26%');
				await expect(selectedOption.getByRole('combobox')).toHaveValue('Orchesella cincta');
			});
		});
	}

	test('classification confirmation', async ({ page, app }) => {
		// eslint-disable-next-line prefer-const
		let { leaf, lilFella, cyan, withExifGps } = await observationsByLabel(app);

		async function assertDatabaseConfirmedStatus(observationId: string, confirmed: boolean) {
			const observation = await app.db.observation.byId(observationId);
			if (!observation) throw new Error(`Missing observation ${observationId} in database`);

			const metadata = observation.metadataOverrides[`${SPRINGTAILS_PROTOCOL_ID}__species`];

			if (confirmed) {
				expect(metadata).toHaveProperty('confirmed', true);
			} else {
				// allow either a confirmed=false or no confirmed property at all
				// TODO: a custom matcher to make the error more readable
				expect(metadata?.confirmed ?? false).toBe(false);
			}
		}

		// Switch to horizontal layout for window size reasons
		await page.getByTestId('layout-switcher').getByRole('button').click();

		// Observations are sorted by name ascending: cyan (1), leaf (2), lil-fella (3), with-exif-gps (4).
		// We start on lil-fella (position 3).

		// Initially

		await expect(
			page.getByRole('progressbar', { name: 'Observations classifiées: 75%' })
		).toBeVisible();
		await expect(
			page.getByRole('progressbar', { name: 'Classifications confirmées: 0%' })
		).toBeVisible();
		await assertDatabaseConfirmedStatus(lilFella.id, false);

		// Navigate back to the first observation (cyan)

		await page.keyboard.press(controlOrMeta(page, 'ArrowLeft'));
		await app.path.wait(`/o/${leaf.id}/classify/suggestions/`);
		await page.keyboard.press(controlOrMeta(page, 'ArrowLeft'));
		await app.path.wait(`/o/${cyan.id}/classify/suggestions/`);

		// Confirming cyan

		await page.keyboard.press(controlOrMeta(page, 'ArrowUp'));

		await expect(
			page.getByRole('progressbar', { name: 'Observations classifiées: 75%' })
		).toBeVisible();
		await expect(
			page.getByRole('progressbar', { name: 'Classifications confirmées: 25%' })
		).toBeVisible();
		await assertDatabaseConfirmedStatus(cyan.id, true);

		// Confirming leaf

		await page.keyboard.press(controlOrMeta(page, 'ArrowRight'));
		await app.path.wait(`/o/${leaf.id}/classify/suggestions/`);

		await page.keyboard.press(controlOrMeta(page, 'ArrowUp'));

		await expect(
			page.getByRole('progressbar', { name: 'Observations classifiées: 75%' })
		).toBeVisible();
		await expect(
			page.getByRole('progressbar', { name: 'Classifications confirmées: 50%' })
		).toBeVisible();
		await assertDatabaseConfirmedStatus(leaf.id, true);

		// Confirming lil-fella

		await page.keyboard.press(controlOrMeta(page, 'ArrowRight'));
		await app.path.wait(`/o/${lilFella.id}/classify/suggestions/`);

		await page.keyboard.press(controlOrMeta(page, 'ArrowUp'));

		await expect(
			page.getByRole('progressbar', { name: 'Observations classifiées: 75%' })
		).toBeVisible();
		await expect(
			page.getByRole('progressbar', { name: 'Classifications confirmées: 75%' })
		).toBeVisible();
		await assertDatabaseConfirmedStatus(lilFella.id, true);

		// Confirming with-exif-gps does nothing since theres no classification

		await page.keyboard.press(controlOrMeta(page, 'ArrowRight'));

		await app.path.wait(`/o/${withExifGps.id}/classify/suggestions/`);
		await page.keyboard.press(controlOrMeta(page, 'ArrowUp'));

		await expect(
			page.getByRole('progressbar', { name: 'Observations classifiées: 75%' })
		).toBeVisible();
		await expect(
			page.getByRole('progressbar', { name: 'Classifications confirmées: 75%' })
		).toBeVisible();
		await assertDatabaseConfirmedStatus(withExifGps.id, false);

		// Classify it

		await page.keyboard.press(controlOrMeta(page, 'F'));
		await page.getByTestId('current').getByRole('combobox').fill('Seira ferrarii');
		// wait for search
		await app.wait('3s');
		await page.keyboard.press('Enter');
		await page.getByTestId('current').getByRole('combobox').blur();
		await expect(
			page.getByRole('progressbar', { name: 'Observations classifiées: 100%' })
		).toBeVisible();
		await expect(
			page.getByRole('progressbar', { name: 'Classifications confirmées: 75%' })
		).toBeVisible();

		// Now that all other observations are classified, confirming should work

		await page.getByRole('button', { name: 'Suivante', exact: true }).click();
		await expect(confirmedCropOverlay(page)).toBeVisible();
		await app.path.wait('/results/');

		await assertDatabaseConfirmedStatus(withExifGps.id, true);
	});

	// TODO: revisit once https://github.com/cigaleapp/cigale/issues/1191 is closed
	test('handles merged observations', async ({ page, app }) => {
		await page.keyboard.press('Escape');
		await app.path.wait('/classify/');

		await page.keyboard.down('Control');
		await page.getByRole('article', { name: 'cyan' }).click();
		await page.getByRole('article', { name: 'leaf' }).click();
		await page.keyboard.up('Control');

		await page.getByRole('button', { name: 'Regrouper' }).click();

		await assert(page.getByRole('article', { name: 'leaf' })).not.toBeVisible();

		await page.getByRole('article', { name: 'cyan' }).dblclick();

		await app.path.wait('/(app)/(sidepanel)/o/[observation]/classify/suggestions');

		await expect(page.getByTestId('focused-option').getByText('26%')).toBeVisible();
		await expect(page.getByTestId('focused-option').getByRole('combobox')).toHaveValue(
			'Orchesella cincta'
		);

		await page.getByRole('button', { name: 'Option suivante' }).click();

		await expect(page.getByTestId('focused-option').getByText('18%')).toBeVisible();
		await expect(page.getByTestId('focused-option').getByRole('combobox')).toHaveValue(
			'Allacma fusca'
		);

		// Can flip through the observation's images
		const subject = page.getByTestId('subject');

		await expect(subject).toBeOnSlide('cyan.jpeg (1 sur 2)');
		await expect(subject.getByRole('img', { name: 'cyan.jpeg' })).toBeInViewport();

		await subject.getByRole('button', { name: 'Image suivante' }).click();
		await expect(subject).toBeOnSlide('leaf.jpeg (2 sur 2)');
		await expect(subject.getByRole('img', { name: 'leaf.jpeg' })).toBeInViewport();

		await subject.getByRole('button', { name: 'Image précédente' }).click();
		await expect(subject).toBeOnSlide('cyan.jpeg (1 sur 2)');
		await expect(subject.getByRole('img', { name: 'cyan.jpeg' })).toBeInViewport();
	});
});

// The narrowing view (Élimination) requires species with non-empty `narrowerWeights`,
// which the springtails fixture does not have. Skip until a compatible fixture exists.
test.describe.skip('narrowing view', pr(1570), () => {
	async function expectCandidatesCountAround(
		page: Page,
		count: number,
		{ timeout, tolerance = 15 }: { timeout?: number; tolerance?: number } = {}
	) {
		// for example, with count=10 and tolerance=3: (7|8|9|10|11|12|13)
		const countRegexpUnion =
			'(' +
			Array.from({ length: tolerance * 2 + 1 })
				.map((_, i) => count + i - tolerance)
				.filter((n) => n >= 0)
				.join('|') +
			')';

		await expect(page.getByRole('tab', { name: 'Candidats' })).toHaveText(
			new RegExp(`${countRegexpUnion}$`),
			timeout ? { timeout } : {}
		);

		await expect(page.getByTestId('remaining-candidates')).toHaveText(
			new RegExp(`^\\s*${countRegexpUnion} restants\\s*$`),
			timeout ? { timeout } : {}
		);
	}

	/**
	 * Null to test for absence
	 */
	async function expectMetadataValues(
		app: AppFixture,
		values: Record<string, string | null>,
		hard = false
	) {
		// Wait a bit for changes to save to DB
		await app.wait('500ms');

		const db = await app.db.metadata.values({
			protocolId: SPRINGTAILS_PROTOCOL_ID,
			observation: 'with-exif-gps',
		});

		const ex = hard ? assert : expect;

		for (const [key, val] of Object.entries(values)) {
			if (val === null) {
				ex(db).not.toHaveProperty(key);
			} else {
				ex(db).toHaveProperty(key, val);
			}
		}
	}

	test.beforeEach(async ({ page, app }) => {
		await app.settings.set({ debugMode: false });
		await chooseFirstSession(page);
		await setInferenceModels(page, {
			classify: 'Aucune inférence',
		});

		// TODO: also test cases where morphogroup is set

		for (const image of await app.db.image.list()) {
			await app.db.metadata.set(image.id, 'morphogroup', null);
		}

		for (const obs of await app.db.observation.list()) {
			await app.db.metadata.set(obs.id, 'morphogroup', null);
		}

		await app.db.refresh();

		await app.tabs.go('classify');
		await page.getByRole('article', { name: 'with-exif-gps' }).click();
		await page.getByRole('button', { name: 'Ouvrir en plein écran' }).click();
		await app.path.wait('/(app)/(sidepanel)/o/[observation]/classify/suggestions');
		await page.getByRole('tab', { name: 'Élimination' }).click();
		await app.path.wait('/(app)/(sidepanel)/o/[observation]/classify/narrow/describe');
	});

	// TODO: more E2E testing
	test.describe('describe tab', () => {
		testBasic('can choose choices', async ({ page, app }) => {
			await expectCandidatesCountAround(page, 180, { timeout: ms('10s') });

			async function choose(
				metadata: string,
				name: string,
				{ scroll = 'down' }: { scroll?: 'up' | 'down' | 'no' } = {}
			) {
				const option = app.metadata.checkbox(metadata, name, { exact: false });
				if (scroll !== 'no') await scrollIntoViewVirtualized(option, scroll);
				await option.click({ force: true });
				await app.wait('2.5s');
			}

			// TODO
			// async function expectRemainingCandidate(label: string) {
			// 	const locator = page
			// 		.locator('aside')
			// 		.getByRole('list')
			// 		.getByRole('listitem', { name: new RegExp(`^${label} \\d+%$`) });

			// 	await scrollIntoViewVirtualized(locator);

			// 	await expect(locator).toBeVisible();
			// 	await expect(locator.getByRole('deletion')).not.toBeVisible();
			// }

			await choose('Identification rapide', 'Aucune de ces caractéristiques', {
				scroll: 'no',
			});

			await choose('Pilosité occipitale', 'Pilosité majoritairement claire');

			await expectCandidatesCountAround(page, 151);
			// await expectRemainingCandidate('')

			await choose('Forme de la tête', 'Plus large que haute');

			await expectCandidatesCountAround(page, 122);

			await expectMetadataValues(app, {
				pilosite_occipitale: 'pilositmaj_1738780459445_3719',
				forme_de_la_tete: 'pluslargeq_1738780492342_5503',
			});

			// Try clearing an option by clicking on it again

			await page.getByRole('tab', { name: 'Choix' }).click();
			await app.path.wait('/(app)/(sidepanel)/o/[observation]/classify/narrow/choices');

			await page.getByRole('group', { name: 'Pilosité occipitale' }).click();
			await app.wait('1s');
			await choose('Pilosité occipitale', 'Pilosité majoritairement claire');

			await expectMetadataValues(
				app,
				{
					pilosite_occipitale: null,
					forme_de_la_tete: 'pluslargeq_1738780492342_5503',
				},
				true
			);

			await page.getByRole('tab', { name: 'Décrire' }).click();
			await app.path.wait('/(app)/(sidepanel)/o/[observation]/classify/narrow/describe');

			await expectCandidatesCountAround(page, 132);

			await choose(
				'Couleur de la face ventrale du flagelle antennaire',
				'Flagelle orange ventralement'
			);
			await choose('Taille du 3ème segment antennaire', 'A3 plus court que A4+5');
			await choose('Dépression des fovéas', 'Bien définie, fovéas creusées');
			await choose('Ligne centrale du clypéus', 'Sans ligne longitudinale');

			await expectMetadataValues(app, {
				pilosite_occipitale: null,
				couleur_de_la_face_ventrale_du_flagelle_antennaire: 'flagelleor_1738780660819_6814',
				depression_des_foveas: 'biendfinie_1738780813959_8479',
				forme_de_la_tete: 'pluslargeq_1738780492342_5503',
				ligne_centrale_du_clypeus: 'sanslignel_1738781166639_9542',
				taille_du_3eme_segment_antennaire: 'a3pluscour_1738780689285_1923',
			});

			// Try clearing an option in the choices tab

			await page.getByRole('tab', { name: 'Choix' }).click();
			await app.path.wait('/(app)/(sidepanel)/o/[observation]/classify/narrow/choices');

			await page.getByRole('group', { name: 'Ligne centrale du clypéus' }).click();

			await page
				.getByRole('main')
				.getByRole('button', { name: 'Supprimer cette valeur', disabled: false })
				.first()
				.click();

			await page.getByRole('tab', { name: 'Décrire' }).click();
			await app.path.wait('/(app)/(sidepanel)/o/[observation]/classify/narrow/describe');

			await expectMetadataValues(app, {
				pilosite_occipitale: null,
				couleur_de_la_face_ventrale_du_flagelle_antennaire: 'flagelleor_1738780660819_6814',
				depression_des_foveas: 'biendfinie_1738780813959_8479',
				forme_de_la_tete: 'pluslargeq_1738780492342_5503',
				ligne_centrale_du_clypeus: null,
				taille_du_3eme_segment_antennaire: 'a3pluscour_1738780689285_1923',
			});

			await expectCandidatesCountAround(page, 12);

			// Use reset button

			await page.getByRole('button', { name: 'Recommencer' }).click();

			await expectMetadataValues(app, {
				pilosite_occipitale: null,
				couleur_de_la_face_ventrale_du_flagelle_antennaire: null,
				depression_des_foveas: null,
				forme_de_la_tete: null,
				ligne_centrale_du_clypeus: null,
				taille_du_3eme_segment_antennaire: null,
			});

			await expectCandidatesCountAround(page, 180);
		});

		testBasic('can search through metadata', async ({ page, app }) => {
			await page.getByRole('textbox', { name: 'Rechercher' }).fill('Pilosité');
			await page.getByRole('textbox', { name: 'Rechercher' }).blur();
			await expect(page.getByRole('search')).toHaveText(/38 résultats/);
			await expect(app.metadata.section('Identification rapide')).not.toBeVisible();
			await expect(app.metadata.section('Pilosité occipitale')).toBeVisible();

			// With a typo
			await page.getByRole('textbox', { name: 'Rechercher' }).fill('fovéasss');
			await page.getByRole('textbox', { name: 'Rechercher' }).blur();
			await expect(page.getByRole('search')).toHaveText(/13 résultats/);
			await expect(app.metadata.section('Fovéas latérales du tergite 2')).toBeVisible();
			await expect(app.metadata.section('Pilosité occipitale')).not.toBeVisible();

			// No results case
			await page.getByRole('textbox', { name: 'Rechercher' }).fill('skibidi');
			await page.getByRole('textbox', { name: 'Rechercher' }).blur();
			await expect(page.getByRole('search')).toHaveText(/0 résultats/);
			await expect(page.getByRole('main')).toHaveText(/Aucun résultat pour “skibidi”/);

			// Show all
			await page.getByRole('button', { name: 'Tout afficher' }).click();
			await expect(page.getByRole('textbox', { name: 'Rechercher' })).toHaveValue('');
			await expect(app.metadata.section('Taille')).toBeVisible();
			await expect(app.metadata.section('Pilosité occipitale')).toBeVisible();
		});
	});

	test.describe('candidates tab', () => {
		test.beforeEach(async ({ page, app }) => {
			await page.getByTestId('descriptors').hover({ force: true });
			await scrollAndClick(
				app.metadata.checkbox('Corbeilles du propodéum', /^En vue latérale/),
				{ force: true }
			);
			await app.wait('2.5s');
			await page.getByRole('tab', { name: 'Candidats' }).click();
			await app.path.wait('/(app)/(sidepanel)/o/[observation]/classify/narrow/candidates');
		});

		testBasic('shows candidates that were narrowed down', async ({ page, app }) => {
			const names = [
				'Andrena vetula',
				'Andrena antigana',
				'Andrena fuscipes',
				'Andrena dorsata',
				'Andrena congruens',
				'Andrena combinata',
				'Andrena thomsonii',
				'Andrena lepida',
				'Andrena propinqua',
				'Andrena confinis',
			];

			await page.getByRole('main').hover();
			for (const name of names) {
				await scrollIntoViewVirtualized(
					page.getByRole('main').getByRole('heading', { level: 2, name })
				);
			}

			await scrollAndClick(
				page.getByRole('main').getByRole('heading', { level: 2, name: 'Andrena vetula' }),
				{
					scroll: 'up',
				}
			);

			await app.modals
				.byTitle('Andrena vetula')
				.getByRole('button', { name: 'Choisir ce candidat' })
				.click();

			await expect(app.modals.byTitle('Andrena vetula')).not.toBeVisible({
				timeout: ms('10s'),
			});

			await expectMetadataValues(app, {
				densite_des_bandes_de_poils_des_tergites: 'pilositden_1738782981690_2927',
				depression_des_foveas: 'peuvisible_1738780816142_6205',
				identification_rapide: 'aucunedece_1774517089291_6062',
				regularite_de_la_ponctuation_du_scutum: 'scutumimpo_1738782016651_8814',
				aspect_du_clypeus: 'chagrinsur_1738781423480_7012',
				excavation_ventrale_du_mesepisternum: 'msepistern_1738782237571_3600',
				bandes_de_poils_des_tergites: 'prsenteset_1738782950734_6462',
				couleur_des_bandes_de_poils_des_tergites: 'bandesdepo_1738783054410_1229',
				densite_de_la_ponctuation_du_tergite_1: 'disquedut1_1738783850157_1486',
				face_posterieure_du_femur_3: 'facearrond_1738784590799_583',
				aspect_du_scutellum: 'mat_1738782208434_7944',
				forme_du_clypeus: 'clypusclai_1738781362065_7869',
				forme_de_leperon_interne_du_tibia_3: 'perondutib_1738837728807_5472',
				aspect_de_la_marge_des_tergites: 'margesdest_1738783146593_949',
				couleur_de_la_scopa_bicolore_des_tibias_3: 'scopasdest_1738784843423_7212',
				echancrure_de_la_plaque_pygidiale: 'alapexnonc_1738784313047_3618',
				cretes_transverses_du_clypeus: 'absentes_1738781227772_539',
				angle_humeral_du_pronotum: 'pronotumsa_1738781741393_7710',
				forme_du_bord_anterieur_du_clypeus: 'bordantrie_1738781485238_2295',
				forme_de_la_pilosite_du_scutum: 'piliforme_1738781807041_8905',
				diagnose_a_fulva: 'thoraxetab_1763132717229_3725',
				divergence_des_foveas: 'nedivergea_1738780918546_5646',
				stries_longitudinales_du_clypeus: 'absentes_1738781134029_8838',
				pilosite_du_disque_des_tergites: 'disquesgla_1738782842914_8746',
				aspect_du_disque_des_tergites: 'fortementc_1738782710184_1247',
				ponctuation_du_propodeum: 'propodumpo_1738782437421_4476',
				taille_des_poils_de_la_scopa_des_tibias_3: 'scopadesti_1738784874548_6929',
				largeur_des_foveas_dorsalement: 'fovastrsla_1738780844874_734',
				reflets_de_la_tete_et_du_mesosome: 'sansreflet_1738781679769_4181',
				ligne_centrale_du_clypeus: 'sanslignel_1738781166639_9542',
				largeur_des_marges: 'margesdest_1738783177141_8874',
				couleur_de_la_face_ventrale_du_flagelle_antennaire: 'flagelleor_1738780660819_6814',
				// aspect_de_la_surface_interne_du_triangle_du_propdeum:
				// 	'surfaceint_1738782376741_6760',
				nombre_de_cellules_cubitales: '3_1738784490337_8950',
				ride_du_pronotum: 'pronotumav_1738781708314_7333',
				// couleur_des_marges_des_tergites: [
				// 	'apexdesmar_1738782673247_2164',
				// 	'apexdesmar_1738782675476_2563',
				// ],
				aspect_du_disque_du_tergite_1: 'disquedut1_1738783953470_7962',
				aspect_du_scutum: 'scutumunif_1738781976497_4798',
				pilosite_occipitale: 'pilositmaj_1738780461645_4261',
				depression_de_la_marge_des_tergites: 'tergitespa_1738783116041_318',
				taille_de_lappendice_du_labre: 'appendiced_1738837409603_218',
				forme_des_tibias_3: 'tibias3net_1738784652417_2290',
				ponctuation_de_la_marge_du_tergite_1: 'margenonpo_1738783988657_5201',
				longueur_de_la_face: 'faceetpice_1738780627912_5962',
				separation_des_aires_horizontales_et_verticales_du_propodeum:
					'propodumav_1738782515539_2243',
				continuite_des_bandes_de_poils_des_tergites: 'interrompu_1738783016497_2542',
				densite_de_la_ponctuation_du_disque_des_tergites: 'nonponctus_1738782739010_4162',
				forme_de_la_tete: 'aussilarge_1738780494459_7150',
				couleur_de_la_cuticule_du_tibia_3: 'foncnoir_b_1738784691415_4385',
				couleur_de_la_scopa_des_tibias_3: 'bicolore_1738784806316_8180',
				forme_des_foveas: 'fovasrtrci_1738780883007_5446',
				couleur_de_la_pilosite_de_la_face: 'pilositmaj_1738780525348_7702',
				couleur_des_tergites: 'noirssansr_1738782613180_8704',
				couleur_des_basitarses_3: 'foncsnoir_1738784728418_9571',
				taille_du_3eme_segment_antennaire: 'a3dpassant_1738780693605_2384',
				cretes_des_faces_laterales_du_propodeum: 'faceslatra_1738782473565_9266',
				longueur_des_foveas: 'fovaslongu_1738780977802_6832',
				forme_des_foveas_au_milieu: 'fovasnonrt_1738780949142_3244',
				aspect_du_mesepisternum_et_des_aires_laterales_du_propodeum:
					'msepistern_1738782299982_7773',
				// aspect_de_la_ponctuation_du_clypeus: [
				// 	'ponctuatio_1738781291580_4872',
				// 	'ponctuatio_1738781293693_2364',
				// ],
				forme_de_lappendice_du_labre: 'enformedet_1738837442835_2826',
				// densite_de_la_ponctuation_du_clypeus: [
				// 	'densmentpo_1738781258555_2079',
				// 	'ponctuatio_1738781260774_7579',
				// ],
				forme_de_la_plaque_pygidiale: 'plaquepygi_1738784280397_1841',
				corbeilles_du_propodeum: 'envuelatra_1738837557451_8267',
				type_de_pilosite_des_scopas: 'pilositmaj_1738784759008_2070',
				distance_occello_occipitale: 'distanceoc_1738780595154_4028',
				pilosite_des_mesopleures: 'longue_1738781774174_4840',
				taille_du_2eme_segment_antennaire: 'a2pluslong_1738780722156_8303',
				couleur_de_la_frange_terminale: 'foncenoir_1738784408817_6055',
				presence_de_gradulus_sur_les_tergites_2_3: 't2_3sansgr_1738783084860_3752',
				carene_du_triangle_du_propodeum: 'dlimitlatr_1738782333562_1312',
				genus: '1345710',
				family: '7901',
				order: '1457',
				class: '216',
				phylum: '54',
				kingdom: '1',
			});

			const speciesChoice = page.locator('aside').getByRole('region', { name: 'Espèce' });
			await expect(speciesChoice).toBeVisible();
			await expect(speciesChoice.getByRole('combobox')).toHaveValue('Andrena vetula');

			await speciesChoice.getByRole('button', { name: 'Enlever ce choix' }).click();
			await expectMetadataValues(app, {
				species: null,
			});

			await page.getByRole('button', { name: 'Recommencer' }).click();
			await expect(page.getByRole('main').getByText('Andrena gredana')).toBeVisible();
		});

		testBasic('exports remaining candidates list to Xper3', async ({ page, app }) => {
			// Open the Xper3 candidates export modal
			await page
				.getByRole('button', {
					name: 'Exporter la liste des candidats restants vers Xper3',
				})
				.click();

			const modal = app.modals.byTitle('Liste des candidats restants');
			await expect(modal).toBeVisible();

			// Ensure textarea contains a comma-separated list like 1, 2, 3
			// const listValue = await modal.locator('textarea').inputValue();
			// expect(listValue).toMatch(/^\[\d+(,\s*\d+)*\]$/);
			await expect(modal.getByRole('textbox')).toHaveValue(
				'158, 156, 32, 153, 152, 150, 157, 154, 155, 151'
			);
		});
	});
});

/**
 * Gets the "Confirmé" overlay that appears in the cropper view if the current image has been marked as confirmed through implicit means.
 */
function confirmedCropOverlay(page: Page) {
	return page.locator('.confirmed-overlay');
}
