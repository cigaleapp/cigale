import { describe, expect, test } from 'vitest';

import { ModelInput, ModelInputAudio, ModelInputImage } from './neural.js';

describe('ModelInputAudio', () => {
	test('accepts a valid audio input', () => {
		const input = ModelInputAudio.assert({
			type: 'audio',
			samplerate: '44.1kHz',
			duration: '3s',
			batched: true,
			channels: 'mono',
			precision: 'float32',
			normalized: true,
		});

		expect(input.samplerate).toBe(44100);
	});

	test('converts the samplerate to Hz', () => {
		const input = ModelInputAudio.assert({
			type: 'audio',
			samplerate: '16000Hz',
			duration: '3s',
			batched: true,
			channels: 'mono',
			precision: 'float32',
			normalized: false,
		});

		expect(input.samplerate).toBe(16000);
	});

	test('rejects an unsupported channel count', () => {
		expect(() =>
			ModelInputAudio.assert({
				type: 'audio',
				samplerate: '44.1kHz',
				batched: false,
				channels: 'stereo',
				precision: 'float32',
				normalized: true,
			})
		).toThrow();
	});

	test('rejects an unsupported precision', () => {
		expect(() =>
			ModelInputAudio.assert({
				type: 'audio',
				samplerate: '44.1kHz',
				batched: false,
				channels: 'mono',
				precision: 'float64',
				normalized: true,
			})
		).toThrow();
	});
});

describe('ModelInputImage', () => {
	test('accepts a valid image input', () => {
		const input = ModelInputImage.assert({
			type: 'image',
			width: 224,
			height: 224,
			disposition: 'CHW',
			normalized: true,
		});

		expect(input.width).toBe(224);
		expect(input.height).toBe(224);
	});

	test('type and disposition are optional', () => {
		const input = ModelInputImage.assert({ width: 64, height: 64, normalized: false });
		expect(input).toEqual({ width: 64, height: 64, normalized: false });
	});

	test('rejects dimensions of 1024 or more', () => {
		expect(() =>
			ModelInputImage.assert({ width: 1024, height: 64, normalized: true })
		).toThrow();
		expect(() =>
			ModelInputImage.assert({ width: 64, height: 2048, normalized: true })
		).toThrow();
	});
});

describe('ModelInput', () => {
	test('accepts an audio input', () => {
		const input = ModelInput.assert({
			type: 'audio',
			samplerate: '44.1kHz',
			duration: '3s',
			batched: true,
			channels: 'mono',
			precision: 'float32',
			normalized: true,
		});
		expect(input.type).toBe('audio');
	});

	test('accepts an image input', () => {
		const input = ModelInput.assert({
			type: 'image',
			width: 224,
			height: 224,
			normalized: true,
		});
		expect(input.type).toBe('image');
	});

	test('accepts an optional name', () => {
		const input = ModelInput.assert({
			type: 'image',
			width: 224,
			height: 224,
			normalized: true,
			name: 'input0',
		});
		expect(input.name).toBe('input0');
	});

	test('rejects an unknown input', () => {
		expect(() => ModelInput.assert({ type: 'video', width: 10, height: 10 })).toThrow();
	});
});
