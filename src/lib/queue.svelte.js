import { classifyMedia } from '#lib/classification.svelte.js';
import { inferBoundingBoxes } from '#lib/detection.svelte.js';
import { errorMessage, plural } from '#lib/i18n.js';
import { imageFileId } from '#lib/images.js';
import { processImageFile } from '#lib/import/images.svelte.js';
import { Channel } from '#lib/iterables.js';
import { sendNotification } from '#lib/notifications.js';
import { importResultsZip } from '#lib/results.svelte.js';
import { isSidecar } from '#lib/sidecars.js';
import { uiState } from '#lib/uistate.svelte.js';
import { ensureArray, isZip, range } from '#lib/utils.js';

import { processAudioFile } from './import/audio.svelte.js';

/**
 * @type {undefined | ProcessingQueue}
 */
let processingQueue;

/**
 * @typedef {object} ProcessingQueueTask
 * @property {object} [importing]
 * @property {File} importing.file
 * @property {string} importing.id
 * @property {File[]} importing.sidecars sidecar files used to resolve sidecar metadata inferences on import
 * @property {object} [detection]
 * @property {string} detection.fileId
 * @property {object} [classification]
 * @property {string} classification.subjectId
 * @property {() => Promise<void>} [ondone] called when the task is done (success or failure)
 */

class ProcessingQueue {
	/**
	 * Used to prevent flooding of the console
	 * @type {undefined|number}
	 */
	#lastProgressLog = undefined;

	/**
	 * @param {object} param0
	 * @param {import('swarpc').SwarpcClient<typeof import('#worker/procedures.js').PROCEDURES>} param0.swarpc
	 * @param {Map<string, import("swarpc").CancelablePromise["cancel"]>} [param0.cancellers]
	 * @param {number} [param0.parallelism]
	 */
	constructor({ swarpc, cancellers, parallelism = 1 }) {
		this.swarpc = swarpc;
		this.cancellers = cancellers;
		this.parallelism = parallelism;
		/**
		 * @type {ProcessingQueueTask[]}
		 */
		this.tasks = [];
		this.taskIds = new Set();

		this.abortController = new AbortController();

		$effect(() => {
			this.start().finally(() => this.logWarning(null, 'Processing queue mainloop exited'));
		});

		$effect(() => {
			if (this.#lastProgressLog && performance.now() - this.#lastProgressLog < 1_000) return;
			this.log(null, 'Progress is', uiState.processing.done, '/', uiState.processing.total);
			this.#lastProgressLog = performance.now();
		});
	}

	/** Callbacks when a certain task ID is done */
	/** @type {Map<string, Array<() => Promise<void>>>} */
	#subscribers = new Map();

	async start() {
		this.log(
			null,
			`Starting processing queue mainloop with up to ${this.parallelism} concurrent tasks`
		);
		this.#subscribers.clear();

		while (true) {
			while (this.tasks.length > 0) {
				await new Promise((resolve, reject) => {
					this.abortController.signal.addEventListener('abort', () => {
						resolve(undefined);
					});

					Promise.allSettled(range(this.parallelism).map(async () => this.pop())).then(
						(results) => {
							if (results.some((r) => r.status === 'rejected')) {
								reject(
									results
										.filter((r) => r.status === 'rejected')
										.map((r) => r.reason)
								);
							} else {
								resolve(undefined);
							}

							// TODO do this granularly at each this.pop(),
							// without triggering race conditions.
							// Might require using an atomic int, but the int has
							// to be Svelte-reactive too? hmmm...
							uiState.processing.done += results.length;

							if (this.tasks.length === 0) {
								this.#drained();
							}
						}
					);
				});
			}

			// Once queue empty, busywait for new tasks with 100ms delay.
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}

	/**
	 * Log a message with a prefix.
	 * @param {string|null} id
	 * @param {string} message
	 * @param {...any} args
	 */
	log(id, message, ...args) {
		console.debug(`[ProcessingQueue] ${id ? id + ': ' : ''}${message}`, ...args);
	}

	/**
	 * Log a warning message with a prefix.
	 * @param {string|null} id
	 * @param {string} message
	 * @param {...any} args
	 */
	logWarning(id, message, ...args) {
		console.warn(`[ProcessingQueue] ${id ? id + ': ' : ''}${message}`, ...args);
	}

	/**
	 * To be called when queue is drained (when all tasks have been done)
	 */
	#drained() {
		this.log(null, 'Queue was drained');
		uiState.loadingMedia.clear();
		uiState.queuedImages.clear();
		document.dispatchEvent(new CustomEvent('processing-queue-drained'));
		setTimeout(() => {
			uiState.processing.reset();
		}, 500);
	}

	/**
	 * Get ID of Image or ImageFile processed by the task.
	 * @param {ProcessingQueueTask} task
	 */
	taskSubjectId(task) {
		if (task.importing) {
			return task.importing.id;
		}

		if (task.detection) {
			return task.detection.fileId;
		}

		if (task.classification) {
			return task.classification.subjectId;
		}

		throw new Error('Task must have either importing, detection or classification');
	}

	/**
	 * @param {ProcessingQueueTask} task
	 */
	taskId(task) {
		// TODO for now, we only support one task per subject.
		return this.taskSubjectId(task);
	}

	/**
	 *
	 * @param {ProcessingQueueTask} task
	 * @param {() => Promise<void>} [onDone] called when the task is finished
	 */
	push(task, onDone) {
		const id = this.taskId(task);

		if (onDone) {
			const subs = this.#subscribers.getOrInsert(id, []);
			subs.push(onDone);
		}

		if (this.taskIds.has(id)) {
			this.logWarning(id, 'Task already in queue, skipping.', task);
			return;
		}

		this.log(id, 'push', task);

		this.tasks.push(task);
		this.taskIds.add(this.taskId(task));

		uiState.processing.total++;

		uiState.queuedImages.add(this.taskSubjectId(task));

		if (task.importing)
			uiState.processing.files.push({
				name: task.importing.file.name,
				id: task.importing.id,
				addedAt: new Date(),
			});
	}

	/**
	 * Cancel a task in the processing queue.
	 * @param {string} taskSubjectId
	 * @param {string} reason
	 * @returns
	 */
	cancel(taskSubjectId, reason) {
		this.log(taskSubjectId, 'cancel', reason);

		this.abortController.abort(taskSubjectId);

		const cancel = this.cancellers?.get(taskSubjectId);

		cancel?.(reason);
		this.tasks = this.tasks.filter((t) => this.taskSubjectId(t) !== taskSubjectId);
		uiState.processing.removeFile(taskSubjectId);
		uiState.queuedImages.delete(taskSubjectId);
		uiState.loadingMedia.delete(taskSubjectId);
		uiState.processing.total--;
	}

	/**
	 * Cancel all tasks in the processing queue.
	 * @param {string} reason
	 */
	cancelAll(reason) {
		if (!this.cancellers) throw new Error('No cancellers map set, cannot cancel all tasks.');

		for (const subjectId of this.cancellers.keys()) {
			this.cancel(subjectId, reason);
		}
	}

	async pop() {
		const task = this.tasks.shift();
		if (!task) {
			this.logWarning(null, 'No task to pop, queue is empty');
			return;
		}

		this.log(this.taskId(task), 'pop', $state.snapshot(task));

		this.taskIds.delete(this.taskId(task));

		uiState.queuedImages.delete(this.taskSubjectId(task));
		uiState.loadingMedia.add(this.taskSubjectId(task));

		const { detection, classification, importing } = task;

		uiState.processing.task = importing ? 'import' : detection ? 'detection' : 'classification';

		try {
			if (importing) {
				const { file, id } = importing;
				if (isZip(file.type)) {
					await importResultsZip(file, id);
				} else if (file.type.startsWith('audio/')) {
					await processAudioFile(this.swarpc, importing);
				} else {
					await processImageFile(importing);
				}
			} else if (detection) {
				await inferBoundingBoxes(this.swarpc, detection.fileId, this.cancellers);
			} else if (classification) {
				await classifyMedia(this.swarpc, classification.subjectId, this.cancellers);
			}

			uiState.processing.removeFile(this.taskSubjectId(task));
		} catch (error) {
			console.error(`While doing ${this.taskId(task)}: `, { error, task });
			uiState.erroredMedia.set(this.taskSubjectId(task), errorMessage(error));
		} finally {
			uiState.loadingMedia.delete(this.taskSubjectId(task));

			const subscribers = this.#subscribers.get(this.taskId(task)) ?? [];
			void Promise.all(subscribers.map((sub) => sub()));
		}
	}
}

/**
 * Import new files and add them to the processing queue.
 * @param {File[]} files
 */
export function importMore(files) {
	scheduleBatch(
		files
			// Don't try importing sidecar files themselves
			.filter((file) => !isSidecar(file.name))
			.map((file) => ({
				importing: {
					file,
					id: imageFileId(),
					// Attach all sidecar files to each task
					// Should be OK since we only read their content when needed
					sidecars: $state.snapshot(files.filter((f) => isSidecar(f.name))),
				},
			})),
		{
			title: 'Import des images terminé',
			body: plural(files.length, ['1 image importée', `# images importées`]),
			tag: 'import-complete',
		}
	);
}

/**
 * Add detection tasks to the processing queue.
 * @param {string[]} fileIds
 */
export function detectMore(fileIds) {
	scheduleBatch(
		fileIds.map((fileId) => ({ detection: { fileId } })),
		{
			title: 'Détection terminée',
			body: plural(fileIds.length, ['1 image traitée', `# images traitées`]),
			tag: 'detection-complete',
		}
	);
}

/**
 * Add classification tasks to the processing queue.
 * @param  {string[]} imageIds
 */
export function classifyMore(imageIds) {
	scheduleBatch(
		imageIds.map((subjectId) => ({ classification: { subjectId } })),
		{
			title: 'Classification terminée',
			body: plural(imageIds.length, ['1 image classée', `# images classées`]),
			tag: 'classification-complete',
		}
	);
}

/**
 * Cancel one or more tasks in the processing queue.
 * @param {string | string[]} subjectIds
 * @param {string} reason
 * @throws {Error} if the processing queue is not initialized
 */
export function cancelTask(subjectIds, reason) {
	for (const subjectId of ensureArray(subjectIds)) {
		withQueue((q) => q.cancel(subjectId, reason));
	}
}

/**
 *
 * @param {ProcessingQueueTask[]} tasks
 * @param {{title: string} & NotificationOptions} notification when batch is done
 */
function scheduleBatch(tasks, { title, ...options }) {
	/** @type {undefined | Channel<boolean>} */
	const processing = tasks.length > 0 ? new Channel(tasks.length) : undefined;

	tasks.map((task) =>
		withQueue((q) =>
			q.push(task, async () => {
				processing?.push(true);
			})
		)
	);

	void (async () => {
		if (!processing) return;
		await processing.done;
		await sendNotification(title, {
			icon: '/icon.png',
			badge: '/badge.png',
			...options,
		});
	})();
}

/**
 *
 * @param {ProcessingQueue | undefined} queue
 * @returns {asserts queue is ProcessingQueue}
 */
function assertQueueInitialized(queue) {
	if (!queue)
		throw new Error('Processing queue not initialized. Call initializeProcessingQueue first.');
}

/**
 * Initialize the processing queue. Must be called in a root $effect (during component initialization).
 * @param {object} arg0
 * @param {import('swarpc').SwarpcClient<typeof import('#worker/procedures.js').PROCEDURES>} arg0.swarpc
 * @param {Map<string, import("swarpc").CancelablePromise["cancel"]>} [arg0.cancellers]
 * @param {number} [arg0.parallelism]
 */
export function initializeProcessingQueue(arg0) {
	processingQueue ??= new ProcessingQueue({
		parallelism: Math.ceil(navigator.hardwareConcurrency / 2),
		...arg0,
	});
}

/**
 * @template T
 * @param {(queue: ProcessingQueue) => T} fn
 * @returns {T}
 */
export function withQueue(fn) {
	assertQueueInitialized(processingQueue);

	return fn(processingQueue);
}
