import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('$app/paths', () => ({
	asset: (path: string) => `https://cdn.example.com${path}`,
}));

import { sfx } from './sound.js';

class FakeAudio {
	static instances: FakeAudio[] = [];

	played = false;

	constructor(public url: string) {
		FakeAudio.instances.push(this);
	}

	play() {
		this.played = true;
		return Promise.resolve();
	}
}

beforeEach(() => {
	FakeAudio.instances = [];
	vi.stubGlobal('Audio', FakeAudio);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('sfx', () => {
	test('plays the timer-lap sound', () => {
		sfx('timer-lap');

		expect(FakeAudio.instances).toHaveLength(1);
		expect(FakeAudio.instances[0].url).toBe('https://cdn.example.com/timer-lap.mp3');
		expect(FakeAudio.instances[0].played).toBe(true);
	});

	test('plays the timer-finished sound', () => {
		sfx('timer-finished');

		expect(FakeAudio.instances[0].url).toBe('https://cdn.example.com/timer-finished.mp3');
		expect(FakeAudio.instances[0].played).toBe(true);
	});

	test('plays the low-battery sound', () => {
		sfx('low-battery');

		expect(FakeAudio.instances[0].url).toBe('https://cdn.example.com/low-battery.mp3');
		expect(FakeAudio.instances[0].played).toBe(true);
	});
});
