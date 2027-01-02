import * as idb from '#lib/idb.svelte.js';
import { deleteImageOrSound } from '#lib/images.js';
import { clearMetadataOptionsCache } from '#lib/metadata/storage.js';
import { deleteObservation } from '#lib/observations.js';
import { withQueue } from '#lib/queue.svelte.js';
import { binaryStorage } from '#lib/storage/index.js';
import { BINARY_STORAGE_AREAS } from '#lib/storage/types.js';
import { openTransaction } from '#lib/transactions.js';
import { uiState } from '#lib/uistate.svelte.js';
import { undo } from '#lib/undo.svelte.js';

/**
 *
 * @param {string} sessionId
 */
export async function deleteSession(sessionId) {
	await openTransaction(
		['Session', 'Observation', 'Image', 'ImageFile', 'ImagePreviewFile', 'Sound', 'AudioFile'],
		{ mode: 'readwrite' },
		async (tx, { afterwards }) => {
			tx.objectStore('Session').delete(sessionId);

			const obs = await tx.objectStore('Observation').index('sessionId').getAll(sessionId);

			for (const o of obs) {
				await deleteObservation(o.id, { tx, recursive: true });
			}

			const images = await tx.objectStore('Image').index('sessionId').getAll(sessionId);
			const sounds = await tx.objectStore('Sound').index('sessionId').getAll(sessionId);

			for (const { id } of [...images, ...sounds]) {
				await deleteImageOrSound(id, tx, true);
			}

			afterwards(async () => {
				for (const area of BINARY_STORAGE_AREAS) {
					await binaryStorage.clear({ sessionId, area }).catch(() => {});
				}
			});
		}
	);
}

/**
 * @param {string | null} id id of the session to switch to, or null to close it
 */
export async function switchSession(id) {
	const previousProtocolId = uiState.currentProtocolId;
	await uiState.setCurrentSession(id);
	uiState.clearPreviewURLs();
	undo.clear();
	withQueue((q) => q.cancelAll('La session a été fermée'));
	await idb.tables.initialize(id, { sessionOnly: true });
	if (id) void idb.tables.Session.update(id, 'openedAt', new Date().toISOString());
	if (uiState.currentProtocolId !== previousProtocolId) {
		clearMetadataOptionsCache();
	}
}

const LOCALSTORAGE_SESSION_ID_KEY = 'currentSessionId';

export function getCurrentSessionId() {
	return localStorage.getItem(LOCALSTORAGE_SESSION_ID_KEY);
}

/**
 *
 * @param {string|null} id
 */
export function setCurrentSessionId(id) {
	if (id === null) {
		localStorage.removeItem('currentSessionId');
	} else {
		localStorage.setItem('currentSessionId', id);
	}
}
