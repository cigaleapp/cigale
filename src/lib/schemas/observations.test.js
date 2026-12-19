import { describe, expect, test } from 'vitest';

import { AudioFile, Image, Observation, Sound } from './observations.js';

describe('Image', () => {
	test('accepts a valid image', () => {
		const image = Image.assert({
			id: '00000000000000000000IMAGE1_000000',
			filename: 'image1.jpg',
			addedAt: '2025-06-15T10:00:00.000Z',
			dimensions: { width: 100, height: 50 },
			metadata: {},
			contentType: 'image/jpeg',
			fileId: 'file1',
			sessionId: 'session1',
		});

		expect(image.id).toBe('00000000000000000000IMAGE1_000000');
		expect(image.dimensions.aspectRatio).toBe(2);
		expect(image.boundingBoxesAnalyzed).toBe(false);
	});

	test('accepts a null fileId', () => {
		const image = Image.assert({
			id: 'img_0',
			filename: 'image.jpg',
			addedAt: '2025-06-15T10:00:00.000Z',
			dimensions: { width: 100, height: 50 },
			metadata: {},
			contentType: 'image/jpeg',
			fileId: null,
			sessionId: 'session1',
		});
		expect(image.fileId).toBeNull();
	});

	test('id is matched with an unanchored regex (permissive)', () => {
		// The id pattern /\w+(_\d+)*/ is not anchored, so most strings pass
		const image = Image.assert({
			id: 'invalid id with spaces',
			filename: 'image.jpg',
			addedAt: '2025-06-15T10:00:00.000Z',
			dimensions: { width: 100, height: 50 },
			metadata: {},
			contentType: 'image/jpeg',
			fileId: 'file1',
			sessionId: 'session1',
		});
		expect(image.id).toBe('invalid id with spaces');

		// A string without any word characters is rejected
		expect(() =>
			Image.assert({
				id: '!!!',
				filename: 'image.jpg',
				addedAt: '2025-06-15T10:00:00.000Z',
				dimensions: { width: 100, height: 50 },
				metadata: {},
				contentType: 'image/jpeg',
				fileId: 'file1',
				sessionId: 'session1',
			})
		).toThrow();
	});
});

describe('Sound', () => {
	test('accepts a valid sound', () => {
		const sound = Sound.assert({
			id: '00000000000000000000SOUND1_000000',
			filename: 'sound1.wav',
			addedAt: '2025-06-15T10:00:00.000Z',
			metadata: {},
			fileId: 'file1',
			sessionId: 'session1',
		});

		expect(sound.id).toBe('00000000000000000000SOUND1_000000');
		expect(sound.metadataErrors).toEqual({});
	});

	test('rejects a sound without a fileId', () => {
		expect(() =>
			Sound.assert({
				id: 'sound_0',
				filename: 'sound.wav',
				addedAt: '2025-06-15T10:00:00.000Z',
				metadata: {},
				sessionId: 'session1',
			})
		).toThrow();
	});
});

describe('Observation', () => {
	test('defaults sounds to an empty array', () => {
		const observation = Observation.assert({
			id: 'observation1',
			sessionId: 'session1',
			label: 'Observation 1',
			addedAt: '2025-06-15T10:00:00.000Z',
			metadataOverrides: {},
			images: ['img_0'],
		});

		expect(observation.sounds).toEqual([]);
	});

	test('accepts sounds', () => {
		const observation = Observation.assert({
			id: 'observation1',
			sessionId: 'session1',
			label: 'Observation 1',
			addedAt: '2025-06-15T10:00:00.000Z',
			metadataOverrides: {},
			images: ['img_0'],
			sounds: ['sound_0', 'sound_1'],
		});

		expect(observation.sounds).toEqual(['sound_0', 'sound_1']);
	});
});

describe('AudioFile', () => {
	test('accepts a valid audio file', () => {
		const file = AudioFile.assert({
			id: 'file1',
			filename: 'sound1.wav',
			contentType: 'audio/wav',
			dimensions: { duration: 1000, sampleRate: 44100 },
			spectrogram: {
				durationRange: [0, 1000],
				frequencyRange: [0, 22050],
				volumeRange: [-90, 0],
				imageDimensions: { width: 100, height: 50 },
			},
			sessionId: 'session1',
		});

		expect(file.size).toBe(0);
		expect(file.analyzed).toBe(false);
		expect(file.spectrogram.imageDimensions.aspectRatio).toBe(2);
	});

	test('rejects an invalid spectrogram', () => {
		expect(() =>
			AudioFile.assert({
				id: 'file1',
				filename: 'sound1.wav',
				contentType: 'audio/wav',
				dimensions: { duration: 1000, sampleRate: 44100 },
				spectrogram: {
					durationRange: [0, 1000],
					frequencyRange: [0, 22050],
					volumeRange: [-90, 0],
					imageDimensions: { width: 0, height: 50 },
				},
				sessionId: 'session1',
			})
		).toThrow();
	});
});
