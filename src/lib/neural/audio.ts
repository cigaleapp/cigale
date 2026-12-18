import type * as DB from '#lib/database.js';
import type { RuntimeValue } from '#lib/schemas/metadata.js';
import type { TypedTensor } from 'onnxruntime-web';

import { millisecondsToSeconds } from 'date-fns';
import {
	ADTS,
	AudioSample,
	Conversion,
	FLAC,
	Input,
	MP3,
	NullTarget,
	OGG,
	Output,
	WAVE,
	WavOutputFormat,
	WEBM,
} from 'mediabunny';
import { Tensor } from 'onnxruntime-web';

import {
	coordsFitter,
	domainFromDimensions,
	FULL_IMAGE_CROPBOX,
	toTopLeftCoords,
} from '#lib/boundingboxes.js';
import { Channel } from '#lib/iterables.js';
import { binaryStorage } from '#lib/storage/index.js';
import { locateFileOfObject } from '#lib/storage/utils.js';

export async function* loadAudioFileToTensors(
	file: DB.AudioFile,
	{
		maxChunks,
		chunkDuration,
		sampleRate,
		crop = FULL_IMAGE_CROPBOX,
		abortSignal,
	}: {
		/** split up audio file in chunks of this many **seconds**. each chunk is a different batch into the tensor */
		chunkDuration: number;
		/** Create at most this many chunks */
		maxChunks: number;
		/** Target sample rate for the created tensors */
		sampleRate: number;
		/** Only the x axis (duration) is used */
		crop: RuntimeValue<'boundingbox'> | undefined;
		/** Abort the loading */
		abortSignal?: AbortSignal | undefined;
	}
): AsyncIterable<{
	tensor: TypedTensor<'float32'>;
	/** Start times in seconds of each chunk that was put into that tensor */
	startTimes: number[];
}> {
	abortSignal?.throwIfAborted();

	const tensors = new ChunkTensorEmitter({
		secondsInChunk: chunkDuration,
		maxChunksPerTensor: maxChunks,
		sampleRate,
	});

	const input = new Input({
		source: await binaryStorage.mediabunnySource(locateFileOfObject('AudioFile', file)),
		formats: [ADTS, FLAC, MP3, WAVE, OGG, WEBM],
	});

	const domain = domainFromDimensions({
		width: millisecondsToSeconds(file.dimensions.duration),
		height: 1,
	});

	const trimbox = toTopLeftCoords(coordsFitter(domain)(crop));

	const conversion = await Conversion.init({
		input: input,
		output: new Output({
			target: new NullTarget(),
			format: new WavOutputFormat(),
		}),
		tracks: 'primary',
		video: { discard: true },
		trim: {
			start: trimbox.x,
			end: trimbox.x + trimbox.width,
		},
		audio: {
			numberOfChannels: 1, // mono
			sampleRate: sampleRate,
			processedNumberOfChannels: 1,
			processedSampleRate: sampleRate,
			async process(sample) {
				await tensors.push(sample);
				return sample;
			},
		},
	});

	abortSignal?.addEventListener('abort', () => {
		conversion.cancel();
	});

	const execution = conversion.execute().then(
		() => tensors.finish(),
		(err) => tensors.fail(err)
	);

	try {
		yield* tensors.batches;
	} finally {
		await tensors.batches.abort();
		await conversion.cancel().catch(() => {});
		await execution.catch(() => {});
		input.dispose();
	}
}

class ChunkTensorEmitter {
	readonly batches = new Channel<{ tensor: TypedTensor<'float32'>; startTimes: number[] }>();

	#samplesCount = 0;

	/** Array where the currently processing sample from mediabunny is copied to, to ensure it's in f32-planar */
	#currentSample = new Float32Array(0);

	/** Array where we store the current chunk's processed samples */
	#currentChunk = new Float32Array(0);
	#currentStartTime = Number.POSITIVE_INFINITY;
	#currentEndTime = Number.NEGATIVE_INFINITY;

	#chunks: Array<{ samples: Float32Array; startTime: number }> = [];

	#done = false;

	constructor(
		private readonly options: {
			maxChunksPerTensor: number;
			sampleRate: number;
			secondsInChunk: number;
		}
	) {}

	get maxChunksPerTensor() {
		return this.options.maxChunksPerTensor;
	}

	get maxSamplesPerChunk() {
		return this.options.sampleRate * this.options.secondsInChunk;
	}

	#resetTimestamps() {
		this.#currentStartTime = Number.POSITIVE_INFINITY;
		this.#currentEndTime = Number.NEGATIVE_INFINITY;
	}

	/** Feed one sample from mediabunny's `process()`. Rejects if the channel is aborted. */
	async push(sample: AudioSample): Promise<void> {
		if (sample.timestamp < 0) return;

		const frames = sample.numberOfFrames;
		const channels = sample.numberOfChannels;

		// Adjust timestamp range of samples currently stored in #currentChunk
		this.#currentStartTime = Math.min(this.#currentStartTime, sample.timestamp);
		this.#currentEndTime = Math.max(this.#currentEndTime, sample.timestamp + sample.duration);

		// Grow #currentSample to ensure we can store this sample
		if (this.#currentSample.length < frames) this.#currentSample = new Float32Array(frames);
		this.#ensureCapacity(this.#samplesCount + frames);

		// Add this sample (all of its frames) to #currentChunk
		const out = this.#currentChunk.subarray(this.#samplesCount, this.#samplesCount + frames);
		out.fill(0);
		for (let c = 0; c < channels; c++) {
			sample.copyTo(this.#currentSample, { planeIndex: c, format: 'f32-planar' });
			for (let i = 0; i < frames; i++) out[i] += this.#currentSample[i] / channels;
		}
		this.#samplesCount += frames;

		// FIXME: this is inaccurate
		// Create a function that gets a timestamp by interpolating on the currently stored start & end times.
		// This is so we can get the timestamp of a chunk, as adding one audio sample might create multiple chunks...
		// This assumes samples are processed in presentation order though...
		const totalSamplesCount = this.#samplesCount;
		const startTime = (remainingSamplesCount: number) => {
			// Relative (0-1) position of this sample by the number of samples we have left
			const relativePosition =
				(totalSamplesCount - remainingSamplesCount) / totalSamplesCount;

			// Interpolate
			return (
				this.#currentStartTime +
				relativePosition * (this.#currentEndTime - this.#currentStartTime)
			);
		};

		// Create chunks until we don't have enough samples for a full one.
		while (this.#samplesCount >= this.maxSamplesPerChunk) {
			const chunk = new Float32Array(this.maxSamplesPerChunk);
			chunk.set(this.#currentChunk.subarray(0, this.maxSamplesPerChunk));

			this.#chunks.push({ samples: chunk, startTime: startTime(this.#samplesCount) });
			this.#currentChunk.copyWithin(0, this.maxSamplesPerChunk, this.#samplesCount);
			this.#samplesCount -= this.maxSamplesPerChunk;

			if (this.#chunks.length === this.maxChunksPerTensor) await this.#emitBatch();
		}
	}

	async finish(): Promise<void> {
		if (this.#done) return;
		this.#done = true;
		if (this.#samplesCount > 0) {
			const tail = new Float32Array(this.maxSamplesPerChunk);
			tail.set(this.#currentChunk.subarray(0, this.#samplesCount));
			this.#chunks.push({ samples: tail, startTime: this.#currentStartTime });
			this.#samplesCount = 0;
		}
		if (this.#chunks.length > 0) await this.#emitBatch();
		await this.batches.close();
	}

	fail(err: unknown): void {
		void this.batches.abort(err); // pending push rejects; iterator throws err
	}

	async #emitBatch(): Promise<void> {
		const rows = this.#chunks.splice(0);
		this.#resetTimestamps();

		const data = new Float32Array(rows.length * this.maxSamplesPerChunk);
		for (const [i, row] of rows.entries()) {
			data.set(row.samples, i * this.maxSamplesPerChunk);
		}

		console.debug(`Emitting audio batch of ${rows.length} chunks`, rows);

		// On abort this rejects -> process() throws -> mediabunny's pump unwinds.
		await this.batches.push({
			tensor: new Tensor('float32', data, [rows.length, this.maxSamplesPerChunk]),
			startTimes: rows.map((row) => row.startTime),
		});
	}

	#ensureCapacity(needed: number): void {
		if (this.#currentChunk.length >= needed) return;
		const next = new Float32Array(Math.max(needed, this.#currentChunk.length * 2));
		next.set(this.#currentChunk.subarray(0, this.#samplesCount));
		this.#currentChunk = next;
	}
}
