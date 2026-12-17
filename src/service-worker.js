/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import { ms } from 'convert';

import { version } from '$app/env';
import { assets, immutable, prerendered } from '$app/manifest';

// Create a unique cache name for this deployment
const CACHE = `cache-${version}`;
// Models are cached independently of the version
const MODELS_CACHE = `cache-models`;
// Icon data from Iconfiy API can be cached indefinitely
const ICONS_CACHE = `cache-icons`;
// Memoize requests to OpenStreetMap's Nominatim API for forward or reverse geocoding, cuz we're nice
const NOMINATIM_API_CACHE = `cache-nominatim-api`;
// Cache map tiles
const MAP_TILES_CACHE = `cache-map-tiles`;

const ASSETS = [...assets, ...immutable, ...prerendered]
	.map((p) => p.path)
	.filter((u) =>
		// Prevent trying to cache app://-/ URLs when running with Electron
		/^https?:\/\//.test(u)
	);

const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));

sw.addEventListener('install', (event) => {
	// Create a new cache and add all files to it
	async function addFilesToCache() {
		const cache = await caches.open(CACHE);
		await cache.addAll(ASSETS);
	}

	event.waitUntil(addFilesToCache().then(async () => sw.skipWaiting()));
});

sw.addEventListener('activate', (event) => {
	console.info(`Actinvating sw version ${version}`);
	// Remove previous cached data from disk
	async function deleteOldCaches() {
		for (const key of await caches.keys()) {
			if (![CACHE, MODELS_CACHE].includes(key)) await caches.delete(key);
		}
	}

	event.waitUntil(deleteOldCaches().then(async () => sw.clients.claim()));
});

sw.addEventListener('fetch', (/** @type {FetchEvent} */ event) => {
	// ignore POST requests etc.
	if (event.request.method !== 'GET') return;
	const u = new URL(event.request.url);
	if (u.hostname === 'ecosignal.gwen.works') return;

	async function respond() {
		let url = new URL(event.request.url);

		if (url.searchParams.get('x-cigale-cache-as') === 'model') {
			return tryCache(event.request, MODELS_CACHE);
		}

		if (url.hostname === 'api.iconify.design') {
			return tryCache(event.request, ICONS_CACHE);
		}

		if (url.hostname === 'nominatim.openstreetmap.org') {
			// Cache Nominatim API responses for a month, since the underlying OSM data doesn't change super frequently but we still want to be nice to their servers
			return tryCache(event.request, NOMINATIM_API_CACHE, ms('1 month'));
		}

		if (url.hostname.endsWith('.cartocdn.com')) {
			return tryCache(event.request, MAP_TILES_CACHE, ms('1 year'));
		}

		// for everything else, try the network first, but
		// fall back to the cache if we're offline
		try {
			const response = await fetch(event.request);

			// if we're offline, fetch can return a value that is not a Response
			// instead of throwing - and we can't pass this non-Response to respondWith
			if (!(response instanceof Response)) {
				throw new Error('invalid response from fetch');
			}

			// HTTP 206 Partial Content are not cacheable in firefox
			// but it just causes an error which is fine
			if (response.ok) {
				const cache = await caches.open(CACHE);
				cache.put(event.request, response.clone());
			}

			return response;
		} catch (err) {
			const cache = await caches.open(CACHE);
			const response = await cache.match(event.request);

			if (response) {
				return response;
			}

			// if there's no cache, then just error out
			// as there is nothing we can do to respond to this request
			throw err;
		}
	}

	event.respondWith(respond());
});

/**
 *
 * @param {Request} request
 * @param {string} cacheName
 * @param {number} [_maxAge] max age in milliseconds for cached entries, if not provided cached entries will never expire (TODO not implemented yet, needs storing the entry's timestamps in IDB, as we cant touch the requests)
 */
async function tryCache(request, cacheName, _maxAge) {
	const cache = await caches.open(cacheName);
	const match = await cache.match(request.url);

	if (match) {
		console.debug(`Serving ${request.url} from ${cacheName} cache`);
		return match;
	}

	if (!_maxAge) {
		console.warn(`${request.url} not found in ${cacheName} cache, fetching from network`);
	}

	const response = await fetch(request);

	// if we're offline, fetch can return a value that is not a Response
	// instead of throwing - and we can't pass this non-Response to respondWith
	if (!(response instanceof Response)) {
		throw new Error('invalid response from fetch');
	}

	// Partial content (http ranges) aren't cacheable
	if (response.status === 206) {
		return response;
	}

	if (response.ok) {
		const cache = await caches.open(cacheName);

		cache.put(request, response.clone());
	}

	return response;
}
