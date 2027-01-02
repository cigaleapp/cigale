/// <reference types="vitest" />
import { readFileSync } from 'node:fs';

import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import arkenv from 'arkenv';
import { type } from 'arktype';
import postcssPresetEnv from 'postcss-preset-env';
import icons from 'unplugin-icons/vite';
import { analyzer } from 'vite-bundle-analyzer';
import crossOriginIsolation from 'vite-plugin-cross-origin-isolation';
import mkcert from 'vite-plugin-mkcert';
import { defineConfig } from 'vitest/config';
import { wuchale } from 'wuchale/vite';

const env = arkenv(
	{
		'PR_NUMBER?': 'string.integer.parse | ""',
		BASE_PATH: '"" | /^\\// = ""',
		BUILD_COMMIT: 'string = "dev"',
		ELECTRON_BUILD: 'boolean = false',
		SVELTE_FALLBACK_PAGE: 'string = "index.html"',
		GITHUB_ACTIONS: 'boolean = false',
		BUNDLE_ANALYZER: type
			.enumerated('json', 'server', 'static')
			.array()
			.default(() => []),
		VITEST: 'boolean = false',
		HTTPS_DEV: 'boolean = false',
		DEBUG: type('string|boolean').pipe(Boolean).default(false),
		/** Required for mobile app, since window.location.origin returns localhost */
		WEB_ORIGIN: 'string.url = "https://cigaleapp.github.io"',
		PROTOCOL_REGISTRY_URLS: type('string.url[]').default(() => [
			'https://cigale-protocols-biodimedia-data-terra.ai.meso.umontpellier.fr/registry.json',
		]),
	},
	{
		arrayFormat: 'comma',
	}
);

if (env.BUNDLE_ANALYZER.length > 0) {
	console.info('Analyzing bundle with modes', env.BUNDLE_ANALYZER);
}

export default defineConfig({
	legacy: {
		// FIXME: Needed for natural-regex
		inconsistentCjsInterop: true,
	},
	test: {
		environment: 'jsdom',
		// Node 26 enables the Web Storage API by default: its global
		// `localStorage`/`sessionStorage` evaluate to `undefined` unless
		// `--localstorage-file` is passed, and Vitest v4 keeps Node's own
		// globals for keys that already exist on Node's global instead of
		// jsdom's ones (`localStorage`/`sessionStorage` aren't in its list of
		// jsdom keys), so tests would see an `undefined` `localStorage`.
		// Disable Web Storage in the test workers so jsdom's implementations
		// are used instead.
		// Fixed upstream in Vitest v5 (vitest-dev/vitest#10293), can be
		// removed once we upgrade.
		execArgv: 'localStorage' in globalThis ? ['--no-experimental-webstorage'] : [],
		include: [
			'src/lib/**/*.test{.svelte,}.{js,ts}',
			'src/routes/**/*.test{.svelte,}.{js,ts}',
			'src/routes/**/utils.js',
		],
		includeSource: [
			'src/lib/**/*{.svelte,}.{js,ts}',
			'scripts/generate-json-schemas.js',
			'src/routes/**/utils.js',
		],
		reporters: env.GITHUB_ACTIONS ? ['dot', 'github-actions', 'html'] : ['default'],
		globalSetup: './vitest-timezone.js',
		setupFiles: ['@vitest/web-worker', './vitest-setup.js'],
		coverage: {
			reporter: ['json-summary', 'json', 'html'],
			reportOnFailure: true,
			include: ['src/lib/**/*{.svelte,}.{js,ts}', 'src/routes/**/utils.js'],
		},
	},
	server: {
		// Custom DNS to network-local IP address
		// to have network-local https via mkcert
		allowedHosts: ['stealth.local'],
		cors: {
			origin: '*',
		},
		fs: {
			allow: ['./bun.lock'],
		},
	},
	define: {
		'import.meta.vitest': 'undefined',
		'import.meta.env.buildCommit': JSON.stringify(env.BUILD_COMMIT),
		'import.meta.env.previewingPrNumber': JSON.stringify(env.PR_NUMBER || null),
		'import.meta.env.webOrigin': JSON.stringify(env.WEB_ORIGIN),
		'import.meta.env.protocolRegistryUrls': JSON.stringify(
			JSON.stringify(env.PROTOCOL_REGISTRY_URLS)
		),
		'import.meta.env.androidNativeCodeVersion': JSON.stringify(
			readFileSync('android/.native-code-version', {
				encoding: 'utf8',
			})
		),
	},
	worker: {
		format: 'es',
		plugins: () => [svelte()],
	},
	resolve: env.VITEST ? { conditions: ['browser'] } : {},
	assetsInclude: ['**/*.wasm'],
	optimizeDeps: {
		exclude: ['onnxruntime-web', 'turbo_exif', 'fetch-progress', 'libraw-wasm'],
	},
	build: {
		minify: !env.DEBUG,
		sourcemap: env.DEBUG ? 'inline' : false,
	},
	css: {
		postcss: {
			plugins: [postcssPresetEnv({ browsers: 'baseline widely available, >1%' })],
		},
	},
	plugins: [
		...env.BUNDLE_ANALYZER.map((mode) =>
			analyzer({
				analyzerMode: mode,
				openAnalyzer: false,
			})
		),
		icons({
			compiler: 'svelte',
			defaultClass: 'icon',
		}),

		// FIXME Wuchale doesnt play well with Vitest for now
		env.VITEST ? undefined : wuchale(),

		sveltekit({
			extensions: ['.svelte', '.svx'],
			compilerOptions: { experimental: { async: true } },
			version: { name: env.BUILD_COMMIT },
			adapter: adapter({
				pages: env.ELECTRON_BUILD ? '.vite/build/sveltekit' : 'public',
				fallback: env.SVELTE_FALLBACK_PAGE,
			}),
			prerender: { entries: ['*', '/.well-known/assetlinks.json'] },
			paths: {
				base: env.BASE_PATH,
			},
		}),

		crossOriginIsolation(),
		env.HTTPS_DEV ? mkcert() : undefined,
	],
});
