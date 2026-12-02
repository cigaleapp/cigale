import { describe, expect, test } from 'vitest';

import { CaptureTimer, Protocol } from './protocols.js';

const baseProtocol = {
	id: 'com.example.test',
	name: 'Test Protocol',
	description: 'A test protocol',
	metadata: [],
	authors: [],
};

describe('CaptureTimer', () => {
	test('applies the defaults', () => {
		const timer = CaptureTimer.assert({});

		expect(timer.name).toBe('');
		expect(timer.for).toEqual(['photo', 'sound']);
		expect(timer.shoot).toBe('manually');
		expect(timer.messages.lap.toJSON()).toBe('');
		expect(timer.messages.start.toJSON()).toBe('Démarré');
		expect(timer.messages.end.toJSON()).toBe('Fini');
		expect(timer.messages.status.map((s) => s.toJSON())).toEqual([
			'{{ laps.doneCount }}/{{ laps.totalCount }}',
			'{{ formatDurationStopwatch total.remainingMs }}',
		]);
	});

	test('renders message templates', () => {
		const timer = CaptureTimer.assert({});
		const data = {
			laps: { totalCount: 10, doneCount: 2, currentNo: 3, remainingCount: 8, currentRemainingMs: 1000 },
			total: { durationMs: 50000, remainingMs: 48000 },
		};

		expect(timer.messages.start.render(data)).toBe('Démarré');
		expect(timer.messages.status[0].render(data)).toBe('2/10');
	});

	test('accepts a timer for sound only', () => {
		const timer = CaptureTimer.assert({
			for: ['sound'],
			shoot: 'on-timer',
			every: '5s',
			count: 10,
			duration: '2s',
		});

		expect(timer.for).toEqual(['sound']);
		expect(timer.shoot).toBe('on-timer');
		expect(timer.every).toBe(5000);
		expect(timer.count).toBe(10);
		expect(timer.duration).toBe(2000);
	});

	test('accepts a within hour range', () => {
		const timer = CaptureTimer.assert({
			during: '1h',
			within: '09:00-17:00',
		});

		expect(timer.during).toBe(3600000);
		expect(timer.within.toString()).toBe('09:00-17:00');
	});

	test('rejects an invalid shoot mode', () => {
		expect(() => CaptureTimer.assert({ shoot: 'auto' })).toThrow();
	});

	test('rejects an invalid media kind in for', () => {
		expect(() => CaptureTimer.assert({ for: ['video'] })).toThrow();
	});
});

describe('Protocol.media', () => {
	test('defaults to both image and audio', () => {
		const protocol = Protocol.assert(baseProtocol);
		expect(protocol.media).toEqual({ types: ['image', 'audio'] });
	});

	test('accepts a custom media list', () => {
		const protocol = Protocol.assert({ ...baseProtocol, media: { types: ['audio'] } });
		expect(protocol.media).toEqual({ types: ['audio'] });
	});

	test('rejects an invalid media kind', () => {
		expect(() =>
			Protocol.assert({ ...baseProtocol, media: { types: ['video'] } })
		).toThrow();
	});
});

describe('Protocol.capture.timers', () => {
	test('accepts capture timers', () => {
		const protocol = Protocol.assert({
			...baseProtocol,
			capture: {
				timers: [
					{ name: 'Every 5s', for: ['sound'], shoot: 'on-timer', every: '5s', duration: '2s' },
				],
			},
		});

		expect(protocol.capture.timers).toHaveLength(1);
		expect(protocol.capture.timers[0].every).toBe(5000);
	});
});
