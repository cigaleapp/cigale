import type {
	PlaywrightTestArgs,
	PlaywrightTestOptions,
	PlaywrightWorkerArgs,
	PlaywrightWorkerOptions,
} from '@playwright/test';

export type PlaywrightBuiltinFixtures = PlaywrightTestArgs &
	PlaywrightTestOptions &
	PlaywrightWorkerArgs &
	PlaywrightWorkerOptions;
