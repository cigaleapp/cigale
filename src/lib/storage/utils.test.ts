import 'fake-indexeddb/auto';
import 'opfs-mock';

import { beforeEach, describe, expect, test, vi } from 'vitest';

import { nukeDatabase } from '#lib/idb.svelte.js';
import { imageFileId } from '#lib/images.js';

import { binaryStorage } from './index.js';
import {
	accessBytes,
	accessImages,
	byteSizeOfObject,
	createBytes,
	deleteObjectWithBytes,
	findFreeLocatorForObject,
	locateFileOfObject,
	locateImagesOfObject,
	locatorToPath,
	resolveObjectWithBytes,
	storeBytes,
} from './utils.js';

beforeEach(async () => {
	nukeDatabase();
	vi.restoreAllMocks();
	// FIXME: doesnt work...
	// resetMockOPFS();

	await navigator.storage.getDirectory().then((root) => root.remove({ recursive: true }));
});

const imagefile = {
	contentType: 'image/png',
	dimensions: { width: 24, height: 24 },
	filename: 'feur.png',
	sessionId: 'tung',
	id: imageFileId(),
	bytes: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer,
};

describe('locatorToPath', () => {
	test('with session id', () => {
		expect(
			locatorToPath({
				area: 'ImageFile',
				sessionId: 'tung',
				name: 'feur.png',
			})
		).toBe('ImageFile/tung/feur.png');
	});
});

describe('byteSizeOfObject', () => {
	test('with a legacy in-db object', async () => {
		expect(await byteSizeOfObject('ImageFile', imagefile)).toBe(8);
	});

	test('with bytes in binary storage', async () => {
		const object = await createBytes('ImageFile', imagefile);

		expect(await byteSizeOfObject('ImageFile', object)).toBe(8);
	});
});

describe('createBytes', () => {
	test('with a session-dependent table', async () => {
		const written = await createBytes('ImageFile', imagefile);

		expect(written).toMatchObject({
			filename: imagefile.filename,
			sessionId: imagefile.sessionId,
			bytes: 'migrated',
		});

		const actual = await binaryStorage.bytes({
			area: 'ImageFile',
			sessionId: imagefile.sessionId,
			name: imagefile.filename,
		});

		expect(actual).toBeInstanceOf(ArrayBuffer);
		// expect(actual.byteLength).toBe(8);

		expect([...new Uint8Array(actual)]).toStrictEqual([
			...new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
		]);
	});

	// TODO: once we have a non-session-dependent table lol
});

describe('accessBytes', () => {
	test('with bytes in legacy in-db storage', async () => {
		expect(
			await accessBytes('ImageFile', {
				sessionId: 'tung',
				filename: 'feur.png',
				bytes: new Uint8Array([9, 8, 7]).buffer,
			})
		).toEqual(new Uint8Array([9, 8, 7]).buffer);
	});

	test('with bytes migrated in binary storage', async () => {
		const bytes = new Uint8Array([5, 4, 3]).buffer;
		const spy = vi.spyOn(binaryStorage, 'bytes').mockResolvedValueOnce(bytes);

		expect(
			await accessBytes('ImageFile', {
				sessionId: 'tung',
				filename: 'feur.png',
				bytes: 'migrated',
			})
		).toBe(bytes);
		expect(spy).toHaveBeenCalledWith({
			area: 'ImageFile',
			sessionId: 'tung',
			name: 'feur.png',
		});
	});
});

describe('storeBytes', () => {
	test('writes bytes to binary storage and returns migrated', async () => {
		const spy = vi.spyOn(binaryStorage, 'write').mockResolvedValueOnce(undefined);
		const content = new File([new Uint8Array([1, 2, 3]).buffer], 'feur.png', {
			type: 'image/png',
		});

		expect(
			await storeBytes(
				'ImageFile',
				{
					filename: 'feur.png',
					sessionId: 'tung',
					bytes: content,
					contentType: 'image/png',
					dimensions: { width: 24, height: 24 },
					id: 'img-1',
				},
				content
			)
		).toBe('migrated');
		expect(spy).toHaveBeenCalledWith(
			{
				area: 'ImageFile',
				sessionId: 'tung',
				name: 'feur.png',
			},
			content
		);
	});
});

describe('resolveObjectWithBytes', () => {
	test('returns undefined when the database has no object', async () => {
		const db = { get: vi.fn().mockResolvedValueOnce(undefined) } as const;

		expect(await resolveObjectWithBytes(db, 'ImageFile', 'missing')).toBeUndefined();
	});

	test('resolves migrated bytes through binary storage', async () => {
		const bytes = new Uint8Array([4, 5, 6]).buffer;
		const db = {
			get: vi.fn().mockResolvedValueOnce({
				id: 'abc',
				filename: 'feur.png',
				sessionId: 'tung',
				bytes: 'migrated',
			}),
		} as const;
		const spy = vi.spyOn(binaryStorage, 'bytes').mockResolvedValueOnce(bytes);

		expect(await resolveObjectWithBytes(db, 'ImageFile', 'abc')).toMatchObject({
			id: 'abc',
			filename: 'feur.png',
			sessionId: 'tung',
			bytes,
		});
		expect(spy).toHaveBeenCalledWith({
			area: 'ImageFile',
			sessionId: 'tung',
			name: 'feur.png',
		});
	});
});

describe('locateFileOfObject', () => {
	test('builds a locator from the object', () => {
		expect(locateFileOfObject('AudioFile', { filename: 'sound.wav', sessionId: 'tung' })).toEqual({
			area: 'AudioFile',
			sessionId: 'tung',
			name: 'sound.wav',
		});
	});

	test('omits the session id when the object has none', () => {
		expect(locateFileOfObject('AudioFile', { filename: 'sound.wav' })).toEqual({
			area: 'AudioFile',
			sessionId: undefined,
			name: 'sound.wav',
		});
	});
});

describe('locateImagesOfObject', () => {
	test('builds full and preview spectrogram locators', () => {
		expect(
			locateImagesOfObject({
				area: 'AudioFile',
				sessionId: 'tung',
				name: 'sound.wav',
			})
		).toEqual({
			full: {
				area: '.audio_spectrograms/full',
				sessionId: 'tung',
				name: 'sound.png',
			},
			preview: {
				area: '.audio_spectrograms/preview',
				sessionId: 'tung',
				name: 'sound.png',
			},
		});
	});
});

describe('findFreeLocatorForObject', () => {
	test('delegates to binaryStorage.findFree', async () => {
		const free = { area: 'AudioFile', sessionId: 'tung', name: 'sound_1.wav' };
		const spy = vi.spyOn(binaryStorage, 'findFree').mockResolvedValueOnce(free);

		expect(
			await findFreeLocatorForObject('AudioFile', { filename: 'sound.wav', sessionId: 'tung' })
		).toBe(free);
		expect(spy).toHaveBeenCalledWith({
			area: 'AudioFile',
			sessionId: 'tung',
			name: 'sound.wav',
		});
	});
});

describe('accessImages', () => {
	test('reads the full spectrogram', async () => {
		const bytes = new Uint8Array([1, 2]).buffer;
		const spy = vi.spyOn(binaryStorage, 'bytes').mockResolvedValueOnce(bytes);

		expect(
			await accessImages('AudioFile', { sessionId: 'tung', filename: 'sound.wav' }, 'full')
		).toBe(bytes);
		expect(spy).toHaveBeenCalledWith({
			area: '.audio_spectrograms/full',
			sessionId: 'tung',
			name: 'sound.png',
		});
	});

	test('reads the preview spectrogram', async () => {
		const bytes = new Uint8Array([3, 4]).buffer;
		const spy = vi.spyOn(binaryStorage, 'bytes').mockResolvedValueOnce(bytes);

		expect(
			await accessImages('AudioFile', { sessionId: 'tung', filename: 'sound.wav' }, 'preview')
		).toBe(bytes);
		expect(spy).toHaveBeenCalledWith({
			area: '.audio_spectrograms/preview',
			sessionId: 'tung',
			name: 'sound.png',
		});
	});
});

describe('createBytes with audio spectrograms', () => {
	test('writes full and preview spectrograms when provided', async () => {
		const full = new File([new Uint8Array([1, 1])], 'sound.png', { type: 'image/png' });
		const preview = new File([new Uint8Array([2, 2])], 'sound.png', { type: 'image/png' });
		const writeSpy = vi.spyOn(binaryStorage, 'write');

		await createBytes('AudioFile', {
			filename: 'sound.wav',
			sessionId: 'tung',
			bytes: new Uint8Array([9, 9]).buffer,
			type: 'audio/wav',
			images: { full, preview },
		});

		const spectrogramCalls = writeSpy.mock.calls.filter(
			([locator]) => String(locator.area).startsWith('.audio_spectrograms')
		);

		expect(spectrogramCalls.map(([locator]) => locator)).toEqual([
			{ area: '.audio_spectrograms/full', sessionId: 'tung', name: 'sound.png' },
			{ area: '.audio_spectrograms/preview', sessionId: 'tung', name: 'sound.png' },
		]);
	});
});

describe('deleteObjectWithBytes', () => {
	test('deletes the audio spectrograms for an AudioFile', async () => {
		const db = {
			get: vi.fn().mockResolvedValueOnce({
				id: 'abc',
				filename: 'sound.wav',
				sessionId: 'tung',
			}),
			delete: vi.fn().mockResolvedValueOnce(undefined),
		} as const;
		const deleteSpy = vi.spyOn(binaryStorage, 'delete').mockResolvedValue(undefined);

		await deleteObjectWithBytes(db, 'AudioFile', 'abc');

		expect(deleteSpy).toHaveBeenCalledWith({
			area: 'AudioFile',
			sessionId: 'tung',
			name: 'sound.wav',
		});
		expect(deleteSpy).toHaveBeenCalledWith({
			area: '.audio_spectrograms/full',
			sessionId: 'tung',
			name: 'sound.png',
		});
		expect(deleteSpy).toHaveBeenCalledWith({
			area: '.audio_spectrograms/preview',
			sessionId: 'tung',
			name: 'sound.png',
		});
		expect(db.delete).toHaveBeenCalledWith('AudioFile', 'abc');
	});

	test('does not delete spectrograms for other tables', async () => {
		const db = {
			get: vi.fn().mockResolvedValueOnce({
				id: 'abc',
				filename: 'feur.png',
				sessionId: 'tung',
			}),
			delete: vi.fn().mockResolvedValueOnce(undefined),
		} as const;
		const deleteSpy = vi.spyOn(binaryStorage, 'delete').mockResolvedValue(undefined);

		await deleteObjectWithBytes(db, 'ImageFile', 'abc');

		expect(deleteSpy).toHaveBeenCalledTimes(1);
		expect(deleteSpy).toHaveBeenCalledWith({
			area: 'ImageFile',
			sessionId: 'tung',
			name: 'feur.png',
		});
	});
});
