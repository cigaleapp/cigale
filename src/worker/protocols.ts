/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import { compareProtocolWithUpstream } from '#lib/protocols.js';
import { importProtocol } from '#lib/protocols/import.js';

import { openDatabase, swarp } from './index.js';

swarp.importProtocol(async ({ source, id }, onProgress) => {
	// ri:* icons to preload from Iconify API. See MetadataEnumVariant's "icon" field.
	const iconsToPreload = new Set<string>();

	// TODO: iconsToPreload? or maybe we dont really need it? idk
	const db = await openDatabase();

	const manifest = await importProtocol(db, source, {
		ensureIdIs: id,
		async onProgress(protocol, phase, done, total) {
			await onProgress?.({ protocol, phase, done, total });
		},
	});

	return {
		id: manifest.id,
		iconsToPreload: [...iconsToPreload],
	};
});

swarp.diffProtocolWithRemote(async ({ protocolId }, onProgress) => {
	const db = await openDatabase();

	const protocol = await db.get('Protocol', protocolId);
	if (!protocol) throw new Error(`Protocol with ID ${protocolId} not found`);

	const changes = await compareProtocolWithUpstream(db, protocolId, { onProgress });

	protocol.dirty = changes.length > 0;

	await db.put('Protocol', protocol);

	return { dirty: protocol.dirty, changes };
});

swarp.hasUpgradeAvailable(async ({ id, version, source }) => {
	const response = await fetchHttpRequest(source, {
		cachebust: true,
		headers: {
			Accept: 'application/json, application/yaml',
		},
	});

	const protocol = ExportedProtocol.in
		.pick('id', 'version')
		.assert(await parseYAMLorJSON(response));

	if (!protocol.version) throw new Error("Le protocole n'a plus de version");
	if (protocol.id !== id) throw new Error("Le protocole a changé d'identifiant");

	return {
		upToDate: protocol.version <= version,
		newVersion: protocol.version,
	};
});
