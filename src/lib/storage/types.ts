import type { AUDIO_SPECTROGRAM_ROOT_FOLDER } from '#lib/audio/spectrogram.ts';
import type { ExhaustiveTuple } from '#lib/utils.ts';
import type { PendingPhotosRootFolders } from '#routes/(app)/capture/pendingstorage.svelte.js';

import { BINARY_CONTENT_TABLES } from '#lib/database.js';

export type BinaryStorageName = 'opfs' | 'capacitor' | 'uninitialized';

const _BINARY_STORAGE_AREAS = [
	...BINARY_CONTENT_TABLES,
	'.audio_spectrograms/full',
	'.audio_spectrograms/preview',
	'.pending_captures',
	'.pending_captures/exif',
	'.pending_captures/photos',
	'.pending_captures/audio',
] as const satisfies BinaryStorageLocator['area'][];

export const BINARY_STORAGE_AREAS: ExhaustiveTuple<
	BinaryStorageLocator['area'],
	typeof _BINARY_STORAGE_AREAS
> = _BINARY_STORAGE_AREAS;

export interface BinaryStorageBackend<Name extends BinaryStorageName = BinaryStorageName> {
	name: Name;
	/**
	 * For debug purposes.
	 */
	resolvePath(locator: BinaryStorageLocator): Promise<string>;
	exists(locator: BinaryStorageLocator): Promise<boolean>;
	bytes(locator: BinaryStorageLocator): Promise<ArrayBuffer>;
	text(locator: BinaryStorageLocator): Promise<string>;
	/**
	 *
	 * @param locator
	 * @param fallbackContentType some backends don't store content types. for these backends, the returned File will use this value
	 */
	read(locator: BinaryStorageLocator, fallbackContentType: ContentType): Promise<File>;

	readChunk(locator: BinaryStorageLocator, start: number, end: number): Promise<ArrayBuffer>;

	stream(
		locator: BinaryStorageLocator,
		/** Size in bytes for each chunk */
		chunksize: number
	): AsyncIterable<{
		/** The total number of chunks that this file needs */
		total: number;
		/** The current chunk's number. 0-based */
		index: number;
		/** The chunk's bytes */
		bytes: ArrayBuffer;
	}>;

	list(...locators: BinaryStorageLocator<''>[]): AsyncIterable<BinaryStorageLocator>;
	/**
	 *
	 * @param locator where to write the file
	 * @param content can be an ArrayBuffer or a base64-encoded Uint8Array. Avoid converting to either of these in a callsite, since some backends prefer one and some prefer the other. This avoids unnecessary double-conversions. You can also store text, which is of course given as a string then.
	 */
	write(
		locator: BinaryStorageLocator,
		content: File | Blob | BinaryStorageContent
	): Promise<void>;
	/**
	 * Delete a file
	 * @param locator what file to delete
	 */
	delete(locator: BinaryStorageLocator): Promise<void>;
	/**
	 * Delete a directory
	 */
	clear(locator: BinaryStorageLocator<''>): Promise<void>;
	/**
	 * @returns size in bytes
	 */
	size(locator: BinaryStorageLocator): Promise<number>;
	/**
	 * @returns number of files in the given directory
	 */
	count(locator: BinaryStorageLocator<''>): Promise<number>;
	/**
	 * @returns a Mediabunny source of the given file
	 */
	mediabunnySource(locator: BinaryStorageLocator): Promise<import('mediabunny').Source>;
	/**
	 * @returns a Mediabunny sink of the given file
	 */
	mediabunnyTarget(locator: BinaryStorageLocator): Promise<import('mediabunny').Target>;
}

export type BinaryStorageLocator<Filename extends string = string> = {
	area:
		| (typeof BINARY_CONTENT_TABLES)[number]
		| PendingPhotosRootFolders
		| `${typeof AUDIO_SPECTROGRAM_ROOT_FOLDER}/${'full' | 'preview'}`;
	sessionId: string | undefined;
	/** Use an empty string to denote an entire folder */
	name: Filename;
};

type ContentTypeCategory =
	| 'application'
	| 'audio'
	| 'font'
	| 'example'
	| 'image'
	| 'message'
	| 'model'
	| 'multipart'
	| 'text'
	| 'video'
	| `x-${string}`;

type ContentType<Category extends ContentTypeCategory = ContentTypeCategory> =
	`${Category}/${string}`;

export type BinaryStorageContent =
	| { type: ContentType<'text'> | 'application/json'; text: string }
	| ({ type: ContentType<Exclude<ContentTypeCategory, 'text'>> } & (
			{ base64: string } | { bytes: Uint8Array<ArrayBuffer> | ArrayBuffer }
	  ));
