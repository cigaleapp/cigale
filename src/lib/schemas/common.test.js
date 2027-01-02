import { describe, expect, test } from 'vitest';

import { AudioDimensions, HourRange, ImageDimensions, MediaKind, MillisecondsLiteral } from './common.js';

describe('MillisecondsLiteral', () => {
	test('converts literals to milliseconds', () => {
		expect(MillisecondsLiteral.assert('500ms')).toBe(500);
		expect(MillisecondsLiteral.assert('5s')).toBe(5000);
		expect(MillisecondsLiteral.assert('1min')).toBe(60000);
		expect(MillisecondsLiteral.assert('1h')).toBe(3600000);
		expect(MillisecondsLiteral.assert('1.5s')).toBe(1500);
	});

	test('rejects concatenated multi-unit literals', () => {
		// The regex accepts "1min30s" but convertMany cannot split it
		expect(() => MillisecondsLiteral.assert('1min30s')).toThrow();
	});

	test('rejects unsupported units', () => {
		expect(() => MillisecondsLiteral.assert('5d')).toThrow();
	});
});

describe('HourRange', () => {
	test('parses start and end times', () => {
		const range = HourRange.assert('09:00-17:30');
		expect(range.toString()).toBe('09:00-17:30');
		expect(range.start).toEqual({ hours: 9, minutes: 0 });
		expect(range.end).toEqual({ hours: 17, minutes: 30 });
	});

	test('rejects malformed ranges', () => {
		expect(() => HourRange.assert('9:00-17:00')).toThrow();
		expect(() => HourRange.assert('09:00')).toThrow();
		expect(() => HourRange.assert('09:00-17:00-18:00')).toThrow();
	});

	test('computes the duration from a base date', () => {
		const range = HourRange.assert('09:00-17:00');
		const base = new Date('2025-06-15T00:00:00Z');
		expect(range.duration(base)).toBe(8 * 3600 * 1000);
	});

	test('reify sets the hours and minutes on the base date', () => {
		const range = HourRange.assert('09:00-17:30');
		const base = new Date('2025-06-15T12:00:00Z');
		const { start, end } = range.reify(base);
		expect(start.getUTCHours()).toBe(9);
		expect(start.getUTCMinutes()).toBe(0);
		expect(end.getUTCHours()).toBe(17);
		expect(end.getUTCMinutes()).toBe(30);
	});

	test('remaining returns the time left until the end of the range', () => {
		const range = HourRange.assert('00:00-23:59');
		const remaining = range.remaining();
		expect(remaining).toBeGreaterThan(0);
		expect(remaining).toBeLessThanOrEqual(24 * 3600 * 1000);
	});

	test('within checks a date against the range for that day', () => {
		const range = HourRange.assert('09:00-17:00');
		expect(range.within(new Date('2025-06-15T10:00:00Z'))).toBe(true);
		expect(range.within(new Date('2025-06-15T08:00:00Z'))).toBe(false);
		expect(range.within(new Date('2025-06-15T18:00:00Z'))).toBe(false);
	});
});

describe('AudioDimensions', () => {
	test('accepts duration and sample rate', () => {
		expect(AudioDimensions.assert({ duration: 1000, sampleRate: 44100 })).toEqual({
			duration: 1000,
			sampleRate: 44100,
		});
	});

	test('rejects missing fields', () => {
		expect(() => AudioDimensions.assert({ duration: 1000 })).toThrow();
		expect(() => AudioDimensions.assert({ sampleRate: 44100 })).toThrow();
	});
});

describe('MediaKind', () => {
	test('accepts image and audio', () => {
		expect(MediaKind.assert('image')).toBe('image');
		expect(MediaKind.assert('audio')).toBe('audio');
	});

	test('rejects other kinds', () => {
		expect(() => MediaKind.assert('video')).toThrow();
	});
});

describe('ImageDimensions', () => {
	test('adds the aspect ratio', () => {
		expect(ImageDimensions.assert({ width: 100, height: 50 })).toEqual({
			width: 100,
			height: 50,
			aspectRatio: 2,
		});
	});

	test('rejects non-positive dimensions', () => {
		expect(() => ImageDimensions.assert({ width: 0, height: 50 })).toThrow();
		expect(() => ImageDimensions.assert({ width: 100, height: -1 })).toThrow();
	});
});
