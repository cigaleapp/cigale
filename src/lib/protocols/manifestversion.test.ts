import { describe, expect, test } from 'vitest';

import manifestVersion from './current-version.json' with { type: 'json' };
import { manifestVersionsCompatible } from './manifestversion.js';

const { major, minor } = manifestVersion;

describe('manifestVersionsCompatible', () => {
	test('accepts the version the app is running under', () => {
		expect(manifestVersionsCompatible(`${major}.${minor}`)).toBe(true);
	});

	test('accepts older minors of the same major', () => {
		expect(manifestVersionsCompatible(`${major}.0`)).toBe(true);
	});

	test('rejects newer minors of the same major', () => {
		expect(manifestVersionsCompatible(`${major}.${minor + 1}`)).toBe(false);
		expect(manifestVersionsCompatible(`${major}.${minor + 5}`)).toBe(false);
	});

	test('rejects other majors, even when their minor is lower', () => {
		expect(manifestVersionsCompatible(`${major + 1}.0`)).toBe(false);
	});
});
