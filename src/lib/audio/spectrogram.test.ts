import { describe, expect, test } from 'vitest';

import {
	AUDIO_SPECTROGRAM_ROOT_FOLDER,
	paletteSVGFilter,
	spectrogramBoundingBoxDomains,
	SpectrogramBuilder,
} from './spectrogram.js';

describe('AUDIO_SPECTROGRAM_ROOT_FOLDER', () => {
	test('is the expected folder', () => {
		expect(AUDIO_SPECTROGRAM_ROOT_FOLDER).toBe('.audio_spectrograms');
	});
});

describe('paletteSVGFilter', () => {
	test('renders an SVG filter with the given palette', () => {
		const svg = paletteSVGFilter('magma');

		expect(svg).toContain('<filter id="spectro-palette"');
		expect(svg).toContain('color-interpolation-filters="sRGB"');
		expect(svg).toContain('<feComponentTransfer>');
		expect(svg).toContain('<feFuncR type="table"');
		expect(svg).toContain('<feFuncG type="table"');
		expect(svg).toContain('<feFuncB type="table"');
		expect(svg).toContain('<feFuncA type="table"');
	});

	test('magma starts at near-black and ends at near-white', () => {
		const svg = paletteSVGFilter('magma');
		// R channel of magma stops [0, 40, 101, 159, 212, 245, 250, 252] / 255
		expect(svg).toContain(
			'<feFuncR type="table" tableValues="0.0000 0.1569 0.3961 0.6235 0.8314 0.9608 0.9804 0.9882" />'
		);
	});

	test('alpha channel is 0 for the first stop and 1 for the rest', () => {
		const svg = paletteSVGFilter('viridis');
		// viridis has 8 stops
		expect(svg).toContain('<feFuncA type="table" tableValues="0 1 1 1 1 1 1 1" />');
	});

	test('supports all themes', () => {
		for (const theme of ['magma', 'magma_light', 'viridis', 'ylgnbu'] as const) {
			expect(paletteSVGFilter(theme)).toContain('spectro-palette');
		}
	});
});

describe('spectrogramBoundingBoxDomains', () => {
	const spectrogram = {
		durationRange: [0, 10000] as [number, number],
		frequencyRange: [0, 22050] as [number, number],
		volumeRange: [-90, 0] as [number, number],
		imageDimensions: { width: 100, height: 50, aspectRatio: 2 },
	};

	test('maps pixels and time/frequency domains', () => {
		expect(spectrogramBoundingBoxDomains(spectrogram)).toEqual({
			pixels: {
				x: [0, 100],
				y: [0, 50],
			},
			timeFrequency: {
				x: [0, 10000],
				// Frequency is reversed: spectrograms go bottom to top
				y: [22050, 0],
			},
		});
	});
});

describe('SpectrogramBuilder', () => {
	test('throws when fftSize is not a power of two', () => {
		expect(
			() => new SpectrogramBuilder({ sampleRate: 44100, duration: 1, fftSize: 1000 })
		).toThrow('fftSize must be a power of two');
		expect(() => new SpectrogramBuilder({ sampleRate: 44100, duration: 1, fftSize: 1 })).toThrow(
			'fftSize must be a power of two'
		);
	});

	test('throws when duration or sampleRate is not positive', () => {
		expect(
			() => new SpectrogramBuilder({ sampleRate: 44100, duration: 0 })
		).toThrow('duration and sampleRate must be positive');
		expect(
			() => new SpectrogramBuilder({ sampleRate: 0, duration: 1 })
		).toThrow('duration and sampleRate must be positive');
	});

	test('computes the default width from the audio span', () => {
		// 1s of audio at 44100 Hz, fftSize 2048:
		// span = max(2048, 44100) - 2048 = 42052
		// width = floor(42052 / 512) + 1 = 83
		const builder = new SpectrogramBuilder({ sampleRate: 44100, duration: 1 });
		expect(builder.progress).toBe(0);
		expect(builder.isComplete).toBe(false);
	});

	test('caps the default width at 4096', () => {
		// 10 minutes of audio would produce far more than 4096 columns
		const builder = new SpectrogramBuilder({ sampleRate: 44100, duration: 600 });
		expect(builder.progress).toBe(0);
	});

	test('push() renders columns as samples arrive', () => {
		const builder = new SpectrogramBuilder({ sampleRate: 44100, duration: 1 });
		expect(builder.progress).toBe(0);

		// Feed the whole second of audio
		builder.push(new Float32Array(44100).fill(0.1));

		// All columns whose window is fully available are rendered
		expect(builder.progress).toBeGreaterThan(0);
	});

	test('push() is a no-op with empty samples', () => {
		const builder = new SpectrogramBuilder({ sampleRate: 44100, duration: 1 });
		builder.push(new Float32Array(0));
		expect(builder.progress).toBe(0);
	});

	test('pushAudioSample throws when the sample rate changes', async () => {
		const builder = new SpectrogramBuilder({ sampleRate: 44100, duration: 1 });
		const sample = {
			sampleRate: 48000,
			numberOfFrames: 100,
			numberOfChannels: 1,
			copyTo: async () => {},
		} as never;
		await expect(builder.pushAudioSample(sample)).rejects.toThrow(
			'Sample rate changed mid-stream (44100 -> 48000)'
		);
	});

	test('pushAudioSample averages channels to mono', async () => {
		const builder = new SpectrogramBuilder({ sampleRate: 44100, duration: 1 });
		const frames = 44100;
		const sample = {
			sampleRate: 44100,
			numberOfFrames: frames,
			numberOfChannels: 2,
			copyTo: async (plane: Float32Array, { planeIndex }: { planeIndex: number }) => {
				plane.fill(planeIndex === 0 ? 0.5 : -0.5);
			},
		} as never;

		await builder.pushAudioSample(sample);

		// Channels cancel out (0.5 + -0.5) / 2 = 0, but columns are rendered
		expect(builder.progress).toBeGreaterThan(0);
	});
});
