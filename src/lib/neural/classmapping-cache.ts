import { openDB, type IDBPDatabase } from 'idb';

/**
 * Offline cache for resolved classmappings, stored in its own IndexedDB
 * database (separate from the main app database).
 *
 * Classmappings are fetched with HTTP range requests and can be very large,
 * so once a classmapping has been resolved against the metadata options DB,
 * we store the final `Array<string | null>` (metadata option keys, indexed by
 * output neuron) and reuse it directly on subsequent loads, even offline.
 */

const DB_NAME = 'cigale-classmappings';
const DB_VERSION = 2;
const STORE = 'classmappings';

/** Entries not hit for this long are purged */
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;

/**
 * A cached classmapping: the final resolved classes, indexed by output layer
 * neuron. `null` means the class didn't match any metadata option.
 */
export interface CachedClassmapping {
	/** Cache key identifying the classmapping config */
	key: string;
	/** Resolved class names per neuron */
	classes: (string | null)[];
	/** Timestamp of the last cache hit or write */
	lastUsedAt: number;
}

let _db: IDBPDatabase | undefined;

function openCacheDb(): Promise<IDBPDatabase> {
	_db ??= openDB(DB_NAME, DB_VERSION, {
		upgrade(db, oldVersion, _newVersion, tx) {
			if (oldVersion < 1 && !db.objectStoreNames.contains(STORE)) {
				db.createObjectStore(STORE, { keyPath: 'key' });
			}
			if (oldVersion < 2) {
				// v1 stored `storedAt`; migrate it to `lastUsedAt` using the
				// versionchange transaction (a new one can't be opened here)
				void tx
					.objectStore(STORE)
					.openCursor()
					.then(async (cursor) => {
						while (cursor) {
							const value = cursor.value as CachedClassmapping & { storedAt?: number };
							if (value.lastUsedAt === undefined) {
								value.lastUsedAt = value.storedAt ?? 0;
								delete value.storedAt;
								await cursor.update(value);
							}
							cursor = await cursor.continue();
						}
					});
			}
		},
	});
	return _db;
}

/**
 * Read a cached classmapping, if present. A hit refreshes `lastUsedAt` so
 * recently-used entries survive purging.
 */
export async function getCachedClassmapping(key: string): Promise<CachedClassmapping | undefined> {
	const db = await openCacheDb();
	const entry = await db.get(STORE, key);
	if (entry) {
		entry.lastUsedAt = Date.now();
		await db.put(STORE, entry);
	}
	return entry;
}

/**
 * Store a resolved classmapping in the cache, then purge entries that haven't
 * been hit for a while.
 *
 * @param key cache key identifying the classmapping config
 * @param classes resolved class names per neuron
 */
export async function setCachedClassmapping(key: string, classes: (string | null)[]): Promise<void> {
	const db = await openCacheDb();
	await db.put(STORE, { key, classes, lastUsedAt: Date.now() });
	await purgeStaleEntries(db);
}

/** Remove a cached classmapping. */
export async function deleteCachedClassmapping(key: string): Promise<void> {
	const db = await openCacheDb();
	await db.delete(STORE, key);
}

/** Delete entries whose `lastUsedAt` is older than {@link MAX_AGE}. */
async function purgeStaleEntries(db: IDBPDatabase): Promise<void> {
	const cutoff = Date.now() - MAX_AGE;
	const tx = db.transaction(STORE, 'readwrite');
	let cursor = await tx.store.openCursor();
	while (cursor) {
		if (cursor.value.lastUsedAt < cutoff) {
			await cursor.delete();
		}
		cursor = await cursor.continue();
	}
	await tx.done;
}