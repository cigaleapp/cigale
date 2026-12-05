import { ms } from 'convert';
import * as dates from 'date-fns';

import { issue } from './annotations.js';
import { assert, expect, test, testBasic } from './fixtures.js';
import {
	chooseFirstSession,
	deleteSession,
	expectZipFiles,
	exportResults,
	fixtureExists,
	goToSessionPage,
	importPhotos,
	importResults,
	loadingText,
	mockUrl,
	newSession,
	setInferenceModels,
	zipMutator,
} from './utils/index.js';

testBasic.describe('correct results.zip', () => {
	testBasic.beforeEach(async ({ page, app }) => {
		if (
			fixtureExists('exports/correct.zip') &&
			fixtureExists('exports/invalid-json-analysis.zip') &&
			fixtureExists('exports/no-analysis.zip') &&
			fixtureExists('exports/no-originals.zip') &&
			fixtureExists('exports/wrong-protocol.zip')
		) {
			return;
		}

		await chooseFirstSession(page);

		await goToSessionPage(page);

		await app.tabs.go('results');

		await exportResults(page, {
			kind: 'full',
			saveAs: 'exports/correct.zip',
		});

		const mutateZip = zipMutator('exports/correct.zip');

		await exportResults(page, {
			kind: 'cropped',
			saveAs: 'exports/no-originals.zip',
		});

		await mutateZip('exports/no-analysis.zip', async (zip) => {
			zip.remove('analysis.json');
		});

		await mutateZip('exports/invalid-json-analysis.zip', async (zip) => {
			const analysis = zip.file('analysis.json');
			if (!analysis) throw new Error('analysis.json not found in zip');
			const content = await analysis.async('string');

			zip.file('analysis.json', content.replace('{', ''));
		});

		await mutateZip('exports/wrong-protocol.zip', async (zip) => {
			const analysis = zip.file('analysis.json');
			if (!analysis) throw new Error('analysis.json not found in zip');
			const content = await analysis.async('string');

			zip.file(
				'analysis.json',
				content.replace(
					'"protocol": "io.github.cigaleapp.examples.springtails"',
					'"protocol": "io.github.cigaleapp.examples.springtails.wrong"'
				)
			);
		});

		await deleteSession(page, 'Testing session');
	});

	testBasic.beforeEach(async ({ page }) => {
		await importResults(page, 'exports/correct.zip');
	});

	testBasic('has all the images', async ({ page }) => {
		await assert(page.getByText('lil-fella.jpeg', { exact: true })).toBeVisible();
		await assert(page.getByText('cyan.jpeg', { exact: true })).toBeVisible();
		await assert(page.getByText('leaf.jpeg', { exact: true })).toBeVisible();
		await assert(page.getByText('with-exif-gps.jpeg', { exact: true })).toBeVisible();
		await assert(page.getByText(/\.jpeg$/)).toHaveCount(4);
	});

	testBasic(
		'has the correct bounding boxes @webkit-no-parallelization',
		async ({ page, app }) => {
			await app.tabs.go('crop');

			async function expectBoundingBoxesCount(id: string, count: number) {
				await assert(
					page.locator(`[data-id='${id}']`).getByTestId('card-observation-bounding-box')
				).toHaveCount(count);
			}

			const images = await app.db.image
				.list()
				.then((images) => images.sort((a, b) => dates.compareAsc(a.addedAt, b.addedAt)));

			await expectBoundingBoxesCount(images[0].fileId ?? '', 1);
			await expectBoundingBoxesCount(images[1].fileId ?? '', 1);
			await expectBoundingBoxesCount(images[2].fileId ?? '', 1);
			await expectBoundingBoxesCount(images[3].fileId ?? '', 0);
		}
	);

	testBasic(
		'does not re-analyze when going to classify tab @webkit-no-parallelization',
		async ({ page, app }) => {
			await app.tabs.go('classify');
			await app.gallery.card('cyan').click();
			await app.wait('300ms');
			await assert(page.getByTestId('sidepanel')).toMatchAriaSnapshot(`
			  - complementary:
			    - img "Image 1 de l'observation cyan"
			    - heading "cyan" [level=2]:
			      - img
			      - textbox "Nom de l'observation":
			        - /placeholder: ""
			        - text: cyan
			    - text: Espèce
			    - combobox "Espèce": Allacma fusca
			    - code: /\\d+%/
			    - button "Supprimer cette valeur":
			      - img
			    - text: Suggestions
			    - list:
			      - listitem:
			        - text: Sminthurus viridis
			        - code: /\\d+%/
			        - button:
			          - img
			      - listitem:
			        - text: Bourletiella hortensis
			        - code: /\\d+%/
			        - button:
			          - img
			      - listitem:
			        - text: Sminthurides aquaticus
			        - code: 4%
			        - button:
			          - img
			    - group:
			      - img
			      - text: Taxonomie
			      - paragraph: Classification taxonomique de l'espèce
			      - text: Genre
			      - combobox "Genre": Sminthurus
			      - code: /\\d+%/
			      - button "Supprimer cette valeur":
			        - img
			      - text: Suggestions
			      - list:
			        - listitem:
			          - text: Bourletiella
			          - code: /\\d+%/
			          - button:
			            - img
			        - listitem:
			          - text: Willowsia
			          - code: 7%
			          - button:
			            - img
			        - listitem:
			          - text: Sminthurides
			          - code: 6%
			          - button:
			            - img
			      - text: Famille
			      - combobox "Famille": Sminthuridae
			      - code: /\\d+%/
			      - button "Supprimer cette valeur":
			        - img
			      - text: Suggestions
			      - list:
			        - listitem:
			          - text: Bourletiellidae
			          - code: /\\d+%/
			          - button:
			            - img
			        - listitem:
			          - text: Entomobryidae
			          - code: /\\d+%/
			          - button:
			            - img
			        - listitem:
			          - text: Isotomidae
			          - code: 6%
			          - button:
			            - img
			      - text: Ordre
			      - combobox "Ordre": Symphypleona
			      - code: /\\d+%/
			      - button "Supprimer cette valeur":
			        - img
			      - text: Suggestions
			      - list:
			        - listitem:
			          - text: Entomobryomorpha
			          - code: /\\d+%/
			          - button:
			            - img
			        - listitem:
			          - text: Poduromorpha
			          - code: 5%
			          - button:
			            - img
			        - listitem:
			          - text: Neelipleona
			          - code: 0.8%
			          - button:
			            - img
			      - text: Classe
			      - combobox "Classe": Collembola
			      - code: /\\d+%/
			      - button "Supprimer cette valeur":
			        - img
			      - text: Phylum
			      - combobox "Phylum": Arthropoda
			      - code: /\\d+%/
			      - button "Supprimer cette valeur":
			        - img
			      - text: Règne
			      - combobox "Règne": Animalia
			      - code: /\\d+%/
			      - button "Supprimer cette valeur":
			        - img
			    - text: Localisation
			    - combobox
			    - button "Utiliser la position actuelle":
			      - img
			    - button "Supprimer cette valeur" [disabled]:
			      - img
			    - paragraph: Endroit de l'observation
			    - region "Map"
			    - button "Zoom in"
			    - button "Zoom out" [disabled]
			    - button "Drag to rotate map, click to reset north"
			    - button "Location not available" [disabled]
			    - button "Enter fullscreen"
			    - text: /\\d+ km/
			    - group:
			      - link "MapLibre":
			        - /url: https://maplibre.org/
			      - text: "| ©"
			      - link "OpenStreetMap":
			        - /url: https://www.openstreetmap.org/copyright
			      - text: contributors ©
			      - link "CARTO":
			        - /url: https://carto.com/about-carto/
			    - text: Date
			    - textbox "Date"
			    - textbox
			    - button "Supprimer cette valeur" [disabled]:
			      - img
			    - paragraph: Moment de l'observation
			    - text: Statut de conservation
			    - combobox "Statut de conservation"
			    - button "Supprimer cette valeur" [disabled]:
			      - img
			    - paragraph: Statut de conservation IUCN de l'espèce
			    - text: Difficulté didentification
			    - combobox "Difficulté didentification"
			    - button "Supprimer cette valeur" [disabled]:
			      - img
			    - paragraph: Niveau de difficulté pour identifier l'espèce
			    - text: Sensibilité ISO
			    - textbox "Sensibilité"
			    - button "Décrémenter":
			      - img
			    - button "Incrémenter":
			      - img
			    - button "Supprimer cette valeur" [disabled]:
			      - img
			    - link "En savoir plus":
			      - /url: https://fr.wikipedia.org/wiki/Sensibilité_ISO
			    - text: Vitesse d'obturation
			    - textbox "Vitesse d'obturation"
			    - button "Utiliser une autre unité"
			    - button "Décrémenter":
			      - img
			    - button "Incrémenter":
			      - img
			    - button "Supprimer cette valeur" [disabled]:
			      - img
			    - paragraph: Aussi appelé Durée d'exposition ou Temps de pose. _Shutter speed_ en anglais.
			    - link "En savoir plus":
			      - /url: https://fr.wikipedia.org/wiki/Temps_de_pose
			    - text: Focale
			    - textbox "Focale"
			    - button "Utiliser une autre unité": mm
			    - button "Décrémenter":
			      - img
			    - button "Incrémenter":
			      - img
			    - button "Supprimer cette valeur" [disabled]:
			      - img
			    - paragraph: /Longueur de focale, au format [\\d,.]+[bkmBKM]+/
			    - link "En savoir plus":
			      - /url: https://fr.wikipedia.org/wiki/Distance_focale_%C3%A9quivalente_en_35_mm
			    - text: Ouverture f/
			    - textbox "Ouverture"
			    - button "Décrémenter":
			      - img
			    - button "Incrémenter":
			      - img
			    - button "Supprimer cette valeur" [disabled]:
			      - img
			    - link "En savoir plus":
			      - /url: https://fr.wikipedia.org/wiki/Ouverture_(photographie)
			    - button "Regrouper Ctrl + G":
			      - img
			      - text: ""
			    - button "Séparer Ctrl + Maj + G":
			      - img
			      - text: ""
			    - button "Ouvrir en plein écran Ctrl + ⏎":
			      - img
			      - text: ""
			    - button "Supprimer 1 images Suppr":
			      - img
			      - text: ""
			`);
		}
	);

	testBasic('exporting does not fail', async ({ page, app }) => {
		await app.tabs.go('results');
		const zip = await exportResults(page, { kind: 'full' });
		await expectZipFiles(zip, [
			'analysis.json',
			'metadata.csv',
			/^Cropped\/Allacma fusca_obs\d_1\.jpeg$/,
			/^Original\/Allacma fusca_obs\d_1\.jpeg$/,
			/^Cropped\/Orchesella cincta_obs\d_2\.jpeg$/,
			/^Original\/Orchesella cincta_obs\d_2\.jpeg$/,
			/^Cropped\/Dicyrtomina saundersi_obs\d_3\.jpeg$/,
			/^Original\/Dicyrtomina saundersi_obs\d_3\.jpeg$/,
			/^Cropped\/\(Unknown\)_obs\d_4\.jpeg$/,
			/^Original\/\(Unknown\)_obs\d_4\.jpeg$/,
		]);
	});

	// TODO: check session metadata
});

test.describe('missing original photos', () => {
	test.beforeEach(async ({ page }) => {
		await importResults(page, 'exports/no-originals.zip', { waitForLoading: false });
	});

	test('fails with the appropriate error message', async ({ app }) => {
		await assert(app.toasts.byMessage('error', 'Aucune image trouvée')).toBeVisible();
	});
});

test.describe('missing analysis file', () => {
	test.beforeEach(async ({ page }) => {
		await importResults(page, 'exports/no-analysis.zip', { waitForLoading: false });
	});

	test('fails with the appriopriate error message', async ({ app }) => {
		await assert(app.toasts.byMessage('error', "Aucun fichier d'analyse")).toBeVisible();
	});
});

test.describe('wrong protocol used', () => {
	test.beforeEach(async ({ page }) => {
		await importResults(page, 'exports/wrong-protocol.zip', { waitForLoading: false });
	});

	test('fails with the appriopriate error message', async ({ app }) => {
		await assert(app.toasts.byMessage('error', 'le protocole de la session est')).toBeVisible();
	});
});

test.describe('invalid json analysis', async () => {
	test.beforeEach(async ({ page }) => {
		await importResults(page, 'exports/invalid-json-analysis.zip', { waitForLoading: false });
	});

	test('fails with the appriopriate error message', async ({ app }) => {
		await assert(app.toasts.byMessage('error', 'JSON')).toBeVisible();
	});
});

test('can import a RAW image', issue(413), async ({ page, app, browserName }) => {
	test.fixme(
		browserName === 'webkit',
		'Playwright Reports UI has a bug that prevents me from retrieving the snapshot. Webkit testing is completely broken locally too'
	);

	await newSession(page);

	await app.tabs.go('import');
	await importPhotos({ page }, 'IMG_6173.CR2');
	await app.loading.wait(ms('20s'));

	await expect(app.gallery.card(0)).toHaveAccessibleName('IMG_6173.CR2.jpeg');

	await app.tabs.go('crop');
	await app.loading.wait();

	await app.tabs.go('classify');
	await app.loading.wait();
	await app.gallery.card(0).click();

	await expect(app.metadata.combobox('Espèce')).toHaveValue('Pogonognathellus longicornis');
	// TODO: use a test raw photo that has GPS data
	expect(await app.db.metadata.of({ image: 'IMG_6173.CR2.jpeg' })).toMatchObject({
		species: {
			parsedValue: '4KVTM',
			confidence: assert.closeTo(0.27, 0.01),
		},
		shoot_date: {
			parsedValue: assert.stringMatching(/^2025-03-08/),
		},
	});

	await app.tabs.go('results');
	const zip = await exportResults(page);
	await expectZipFiles(
		zip,
		['analysis.json', 'metadata.csv', 'Cropped/Pogonognathellus longicornis_obs1_1.CR2.jpeg'],
		{
			'Cropped/Pogonognathellus longicornis_obs1_1.CR2.jpeg': {
				async buffer(buf) {
					expect(buf).toMatchSnapshot();
				},
			},
		}
	);
});

test('can import a large image', issue(412, 415), async ({ page, app }) => {
	await newSession(page);
	await app.tabs.go('import');
	await importPhotos({ page }, 'large-image.jpeg');
	await assert(page.getByText('large-image.jpeg')).toBeVisible({
		timeout: 10_000,
	});
});

test('cannot import an extremely large image', issue(412, 414), async ({ page, app }) => {
	await newSession(page);
	await app.tabs.go('import');
	await importPhotos({ page }, '20K-gray.jpeg');
	await app.loading.wait();
	await assert(app.gallery.card(0)).toHaveTooltip(/L'image est trop grande pour être traitée/);
});

test.fixme('can cancel import', issue(430), async ({ page, app }) => {
	await newSession(page);
	await app.tabs.go('import');
	await importPhotos({ page, wait: false }, [
		'lil-fella.jpeg',
		'cyan.jpeg',
		'leaf.jpeg',
		'with-exif-gps.jpeg',
	]);
	await assert(app.gallery.card(0)).toHaveText(loadingText, {
		timeout: 10_000,
	});
	await page
		.locator('article', { hasText: 'lil-fella.jpeg' })
		.getByRole('button', { name: 'Supprimer' })
		.click();
	await assert(page.getByText('lil-fella.jpeg').first()).not.toBeVisible({
		timeout: 500,
	});
});

test('can import in multiple batches', async ({ page, app }) => {
	await newSession(page);
	await app.tabs.go('import');
	await importPhotos(
		{ page, wait: false },
		['lil-fella.jpeg', 'leaf.jpeg'],
		['with-exif-gps.jpeg', '20K-gray.jpeg', 'debugsquare.png']
	);
	await assert(page.locator('main').getByText(/Analyse…|En attente/)).toHaveCount(0, {
		timeout: 60_000,
	});
	await assert(page.locator('main').getByText('lil-fella.jpeg')).toBeVisible();
	await assert(page.locator('main').getByText('leaf.jpeg')).toBeVisible();
	await assert(page.locator('main').getByText('with-exif-gps.jpeg')).toBeVisible();
	await assert(page.locator('main').getByText('debugsquare.png')).toBeVisible();
	await assert(page.locator('main').locator('article.observation')).toHaveCount(5);
});

testBasic(
	'deleting an image in the import tab does not create ghost observation cards',
	issue(439),
	async ({ page, app }) => {
		await chooseFirstSession(page);
		await setInferenceModels(page, { classify: 'Aucune inférence' });
		await app.tabs.go('classify');
		await app.tabs.go('import');
		await app.gallery.card('cyan.jpeg').click();
		await page
			.getByTestId('sidepanel')
			.getByRole('button', { name: /^Supprimer 1 images? / })
			.click();
		await app.tabs.go('classify');
		await assert(app.gallery.card('cyan')).not.toBeVisible();
	}
);

test('cannot go to classify tab while detection is ongoing', issue(437), async ({ page, app }) => {
	await newSession(page);
	await app.tabs.go('import');
	await importPhotos({ page }, 'lil-fella.jpeg', 'cyan.jpeg');

	// Now, we have at least one image loaded (so technically the classify tab should be accessible),
	// but the other image is still being analyzed.

	await app.tabs.go('crop');

	await assert(app.tabs.get('classify')).toBeDisabled({ timeout: 100 });

	// Once everything is done, make sure that we can go to the classify tab
	await app.loading.wait();

	await assert(app.tabs.get('classify')).toBeEnabled({ timeout: 1_000 });
	await app.tabs.go('classify');
});

test('can extract EXIF date from an image', async ({ page, app }) => {
	await newSession(page);
	await app.tabs.go('import');
	await importPhotos({ page }, 'lil-fella.jpeg');
	await app.loading.wait();
	await app.gallery.card(0).click();
	await assert(app.metadata.textbox('Date', 'date')).toHaveValue('2025-04-25');

	const metadataValues = await app.db.metadata.values({ image: 'lil-fella.jpeg' });

	assert(metadataValues).toMatchObject({
		...metadataValues,
		shoot_date: '2025-04-25T12:38:36',
	});
});

test('can extract EXIF GPS data from an image', async ({ page, context, app }) => {
	await mockUrl(
		page,
		context,
		'https://nominatim.openstreetmap.org/reverse\\?format=geocodejson&lat=43.46715666666389&lon=11.885394999997223&addressdetails=1',
		{
			json: {
				type: 'FeatureCollection',
				features: [
					{
						type: 'Feature',
						geometry: {
							type: 'Point',
							coordinates: [43.4674527, 11.8850787],
						},
						properties: {
							geocoding: {
								housenumber: '',
								street: 'Via Madonna Laura',
								city: 'Arezzo',
								postcode: '52100',
								country: 'Italie',
							},
						},
					},
				],
			},
		}
	);

	await newSession(page);
	await app.tabs.go('import');
	await importPhotos({ page }, 'with-exif-gps.jpeg');
	await app.loading.wait();
	await app.gallery.card(0).click();
	await assert(app.metadata.textbox('Date', 'date')).toHaveValue('2008-10-22');
	await assert(app.metadata.combobox('Localisation')).toHaveValue(
		'Via Madonna Laura, 52100 Arezzo, Italie'
	);

	const metadataValues = await app.db.metadata.values({ image: 'with-exif-gps.jpeg' });

	assert(metadataValues).toMatchObject({
		...metadataValues,
		shoot_date: '2008-10-22T16:29:49',
		shoot_location: {
			latitude: 43.46715666666389,
			longitude: 11.885394999997223,
		},
	});
});
