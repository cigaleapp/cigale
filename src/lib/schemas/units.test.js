import { describe, expect, test } from 'vitest';

import { availableUnitsFor, displayUnit, findUnit, NumberWithUnitLiteral, unitKind } from './units.js';

describe('NumberWithUnitLiteral', () => {
	test('converts a single number+unit to the base unit', () => {
		const Hz = NumberWithUnitLiteral('Hz', ['Hz', 'kHz']);
		expect(Hz.assert('1000Hz')).toBe(1000);
		expect(Hz.assert('44.1kHz')).toBe(44100);
		expect(Hz.assert('44100Hz')).toBe(44100);
	});

	test('rejects a bare number (the unit is required)', () => {
		const Hz = NumberWithUnitLiteral('Hz', ['Hz', 'kHz']);
		expect(() => Hz.assert('44100')).toThrow();
	});

	test('rejects unknown units', () => {
		const Hz = NumberWithUnitLiteral('Hz', ['Hz', 'kHz']);
		expect(() => Hz.assert('1000MHz')).toThrow();
	});

	test('rejects malformed literals', () => {
		const ms = NumberWithUnitLiteral('ms', ['ms', 's']);
		expect(() => ms.assert('')).toThrow();
		expect(() => ms.assert('abc')).toThrow();
		expect(() => ms.assert('1.2.3s')).toThrow();
	});

	test('allowMultiple: a single number+unit still works', () => {
		const ms = NumberWithUnitLiteral('ms', ['ms', 's', 'min', 'h'], { allowMultiple: true });
		expect(ms.assert('500ms')).toBe(500);
		expect(ms.assert('1min')).toBe(60000);
	});

	test('allowMultiple: concatenated multi-unit literals are rejected', () => {
		// The regex accepts "1min30s" but convertMany cannot split it
		// ("min30s" is read as one unit), so it throws.
		const ms = NumberWithUnitLiteral('ms', ['ms', 's', 'min', 'h'], { allowMultiple: true });
		expect(() => ms.assert('1min30s')).toThrow();
		expect(() => ms.assert('1h1min')).toThrow();
	});

	test('without allowMultiple, concatenated units are rejected', () => {
		const ms = NumberWithUnitLiteral('ms', ['ms', 's', 'min', 'h']);
		expect(() => ms.assert('1min30s')).toThrow();
	});
});

describe('findUnit', () => {
	test('finds a unit by name', () => {
		expect(findUnit('hertz')).toBeDefined();
	});

	test('finds a unit by symbol', () => {
		expect(findUnit('Hz')).toBeDefined();
	});

	test('returns undefined for unknown units', () => {
		expect(findUnit('not-a-unit')).toBeUndefined();
	});
});

describe('displayUnit', () => {
	test('returns name and symbol', () => {
		expect(displayUnit('Hz')).toEqual({ name: 'hertz', symbol: 'Hz' });
	});

	test('special-cases temperature symbols', () => {
		expect(displayUnit('C')).toEqual({ name: 'celsius', symbol: '°C' });
		expect(displayUnit('F')).toEqual({ name: 'fahrenheit', symbol: '°F' });
	});

	test('returns empty strings for unknown units', () => {
		expect(displayUnit('not-a-unit')).toEqual({ name: '', symbol: '' });
	});
});

describe('unitKind', () => {
	test('returns the conversion kind for a unit', () => {
		expect(unitKind('Hz')).toBe(5);
	});

	test('returns undefined for unknown units', () => {
		expect(unitKind('not-a-unit')).toBeUndefined();
	});
});

describe('availableUnitsFor', () => {
	test('returns the units of the same kind', () => {
		const units = availableUnitsFor('Hz');
		expect(units).toContain('hertz');
		expect(units).toContain('kilohertz');
		expect(units).toContain('megahertz');
	});

	test('returns an empty array for unknown units', () => {
		expect(availableUnitsFor('not-a-unit')).toEqual([]);
	});
});
