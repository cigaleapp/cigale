import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ms } from 'convert';

import { CaptureTimer } from '#lib/schemas/protocols.js';

vi.mock('@capacitor/haptics', () => ({
	Haptics: { impact: vi.fn().mockResolvedValue(undefined) },
	ImpactStyle: { Heavy: 'heavy', Medium: 'medium', Light: 'light' },
}));

vi.mock('@capawesome/capacitor-keep-awake', () => ({
	KeepAwake: {
		keepAwake: vi.fn().mockResolvedValue(undefined),
		allowSleep: vi.fn().mockResolvedValue(undefined),
	},
}));

vi.mock('#lib/sound.js', () => ({
	sfx: vi.fn(),
}));

vi.mock('#lib/settings.svelte.js', () => ({
	getSettings: () => ({ language: 'fr', timerSounds: false }),
}));

import { Timer, displayTimerConfig } from './timers.svelte.js';

const assertTimer = (config: Record<string, unknown>) => CaptureTimer.assert(config);

describe('Timer constructor', () => {
	test('throws when neither during nor within is set', () => {
		expect(() => new Timer(assertTimer({}))).toThrow(
			'neither capture.timers.during nor capture.timers.within is set'
		);
	});

	test('throws when every is longer than during', () => {
		expect(() => new Timer(assertTimer({ during: '10s', every: '20s' }))).toThrow(
			'is longer than capture.timers.during'
		);
	});

	test('throws when laps would be shorter than 100ms', () => {
		expect(() => new Timer(assertTimer({ during: '1s', every: '50ms' }))).toThrow(
			'laps of less than 100ms'
		);
	});

	test('treats a zero-duration within range as no duration', () => {
		// remaining() of a zero-length range is 0, which is falsy, so the
		// constructor reports that no duration is set at all.
		expect(() => new Timer(assertTimer({ within: '00:00-00:00' }))).toThrow(
			'neither capture.timers.during nor capture.timers.within is set'
		);
	});
});

describe('Timer lap computation', () => {
	test('lapDuration is the minimum of every and during/count', () => {
		const timer = new Timer(assertTimer({ during: '10s', every: '3s', count: 4 }));

		// min(3000, 10000/4) = 2500
		expect(timer.lapDuration).toBe(2500);
		expect(timer.lapsTotalCount).toBe(4);
	});

	test('lapDuration falls back to during when there is no every', () => {
		const timer = new Timer(assertTimer({ during: '10s', count: 2 }));

		expect(timer.lapDuration).toBe(5000);
		expect(timer.lapsTotalCount).toBe(2);
	});

	test('timeResolution depends on the lap duration', () => {
		// lapDuration 3s (<= 1h) -> 10ms
		expect(new Timer(assertTimer({ during: '10s', every: '3s' })).timeResolution).toBe(
			ms('10ms')
		);
		// lapDuration 6h (> 1h, <= 7h) -> 500ms
		expect(new Timer(assertTimer({ during: '12h', every: '6h' })).timeResolution).toBe(
			ms('500ms')
		);
		// lapDuration 12h (> 7h) -> 30s
		expect(new Timer(assertTimer({ during: '24h', every: '12h' })).timeResolution).toBe(
			ms('30s')
		);
	});
});

describe('Timer.withinRange', () => {
	beforeEach(() => {
		vi.useFakeTimers().setSystemTime(new Date('2025-06-15T12:00:00Z'));
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	test('is true when there is no within range', () => {
		const timer = new Timer(assertTimer({ during: '10s' }));
		expect(timer.withinRange()).toBe(true);
	});

	test('is false outside the within range', () => {
		const timer = new Timer(assertTimer({ within: '00:00-00:01' }));
		expect(timer.withinRange()).toBe(false);
	});

	test('is true inside the within range', () => {
		const timer = new Timer(assertTimer({ within: '11:00-13:00' }));
		expect(timer.withinRange()).toBe(true);
	});
});

describe('Timer.formatMessage', () => {
	test('renders the start message with the timer state', () => {
		const timer = new Timer(assertTimer({ during: '10s', every: '5s' }));
		expect(timer.formatMessage(timer.config.messages.start)).toBe('Démarré');
	});

	test('renders the status message with the lap counts', () => {
		const timer = new Timer(assertTimer({ during: '10s', every: '5s' }));
		timer.laps = 2;
		expect(timer.formatMessage(timer.config.messages.status[0])).toBe('2/2');
	});
});

describe('displayTimerConfig', () => {
	test('shows the shoot mode, lap and total duration', () => {
		const config = assertTimer({
			shoot: 'on-timer',
			count: 3,
			duration: '2s',
			every: '5s',
			during: '15s',
		});

		expect(displayTimerConfig(config)).toBe('[A] 3×2s/5s (15s)');
	});

	test('shows the default lap of 1 when there is no lap info', () => {
		// Without count/duration/every the lap falls back to '1', so the
		// total is always shown in parentheses.
		const config = assertTimer({ during: '15s' });
		expect(displayTimerConfig(config)).toBe(' 1 (15s)');
	});

	test('shows the within range in the total', () => {
		const config = assertTimer({ during: '15s', within: '09:00-17:00' });
		expect(displayTimerConfig(config)).toBe(' 1 (15s09:00-17:00)');
	});

	test('shows only the lap when there is no total', () => {
		// No during and no within: the total is empty, so only the lap is shown.
		// (The Timer constructor would reject such a config, but
		// displayTimerConfig is a pure function of the config.)
		const config = assertTimer({ every: '5s' });
		expect(displayTimerConfig(config)).toBe('1/5s');
	});
});
