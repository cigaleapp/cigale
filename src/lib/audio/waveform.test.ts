import { describe, expect, test } from 'vitest';

import { renderWaveformSvg } from './waveform.js';

const mono = (samples: number[]) => ({
	data: new Float32Array(samples),
	format: 'f32-planar' as const,
	numberOfChannels: 1,
	sampleRate: 44100,
	timestamp: 0,
	duration: samples.length / 44100,
});

describe('renderWaveformSvg', () => {
	test('throws when there are no samples', async () => {
		await expect(renderWaveformSvg(mono([]))).rejects.toThrow('Audio contains no samples');
	});

	test('renders an SVG with the default options', async () => {
		const { image, info } = await renderWaveformSvg(mono([0.5, -0.5, 0.25, -0.25]));

		expect(image).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
		expect(image).toContain('width="1000"');
		expect(image).toContain('height="200"');
		expect(image).toContain('viewBox="0 0 1000 200"');
		expect(image).toContain('preserveAspectRatio="none"');
		expect(image).toContain('fill="var(--waveform-color)"');
		expect(image).toContain('stroke="var(--waveform-color)"');
		expect(image).toContain('vector-effect="non-scaling-stroke"');
		// No background by default
		expect(image).not.toContain('<rect');

		// Normalized: loudest sample (0.5) maps to scale 1/0.5
		expect(info.amplitude.loudest).toBeCloseTo(0.5);
		expect(info.amplitude.scale).toBeCloseTo(2);
	});

	test('honours columns, height, color and background options', async () => {
		const { image } = await renderWaveformSvg(
			mono([1, -1, 0.5, -0.5, 0.25, -0.25]),
			{ columns: 10, height: 50, color: 'red', background: 'blue' }
		);

		expect(image).toContain('width="10"');
		expect(image).toContain('height="50"');
		expect(image).toContain('viewBox="0 0 10 50"');
		expect(image).toContain('<rect width="10" height="50" fill="blue"/>');
		expect(image).toContain('fill="red"');
		expect(image).toContain('stroke="red"');
	});

	test('clamps columns and height to at least 1', async () => {
		const { image } = await renderWaveformSvg(mono([1, -1]), { columns: 0, height: 0 });
		expect(image).toContain('width="1"');
		expect(image).toContain('height="1"');
	});

	test('does not normalize when normalize is false', async () => {
		const { info } = await renderWaveformSvg(mono([0.5, -0.5]), { normalize: false });
		expect(info.amplitude.loudest).toBeCloseTo(0.5);
		expect(info.amplitude.scale).toBe(1);
	});

	test('uses the loudest option as the scale reference when set', async () => {
		const { info } = await renderWaveformSvg(mono([0.5, -0.5]), { loudest: 1 });
		expect(info.amplitude.loudest).toBeCloseTo(0.5);
		expect(info.amplitude.scale).toBeCloseTo(1);
	});

	test('scale is 1 for silent audio', async () => {
		const { info } = await renderWaveformSvg(mono([0, 0, 0, 0]));
		expect(info.amplitude.loudest).toBe(0);
		expect(info.amplitude.scale).toBe(1);
	});

	test('path covers the full width with one point per column', async () => {
		const { image } = await renderWaveformSvg(mono([1, -1, 1, -1]), { columns: 4 });
		// 4 top points + 4 bottom points
		const d = image.match(/<path d="([^"]+)"/)?.[1] ?? '';
		expect(d.startsWith('M')).toBe(true);
		expect(d.endsWith('Z')).toBe(true);
		expect(d.split('L').length).toBe(8);
	});
});
