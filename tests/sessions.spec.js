import { tz } from '@date-fns/tz';
import { ms } from 'convert';
import { differenceInMinutes, format as formatDate } from 'date-fns';

import { assert, exampleProtocol, expect, test, testKitchensink } from './fixtures.js';
import {
	chooseFirstSession,
	chooseInDropdown,
	deleteSession,
	goToProtocolManagement,
	goToSessionPage,
	importPhotos,
	importProtocol,
	newSession,
	pickFiles,
	switchSession,
} from './utils/index.js';

test.describe('isolation', () => {
	test.beforeEach(() => {
		test.setTimeout(ms('1min'));
	});
	test('no images from one session shows up in another', async ({ page, app }) => {
		await newSession(page, { name: 'Session α' });
		await app.tabs.go('import');
		await importPhotos({ page }, 'lil-fella.jpeg');
		await app.loading.wait();

		await newSession(page, { name: 'Session β' });
		await app.tabs.go('import');

		await assert(page.getByText('lil-fella.jpeg')).not.toBeVisible();

		await importPhotos({ page }, 'debugsquare.png');
		await app.loading.wait();

		await assert(page.getByText('debugsquare.png')).toBeVisible();
		await assert(page.getByText('lil-fella.jpeg')).not.toBeVisible();

		await switchSession(page, 'Session α');
		await app.tabs.go('import');

		await assert(page.getByText('lil-fella.jpeg')).toBeVisible();
		await assert(page.getByText('debugsquare.png')).not.toBeVisible();
	});

	test('deleting a session only deletes its images', async ({ page, app }) => {
		await newSession(page, { name: 'Session α' });
		await app.tabs.go('import');
		await importPhotos({ page, additionalWaitTime: ms('2s') }, 'lil-fella.jpeg');
		await assert(app.gallery.card('lil-fella.jpeg')).toBeVisible();
		await app.loading.maybeWait();

		await newSession(page, { name: 'Session β' });
		await app.tabs.go('import');
		await importPhotos({ page, additionalWaitTime: ms('2s') }, 'debugsquare.png');
		await assert(app.gallery.card('debugsquare.png')).toBeVisible();
		await app.loading.maybeWait();

		await deleteSession(page, 'Session α');
		await assert(page.getByText('Session α', { exact: true })).toHaveCount(0); // robust to strict mode violations

		await switchSession(page, 'Session β');
		await app.tabs.go('import');
		await assert(app.gallery.card('debugsquare.png')).toBeVisible();
		await assert(app.gallery.card('lil-fella.jpeg')).not.toBeVisible();
	});
});

test('changing metadata values saves them in the database', async ({ page, app }) => {
	await newSession(page, { name: 'Metadata session' });
	await page.getByTestId('goto-current-session').click();
	await app.path.wait('/(app)/sessions/[id]');

	/** @param {string} key */
	const metadataValueFor = async (key) =>
		app.db.metadata.values({ session: 'Metadata session' }).then((values) => values[key]);

	assert(await metadataValueFor('distance')).toBeUndefined();

	await app.metadata.textbox('Distance').fill('120');
	await app.metadata.textbox('Distance').blur();

	await page.waitForTimeout(500); // Wait for DB write

	assert(await metadataValueFor('distance')).toBe(120);

	assert(await metadataValueFor('camera_type')).toBeUndefined();

	await app.metadata.radio("Type d'appareil photo", 'Smartphone').check({ force: true });

	await page.waitForTimeout(500); // Wait for DB write

	assert(await metadataValueFor('camera_type')).toBe('smartphone');
});

test('changing session info saves in the database', async ({ page, app }) => {
	await newSession(page, { name: 'Test!!' });
	await page.getByTestId('goto-current-session').click();
	await app.path.wait('/(app)/sessions/[id]');

	const id = new URL(page.url()).pathname.split('/')[2];

	assert(await app.db.session.byId(id)).toMatchObject({
		id,
		name: 'Test!!',
		createdAt: assert.stringMatching(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}.\d+Z/),
		openedAt: assert.stringMatching(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}.\d+Z/),
		description: '',
		protocol: 'io.github.cigaleapp.examples.springtails',
		metadata: {},
	});

	const nameInput = page.getByRole('textbox', { name: 'Nom de la session' });
	await nameInput.fill('New name');
	await nameInput.blur();

	await app.wait(200);

	assert(await app.db.session.byId(id)).toHaveProperty('name', 'New name');

	const descriptionInput = page
		.getByRole('main')
		.getByRole('textbox', { name: 'Description', exact: true });
	await descriptionInput.fill('A description');
	await descriptionInput.blur();

	await app.wait(200);

	assert(await app.db.session.byId(id)).toHaveProperty('description', 'A description');
});

test('can change protocol of session', async ({ page, app }) => {
	await app.settings.set({ debugMode: false });
	await goToProtocolManagement(page);
	await importProtocol(page, 'protocols/kitchensink.cigaleprotocol.yaml');
	await newSession(page, { name: 'Test' });

	await page.getByTestId('goto-current-session').click();
	await app.path.wait('/(app)/sessions/[id]');

	assert(await app.db.session.byName('Test')).toHaveProperty(
		'protocol',
		'io.github.cigaleapp.examples.springtails'
	);

	await chooseInDropdown(
		page,
		page.getByRole('button', { name: 'Choisir un protocole' }),
		'Kitchen sink'
	);

	assert(await app.db.session.byName('Test')).toHaveProperty(
		'protocol',
		'io.github.cigaleapp.kitchensink'
	);

	await app.tabs.go('import');
	await importPhotos({ page }, 'cyan.jpeg');
	await app.loading.wait();
	await page.getByText('cyan.jpeg').click();
	await assert(page.getByTestId('sidepanel').locator('> *').nth(2)).toMatchAriaSnapshot(`
	  - text: bool
	  - switch:
	    - img
	  - button "Supprimer cette valeur" [disabled]:
	    - img
	  - paragraph: boolean metadata
	  - text: crop
	  - img
	  - paragraph: Irreprésentable
	  - button "Supprimer cette valeur" [disabled]:
	    - img
	  - text: date
	  - textbox "date"
	  - textbox
	  - button "Supprimer cette valeur" [disabled]:
	    - img
	  - paragraph: date metadata
	  - text: enum
	  - button "Supprimer cette valeur" [disabled]:
	    - img
	  - paragraph: enum metadata
	  - radiogroup:
	    - radio "One Option 1"
	    - text: One
	    - paragraph: Option 1
	    - radio "Two Option 2"
	    - text: Two
	    - paragraph: Option 2
	  - text: float
	  - textbox "float"
	  - button "Décrémenter":
	    - img
	  - button "Incrémenter":
	    - img
	  - button "Supprimer cette valeur" [disabled]:
	    - img
	  - paragraph: float metadata
	  - text: integer
	  - textbox "integer"
	  - button "Décrémenter":
	    - img
	  - button "Incrémenter":
	    - img
	  - button "Supprimer cette valeur" [disabled]:
	    - img
	  - paragraph: integer metadata
	  - text: location
	  - combobox
	  - button "Utiliser la position actuelle":
	    - img
	  - button "Supprimer cette valeur" [disabled]:
	    - img
	  - paragraph: location metadata
	  - region "Map"
	  - button "Zoom in"
	  - button "Zoom out" [disabled]
	  - button "Drag to rotate map, click to reset north"
	  - button "Find my location"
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
	  - text: sidecar
	  - button "Supprimer cette valeur" [disabled]:
	    - img
	  - paragraph: sidecar file
	  - code: ∞
	  - text: Aucun fichier
	  - button "Ajouter"
	  - text: string
	  - textbox "string"
	  - button "Supprimer cette valeur" [disabled]:
	    - img
	  - paragraph: string metadata
	  - text: surface
	  - combobox
	  - button "Utiliser la position actuelle":
	    - img
	  - button "Supprimer cette valeur" [disabled]:
	    - img
	  - paragraph: surface
	  - region "Map"
	  - button "Zoom in"
	  - button "Zoom out" [disabled]
	  - button "Drag to rotate map, click to reset north"
	  - button "Find my location"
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
	`);
});

testKitchensink('session metadata form has default values @no-builtins', async ({ page, app }) => {
	// test.skip(browserName === 'webkit', 'Does not work on Webkit for some reason');

	await app.settings.set({ debugMode: false });
	await newSession(page, { name: 'Test', goto: '', protocol: 'Kitchen sink' });

	const session = await app.db.session.byName('Test');
	if (!session) throw new Error('Session not found');

	expect(differenceInMinutes(new Date(), new Date(session.createdAt))).toBeLessThan(5);

	await expect(app.metadata.textbox('Date du transect', 'date')).toHaveValue(
		formatDate(session.createdAt, 'yyyy-MM-dd', {
			in: tz('Etc/UTC'),
		})
	);
	await expect(app.metadata.textbox('Code du transect')).toHaveValue(
		formatDate(session.createdAt, "yyyyMMddHHmm'AB'", {
			in: tz('Etc/UTC'),
		})
	);

	await expect(app.metadata.textbox('ohio respect')).toHaveValue('6.7');
	await expect(app.metadata.textbox('has no default')).toHaveValue('');

	// Changing a value that another default value depends on

	await app.metadata.textbox('Date du transect', 'date').fill('2024-01-01');
	await app.metadata.textbox('Date du transect', 'date').blur();

	await app.wait('500ms');

	await expect(app.metadata.textbox('Code du transect')).toHaveValue('202401010000AB');

	// Value should not change even if resolved default value changes if its value has been modified by the user

	await app.metadata.textbox('Code du transect').fill('custom code');
	await app.metadata.textbox('Date du transect', 'date').fill('2024-02-01');
	await app.metadata.textbox('Date du transect', 'date').blur();

	await app.wait('500ms');

	await expect(app.metadata.textbox('Code du transect')).toHaveValue('custom code');
});

testKitchensink('can set file-type metadata @no-builtins', async ({ page, app }) => {
	await app.settings.set({ debugMode: false });
	await newSession(page, { name: 'Test', protocol: 'Kitchen sink' });
	await goToSessionPage(page);

	const metadataKey = 'io.github.cigaleapp.kitchensink__sessionwide_file';

	const fileMetadata = app.metadata.section('Sessionwide file');

	// Make sure DB is clean
	assert(await app.db.count('MetadataValueFile')).toBe(0);

	async function fileInDb() {
		const session = await app.db.session.byName('Test');
		if (!session) throw new Error('Session not found');

		assert(session.metadata).toHaveProperty([metadataKey]);
		const fileId = String(JSON.parse(session.metadata[metadataKey].value));

		return app.db.get('MetadataValueFile', fileId);
	}

	await expect(fileMetadata).toHaveText(/<1,2Mo/);
	await expect(fileMetadata).toHaveText(/Aucun fichier/);

	// Empty -> a file

	await pickFiles(fileMetadata.getByRole('button', { name: 'Ajouter' }), '20K-gray.jpeg');

	await expect(fileMetadata).toHaveText(/1,6\sMo/);
	await expect(fileMetadata).toHaveText(/20K-gray\.jpeg/);
	// TODO: this is very flaky, idk why
	// await expect(fileMetadata.locator('code.size')).toHaveTooltip(
	// 	'La taille maximale est de 1,2 Mo'
	// );
	await expect(fileMetadata.getByRole('img', { name: '20K-gray.jpeg' })).toHaveScreenshot({
		// TODO: don't use 20K-gray, it takes a while to decode on webkit
		// (is webkit dumb enough to decode at fullres even though layouted size is way smaller? maybe)
		timeout: ms('1min'),
		maxDiffPixelRatio: 0.01,
	});

	await app.wait('500ms'); // XXX: Wait for DB write

	expect(await fileInDb()).toMatchObject({
		filename: '20K-gray.jpeg',
		contentType: 'image/jpeg',
		size: 1_562_661,
	});

	// A file -> another file

	await pickFiles(fileMetadata.getByRole('button', { name: 'Modifier' }), 'large-image.jpeg');

	await expect(fileMetadata).toHaveText(/792\sko/);
	await expect(fileMetadata).toHaveText(/large-image\.jpeg/);
	await expect(fileMetadata.getByRole('img', { name: 'large-image.jpeg' })).toHaveScreenshot({
		maxDiffPixelRatio: 0.01,
	});

	await app.wait('500ms'); // XXX: Wait for DB write

	// Old file should be deleted
	expect(await app.db.count('MetadataValueFile')).toBe(1);

	await expect(fileInDb()).resolves.toMatchObject({
		filename: 'large-image.jpeg',
		contentType: 'image/jpeg',
		size: 792_031,
	});

	// A file -> empty

	await fileMetadata.getByRole('button', { name: 'Supprimer cette valeur' }).click();

	await expect(fileMetadata).toHaveText(/Aucun fichier/);
	await expect(fileMetadata).not.toHaveText(/large-image\.jpeg/);

	await app.wait('500ms'); // XXX: Wait for DB write

	// File should be deleted
	expect(await app.db.count('MetadataValueFile')).toBe(0);

	const session = await app.db.session.byName('Test');
	if (!session) throw new Error('Session not found');

	expect(session.metadata).not.toHaveProperty([metadataKey]);
});

testKitchensink('can convert between units', async ({ page, app }) => {
	await app.settings.set({ debugMode: false });
	await chooseFirstSession(page);
	await goToSessionPage(page);
	const section = app.metadata.section('Has no default');
	const unitChanger = section.getByRole('button', {
		// XXX: When testing locally (headed or headless), it's "Utiliser une autre unité"
		// when running in CI, it's atm/Pa
		// go figure...
		name: /^(atm|Pa|Utiliser une autre unité)$/,
	});

	await expect(unitChanger).toHaveText('atm');
	await section.getByRole('textbox').fill('1');
	await section.getByRole('textbox').blur();
	await page.waitForTimeout(500);
	await chooseInDropdown(page, unitChanger, /^pascal$/);
	await expect(section.getByRole('textbox')).toHaveValue('101325');
	await expect(unitChanger).toHaveText('Pa');
});
