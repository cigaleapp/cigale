/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import type { DatabaseHandle } from '#lib/idb.svelte.js';
import type { RuntimeValue } from '#lib/schemas/metadata.js';
import type { ZipEntry } from '#lib/zip.js';

import { ArkErrors } from 'arktype';

import { darwinCoreArchive } from '#lib/darwincore.js';
import * as DB from '#lib/database.js';
import { stringifyWithToplevelOrdering } from '#lib/download.js';
import { addExifMetadata } from '#lib/exif.js';
import { cropImage, parseCropPadding } from '#lib/images.js';
import {
	addBaseUnitValues,
	addValueLabels,
	metadataPrettyKey,
	metadataPrettyValue,
	protocolMetadataValues,
} from '#lib/metadata/index.js';
import { observationMetadata } from '#lib/observations.js';
import { defaultCropMetadata } from '#lib/protocols.js';
import { Analysis } from '#lib/schemas/exports.js';
import {
	MetadataRuntimeValue,
	MetadataValues,
	removeNamespaceFromMetadataId,
} from '#lib/schemas/metadata.js';
import {
	ExportsFilepathTemplateMetadataFile,
	ExportsFilepathTemplateObservation,
} from '#lib/schemas/protocols.js';
import { AnalyzedImage, AnalyzedObservation, toMetadataRecord } from '#lib/schemas/results.js';
import { accessBytes, resolveObjectWithBytes } from '#lib/storage/utils.js';
import { compareBy, entries, nonnull, progressSplitter, sum, UTF8_BOM } from '#lib/utils.js';
import { createZipArchive } from '#lib/zip.js';

import { Schemas } from '../lib/database.js';
import { toCSV } from '../lib/results.svelte.js';
import { unlessAborted } from '../lib/utils.js';
import { openDatabase, swarp } from './index.js';

// TODO: sounds support

swarp.generateResultsExport(
	async ({ sessionId, include, cropPadding, jsonSchemaURL, format }, notify, { abortSignal }) => {
		const db = await openDatabase();
		const session = await db.get('Session', sessionId).then(Schemas.Session.assert);
		if (!session) throw new Error(`Session with ID ${sessionId} not found`);
		abortSignal?.throwIfAborted();

		const protocolId = session.protocol;
		const protocolUsed = await db.get('Protocol', protocolId).then(Schemas.Protocol.assert);
		if (!protocolUsed) throw new Error(`Protocol with ID ${protocolId} not found`);
		abortSignal?.throwIfAborted();

		const mtimeMetadataKey = protocolUsed.exports?.images?.mtime;

		const observations = await db.getAllFromIndex('Observation', 'sessionId', sessionId);
		abortSignal?.throwIfAborted();
		const imagesFromDatabase = await db.getAllFromIndex('Image', 'sessionId', sessionId);
		// const soundsFromDatabase = await db.getAllFromIndex('Sound', 'sessionId', sessionId);
		abortSignal?.throwIfAborted();
		const metadataDefinitions = await db
			.getAll('Metadata')
			.then((ms) => Object.fromEntries(ms.map((m) => [m.id, m])));
		abortSignal?.throwIfAborted();

		const splitProgress = progressSplitter('prepare', 0.7, 'encode');

		const {
			exportedObservations,
			exportedMetadataFiles,
			filepaths,
			cropMetadata,
			sessionMetadata,
		} = await prepare({
			protocolUsed,
			sessionId,
			db,
			abortSignal,
			onProgress(p) {
				notify({ event: 'progress', data: splitProgress('prepare', p) });
			},
		});

		const allMetadataKeys = [
			...new Set(
				observations.flatMap((o) => Object.keys(exportedObservations[o.id].metadata))
			),
		];

		const buffersOfImages: Array<{
			imageId: string;
			croppedBytes: Uint8Array;
			originalBytes?: Uint8Array | undefined;
			contentType: string;
			filename: string;
		}> = [];

		const files: Record<string, ZipEntry> = {};

		let total = 1;
		let done = 0;

		abortSignal?.throwIfAborted();

		total += exportedMetadataFiles.length;
		for (const { file, path } of exportedMetadataFiles) {
			abortSignal?.throwIfAborted();

			files[path] = {
				content: new Uint8Array(await accessBytes('MetadataValueFile', file)),
				mtime: file.lastModifiedAt ? new Date(file.lastModifiedAt) : undefined,
			};

			if (format === 'folder') {
				notify({
					event: 'writeFile',
					data: {
						filepath: path,
						content: files[path].content,
					},
				});
			}

			done++;
			notify({ event: 'progress', data: splitProgress('encode', done / total) });
		}

		if (include !== 'metadataonly') {
			total += observations.flatMap((o) => o.images).length;
			// TODO: sounds support
			for (const [observation, imageId] of observations.flatMap((o) =>
				o.images.map((img) => [o, img] as const)
			)) {
				const image = imagesFromDatabase.find((i) => i.id === imageId);
				if (!image) continue;

				const metadata = MetadataValues.from({
					...image.metadata,
					...observation.metadataOverrides,
				});

				abortSignal?.throwIfAborted();

				const { contentType, filename } = Schemas.Image.assert(image);
				const cropbox = metadata[cropMetadata.id]?.value;
				if (!image.fileId) continue;
				const file = await resolveObjectWithBytes(db, 'ImageFile', image.fileId);
				if (!file) continue;

				abortSignal?.throwIfAborted();

				const { cropped, original } = cropbox
					? await cropImage(
							file.bytes,
							contentType,
							// @ts-expect-error FIXME its the wrong type
							cropbox,
							cropPadding
						)
					: { cropped: file.bytes, original: file.bytes };

				let originalBytes: undefined | Uint8Array = undefined;
				let croppedBytes: Uint8Array;

				abortSignal?.throwIfAborted();

				try {
					if (contentType === 'image/jpeg') {
						croppedBytes = addExifMetadata(
							cropped,
							Object.values(metadataDefinitions),
							metadata
						);
					} else {
						croppedBytes = new Uint8Array(cropped);
					}

					if (include === 'full') {
						if (contentType === 'image/jpeg') {
							originalBytes = addExifMetadata(
								original,
								Object.values(metadataDefinitions),
								metadata
							);
						} else {
							originalBytes = new Uint8Array(original);
						}
					}
				} catch (error) {
					console.error(error);
					notify({
						event: 'warning',
						data: ['exif-write-error', { filename: file.filename }],
					});
					originalBytes = new Uint8Array(original);
					croppedBytes = new Uint8Array(cropped);
				}

				abortSignal?.throwIfAborted();

				buffersOfImages.push({
					imageId,
					croppedBytes,
					originalBytes,
					contentType,
					filename,
				});

				done++;
				notify({ event: 'progress', data: splitProgress('encode', done / total) });
			}
		}

		abortSignal?.throwIfAborted();

		files[filepaths.metadata.json] = {
			content: stringifyWithToplevelOrdering(
				'json',
				jsonSchemaURL.toString(),
				Analysis.from({
					session: {
						...session,
						metadata: toMetadataRecord(sessionMetadata),
						protocolMetadata: toMetadataRecord(
							protocolMetadataValues('session', protocolUsed, sessionMetadata)
						),
					},
					files: Object.fromEntries(
						exportedMetadataFiles.map(({ id, path }) => [id, path])
					),
					observations: exportedObservations,
				}),
				['protocol', 'files', 'observations']
			),
		};

		if (format === 'folder') {
			notify({
				event: 'writeFile',
				data: {
					filepath: filepaths.metadata.json,
					content: files[filepaths.metadata.json].content,
				},
			});
		}

		files[filepaths.metadata.csv] = {
			// Excel needs a BOM to prevent Mojibake, bruh.
			// See https://stackoverflow.com/a/155176/9943464
			// TODO: maybe export a separate .xslx file that's exactly like the .csv one but has that BOM, so that we don't clutter the .csv with one.
			// Although, this clutter is only annoying when processing with code, but in that case the .json offers a better user experience anyways
			content:
				UTF8_BOM +
				toCSV(
					[
						'Identifiant',
						'Observation',
						// 2 columns for each metadata: for the value itself, and for the confidence in the value
						...allMetadataKeys
							.filter((k) => Boolean(metadataDefinitions[k]?.label))
							.flatMap((k) => [
								metadataPrettyKey(metadataDefinitions[k]),
								`${metadataPrettyKey(metadataDefinitions[k])}: Confiance`,
							]),
					],
					observations.map((o) => ({
						Identifiant: o.id,
						Observation: o.label,
						...Object.fromEntries(
							Object.entries(exportedObservations[o.id].metadata).flatMap(
								([key, { value, confidence, valueLabel }]) => [
									[
										metadataPrettyKey(metadataDefinitions[key]),
										metadataPrettyValue(value, {
											// Exports always have english value serializations for better interoperability
											language: 'en',
											type: metadataDefinitions[key].type,
											valueLabel,
										}),
									],
									[
										`${metadataPrettyKey(metadataDefinitions[key])}: Confiance`,
										confidence.toString(),
									],
								]
							)
						),
					}))
				),
		};

		if (format === 'folder') {
			notify({
				event: 'writeFile',
				data: {
					filepath: filepaths.metadata.csv,
					content: files[filepaths.metadata.csv].content,
				},
			});
		}

		if (include !== 'metadataonly') {
			for (const { exportedAs, id, metadata } of Object.values(exportedObservations).flatMap(
				(o) => o.images
			)) {
				const buffers = buffersOfImages.find((i) => i.imageId === id);
				if (!buffers) continue;

				/** @type {Date | undefined} */
				let mtime = undefined;

				if (mtimeMetadataKey && typeof metadata[mtimeMetadataKey]?.value === 'string') {
					mtime = new Date(metadata[mtimeMetadataKey].value);
				}

				files[exportedAs.cropped] = {
					mtime,
					content: buffers.croppedBytes,
					compression: 0,
				};

				if (format === 'folder') {
					notify({
						event: 'writeFile',
						data: {
							filepath: exportedAs.cropped,
							content: buffers.croppedBytes,
						},
					});
				}

				if (include === 'full' && buffers.originalBytes) {
					files[exportedAs.original] = {
						mtime,
						content: buffers.originalBytes,
						compression: 0,
					};

					if (format === 'folder') {
						notify({
							event: 'writeFile',
							data: {
								filepath: exportedAs.original,
								content: buffers.originalBytes,
							},
						});
					}
				}
			}
		}

		if (format === 'folder') {
			notify({ event: 'progress', data: 1 });
			return new ArrayBuffer(0);
		}

		const zipfile = await unlessAborted(
			abortSignal,
			createZipArchive(files, {
				comment: `Generated by C.i.g.a.l.e on ${new Date().toISOString()}`,
			})
		);

		notify({ event: 'progress', data: 1 });
		return zipfile;
	}
);

swarp.previewResultsZip(async ({ sessionId, include }, _, { abortSignal }) => {
	const db = await openDatabase();
	const session = await db.get('Session', sessionId).then(Schemas.Session.assert);
	if (!session) throw new Error(`Session with ID ${sessionId} not found`);
	abortSignal?.throwIfAborted();

	const protocolId = session.protocol;
	const protocolUsed = await db.get('Protocol', protocolId).then(Schemas.Protocol.assert);
	if (!protocolUsed) throw new Error(`Protocol with ID ${protocolId} not found`);
	abortSignal?.throwIfAborted();

	const { exportedObservations, filepaths, exportedMetadataFiles } = await prepare({
		protocolUsed,
		sessionId,
		db,
		abortSignal,
	});

	return {
		'metadata.csv': [{ path: filepaths.metadata.csv, contentType: 'text/csv' }],
		'metadata.json': [{ path: filepaths.metadata.json, contentType: 'application/json' }],
		'metadata.files': exportedMetadataFiles.map(({ path, file: { contentType } }) => ({
			path,
			contentType,
		})),
		'images.cropped':
			include === 'metadataonly'
				? []
				: Object.values(exportedObservations).flatMap((o) =>
						o.images.map((i) => ({
							path: i.exportedAs.cropped,
							contentType: i.contentType,
						}))
					),
		'images.original':
			include !== 'full'
				? []
				: Object.values(exportedObservations).flatMap((o) =>
						o.images.map((i) => ({
							path: i.exportedAs.original,
							contentType: i.contentType,
						}))
					),
	};
});

swarp.estimateResultsZipSize(async ({ sessionId, include, cropPadding }, _, { abortSignal }) => {
	const db = await openDatabase();
	const session = await db.get('Session', sessionId).then(Schemas.Session.assert);
	if (!session) throw new Error(`Session with ID ${sessionId} not found`);
	abortSignal?.throwIfAborted();

	const protocolId = session.protocol;
	const protocolUsed = await db.get('Protocol', protocolId).then(Schemas.Protocol.assert);
	if (!protocolUsed) throw new Error(`Protocol with ID ${protocolId} not found`);
	abortSignal?.throwIfAborted();

	const metadataValueFiles = await db.getAllFromIndex(
		'MetadataValueFile',
		'sessionId',
		sessionId
	);

	const observations = await db.getAllFromIndex('Observation', 'sessionId', sessionId);
	const images = await Promise.all(
		Object.values(observations)
			.flatMap((o) => o.images)
			.map(async (id) => db.get('Image', id).then(Schemas.Image.assert))
	);
	abortSignal?.throwIfAborted();

	const imageFileStats = new Map<
		string,
		{ dimensions: { width: number; height: number }; fullSize: number; bytesPerPixel: number }
	>();
	const files = await db.getAllFromIndex('ImageFile', 'sessionId', sessionId);

	for (const { dimensions, id, ...file } of files) {
		const bytes = await accessBytes('ImageFile', file);
		imageFileStats.set(id, {
			dimensions,
			fullSize: bytes.byteLength,
			bytesPerPixel: bytes.byteLength / (dimensions.width * dimensions.height),
		});
	}

	abortSignal?.throwIfAborted();

	const metadataDefinitions = await db
		.getAll('Metadata')
		.then((ms) => ms.map((m) => Schemas.Metadata.assert(m)));
	abortSignal?.throwIfAborted();

	const cropMetadata = defaultCropMetadata(protocolUsed, metadataDefinitions);
	if (!cropMetadata) {
		throw new Error(
			`No crop metadata defined for protocol ${protocolUsed.id}, and default crop metadata does not apply to this protocol`
		);
	}

	const estimations = {
		json: (5300e3 / 94) * Object.keys(observations).length,
		csv: (30e3 / 94) * Object.keys(observations).length,
		files: sum(metadataValueFiles.map(({ size }) => size)),
		full: sum(
			images.map(({ fileId }) => {
				if (!fileId) return 0;
				const stats = imageFileStats.get(fileId);
				if (!stats) return 0;
				return stats.fullSize;
			})
		),
		// Infer cropped image's sizes based on their full image file's byte per pixel and the cropbox's dimensions
		cropped: sum(
			images.map(({ fileId, metadata }) => {
				if (!fileId) return 0;
				const stats = imageFileStats.get(fileId);
				if (!stats) return 0;
				const cropbox = MetadataRuntimeValue.boundingbox(metadata[cropMetadata.id]?.value);
				if (cropbox instanceof ArkErrors) return stats.fullSize;

				const { width, height } = parseCropPadding(cropPadding).apply(
					stats.dimensions,
					cropbox
				);

				const estimation = stats.bytesPerPixel * (width * height);

				// XXX: We determined experimentally that cropped size estimation has a +80% error when compared to real sizes.
				// We see that the estimated size is on average 6.37 times smaller than the real size. (with σ = 3.30 so... yeah not ideal)
				// This was determined over a sample of 50 images (we should probably do a bigger sample size, sth like 500 images)
				return estimation * 6.37;
			})
		),
	};

	const compressionRates = {
		json: 1 - 0.93,
		csv: 1 - 0.7,
		cropped: 1,
		full: 1,
		files: 1,
	} satisfies Record<keyof typeof estimations, number>;

	function computeEstimates(...things: (keyof typeof estimations)[]) {
		return {
			compressed: sum(things.map((thing) => compressionRates[thing] * estimations[thing])),
			uncompressed: sum(things.map((thing) => estimations[thing])),
		};
	}

	switch (include) {
		case 'metadataonly':
			return computeEstimates('json', 'csv', 'files');
		case 'croppedonly':
			return computeEstimates('json', 'csv', 'files', 'cropped');
		case 'full':
			return computeEstimates('json', 'csv', 'files', 'cropped', 'full');
		default:
			throw new Error(`Unknown include type: ${include}`);
	}
});

swarp.generateDarwinCoreExport(async ({ protocolId, sessionIds }, onProgress, { abortSignal }) => {
	return await unlessAborted(
		abortSignal,
		darwinCoreArchive({
			db: await openDatabase(),
			protocolId,
			sessionIds,
			onProgress(done, total) {
				onProgress?.({
					done,
					total,
				});
			},
		})
	);
});

async function prepare({
	protocolUsed,
	sessionId,
	db,
	abortSignal,
	onProgress,
}: {
	protocolUsed: DB.Protocol;
	sessionId: string;
	db: DatabaseHandle;
	abortSignal?: AbortSignal | undefined;
	onProgress?: undefined | ((progress: number) => void);
}) {
	const filepaths = protocolUsed.exports ?? {
		images: {
			cropped: ExportsFilepathTemplateObservation.assert(
				'cropped/{{sequence}}.{{extension image.filename}}'
			),
			original: ExportsFilepathTemplateObservation.assert(
				'original/{{sequence}}.{{extension image.filename}}'
			),
		},
		metadata: {
			json: 'analysis.json',
			csv: 'metadata.csv',
			files: ExportsFilepathTemplateMetadataFile.assert(
				'files/{{metadataKey}}/{{stem filename}}-{{id}}.{{extension filename}}'
			),
		},
	};

	const metadataDefinitionsRaw = await db.getAll('Metadata');
	const metadataDefinitions = metadataDefinitionsRaw.map((m) => Schemas.Metadata.assert(m));
	abortSignal?.throwIfAborted();

	const cropMetadata = defaultCropMetadata(protocolUsed, metadataDefinitions);

	if (!cropMetadata) {
		throw new Error(
			`No crop metadata defined for protocol ${protocolUsed.id}, and default crop metadata does not apply to this protocol`
		);
	}

	const session = await db.get('Session', sessionId).then(Schemas.Session.assert);
	const metadataValueFiles = await db.getAllFromIndex(
		'MetadataValueFile',
		'sessionId',
		sessionId
	);

	const sessionObservations = await db
		.getAllFromIndex('Observation', 'sessionId', sessionId)
		.then((obs) => obs.map((o) => Schemas.Observation.assert(o)));
	abortSignal?.throwIfAborted();

	const sessionImages = await db
		.getAllFromIndex('Image', 'sessionId', sessionId)
		.then((images) => images.map((img) => Schemas.Image.assert(img)));
	abortSignal?.throwIfAborted();

	const metadataOptions = await db.getAll('MetadataOption').then((opts) => {
		const options: Record<string, Record<string, (typeof opts)[number]>> = {};
		for (const opt of opts) {
			if (!options[opt.metadataId]) options[opt.metadataId] = {};
			options[opt.metadataId][opt.key] = opt;
		}
		return options;
	});
	abortSignal?.throwIfAborted();

	const exportedObservations: Record<string, typeof AnalyzedObservation.infer> = {};
	let sequence = 1;
	let observationNumber = 0;

	// To have stable sequence numbers, really useful for testing
	sessionObservations.sort(compareBy((o) => o.label + o.id));
	abortSignal?.throwIfAborted();

	const total = sum(sessionObservations.map((o) => o.images.length));

	for (const obs of sessionObservations) {
		observationNumber++;

		const metadata = addBaseUnitValues(
			metadataDefinitions,
			await addValueLabels(
				db,
				metadataOptions,
				observationMetadata({
					definitions: metadataDefinitions,
					observation: obs,
					medias: sessionImages,
				})
			)
		);
		abortSignal?.throwIfAborted();

		exportedObservations[obs.id] = {
			label: obs.label,
			number: observationNumber,
			metadata: toMetadataRecord(metadata),
			metadataErrors: obs.metadataErrors,
			protocolMetadata: toMetadataRecord(
				protocolMetadataValues('observations+images', protocolUsed, metadata)
			),
			images: [],
			sounds: [],
		};
		abortSignal?.throwIfAborted();

		// TODO: sounds
		for (const [i, imageId] of obs.images.entries()) {
			const databaseImage = sessionImages.find((i) => i.id === imageId);
			if (!databaseImage) continue;

			const metadataValues = addBaseUnitValues(
				metadataDefinitions,
				await addValueLabels(db, metadataOptions, databaseImage.metadata)
			);

			abortSignal?.throwIfAborted();

			const numberInObservation = i + 1;

			const image = {
				...databaseImage,
				sequence,
				numberInObservation,
				metadata: toMetadataRecord(metadataValues),
				protocolMetadata: toMetadataRecord(
					protocolMetadataValues('observations+images', protocolUsed, metadataValues)
				),
			};

			abortSignal?.throwIfAborted();

			const filepathsData = {
				observation: exportedObservations[obs.id],
				image,
				sequence,
				numberInObservation,
			};

			exportedObservations[obs.id].images.push({
				...image,
				sequence,
				numberInObservation,
				exportedAs: {
					original: filepaths.images.original.render(filepathsData),
					cropped: filepaths.images.cropped.render(filepathsData),
				},
			});

			abortSignal?.throwIfAborted();

			onProgress?.(sequence / total);

			sequence++;
		}
	}

	const exportedMetadataFiles = metadataValueFiles
		.map(({ id, ...file }, i) => {
			// Find metadata value associated with this file
			let source:
				| undefined
				| {
						kind: 'session' | 'observation' | 'image';
						metadataId: string;
						image?: typeof AnalyzedImage.inferOut;
						observation?: typeof AnalyzedObservation.inferOut;
				  };

			function matches(candidate: {
				metadataId: string;
				value: RuntimeValue | null;
			}): boolean {
				return (
					candidate.value === id &&
					metadataDefinitions.find((m) => m.id === candidate.metadataId)?.type === 'file'
				);
			}

			source = entries(session.metadata)
				.map(([metadataId, { value }]) => ({
					kind: 'session' as const,
					metadataId,
					value,
				}))
				.find(matches);

			source ??= Object.values(exportedObservations)
				.flatMap((o) =>
					entries(o.metadata).map(([metadataId, { value }]) => ({
						kind: 'observation' as const,
						metadataId,
						value,
						observation: o,
					}))
				)
				.find(matches);

			source ??= Object.values(exportedObservations)
				.flatMap((o) => o.images.map((i) => [o, i] as const))
				.flatMap(([o, i]) =>
					entries(i.metadata).map(([metadataId, { value }]) => ({
						kind: 'image' as const,
						metadataId,
						value,
						image: i,
						observation: o,
					}))
				)
				.find(matches);

			if (!source) {
				console.warn(`Could not find source for metadata value file with ID ${id}`);
				return;
			}

			const path = filepaths.metadata.files.render({
				id,
				sequence: i + 1,
				metadataKey: removeNamespaceFromMetadataId(source.metadataId),
				metadata: metadataDefinitionsRaw.find((m) => m.id === source.metadataId)!,
				session: source.kind === 'session' ? { id: sessionId } : undefined,
				observation: source.observation,
				image: source.image,
				filename: file.filename,
				size: file.size,
				contentType: file.contentType,
			});

			return { id, path, file };
		})
		.filter(nonnull);

	return {
		exportedObservations,
		filepaths,
		cropMetadata,
		exportedMetadataFiles,
		sessionMetadata: addBaseUnitValues(
			metadataDefinitions,
			await addValueLabels(db, metadataOptions, session.metadata)
		),
	};
}
