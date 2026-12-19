import { afterEach, describe, expect, test, vi } from 'vitest';

import { decodeToMono } from './decode.js';

/**
 * Minimal OfflineAudioContext mock: decodeAudioData returns a fake
 * AudioBuffer built from the given per-channel data.
 */
function mockOfflineAudioContext(
	buffer: {
		sampleRate: number;
		channels: Float32Array[];
	},
	decodeAudioData?: (bytes: ArrayBuffer) => unknown
) {
	class MockOfflineAudioContext {
		decodeAudioData = vi.fn(
			decodeAudioData ??
				(async () => ({
					sampleRate: buffer.sampleRate,
					numberOfChannels: buffer.channels.length,
					length: buffer.channels[0].length,
					getChannelData: (c: number) => buffer.channels[c],
				}))
		);
	}

	vi.stubGlobal('OfflineAudioContext', MockOfflineAudioContext);
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('decodeToMono', () => {
	test('decodes mono audio', async () => {
		mockOfflineAudioContext({
			sampleRate: 44100,
			channels: [new Float32Array([0.1, 0.2, 0.3, 0.4])],
		});

		const result = await decodeToMono(new ArrayBuffer(8));

		expect(result.data).toEqual(new Float32Array([0.1, 0.2, 0.3, 0.4]));
		expect(result.sampleRate).toBe(44100);
		expect(result.format).toBe('f32-planar');
		expect(result.numberOfChannels).toBe(1);
		expect(result.timestamp).toBe(0);
		expect(result.duration).toBeCloseTo(4 / 44100);
	});

	test('averages multiple channels to mono', async () => {
		mockOfflineAudioContext({
			sampleRate: 8000,
			channels: [
				new Float32Array([1, -1]),
				new Float32Array([0.5, 0.5]),
			],
		});

		const result = await decodeToMono(new ArrayBuffer(8));

		expect(result.data).toEqual(new Float32Array([0.75, -0.25]));
		expect(result.sampleRate).toBe(8000);
		expect(result.duration).toBeCloseTo(2 / 8000);
	});

	test('passes a copy of the bytes to decodeAudioData', async () => {
		const received: ArrayBuffer[] = [];
		mockOfflineAudioContext(
			{ sampleRate: 44100, channels: [new Float32Array([0])] },
			async (bytes) => {
				received.push(bytes);
				return {
					sampleRate: 44100,
					numberOfChannels: 1,
					length: 1,
					getChannelData: () => new Float32Array([0]),
				};
			}
		);

		const bytes = new Uint8Array([1, 2, 3]).buffer;
		await decodeToMono(bytes);

		expect(received).toHaveLength(1);
		// decodeAudioData must not receive the original buffer
		expect(received[0]).not.toBe(bytes);
		expect(new Uint8Array(received[0])).toEqual(new Uint8Array([1, 2, 3]));
	});
});
