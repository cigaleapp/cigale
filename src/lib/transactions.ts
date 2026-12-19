import type * as DB from './database.js';
import type { IDBTransactionWithAtLeast } from './idb.svelte.js';
import type { IDBPTransaction } from 'idb';

import { nanoid } from 'nanoid';

import { isReactiveTable } from './database.js';
import * as db from './idb.svelte.js';
import { openDatabase } from './idb.svelte.js';

type AnyTables = Array<keyof typeof DB.Tables>;

export async function openTransaction<Tables extends AnyTables, Mode extends IDBTransactionMode>(
	tables: Tables,
	options: {
		mode: Mode;
		tx?: DBTransaction<Tables, Mode> | undefined | null;
	},
	executor: TransactionExecutor<Tables, Mode>
) {
	return new DBTransaction(tables, options.mode).run(options.tx ?? undefined, executor);
}

export class DBTransaction<
	Tables extends AnyTables,
	Mode extends IDBTransactionMode = 'readwrite',
> {
	#postHooks: Array<() => Promise<void>> = [];
	#tx: IDBPTransaction<db.IDBDatabaseType, AnyTables & Tables, Mode> | undefined;
	#sessionId: string;

	id = nanoid(8);

	constructor(
		public tables: Tables,
		public mode: Mode,
		public options: TransactionOptions = {}
	) {
		this.#sessionId =
			options.refresh?.sessionId ?? localStorage.getItem('currentSessionId') ?? '';
	}

	async open(executor: TransactionExecutor<Tables, Mode>) {
		return this.run(undefined, executor);
	}

	async run<T extends AnyTables & Tables>(
		existing: DBTransaction<T, Mode> | undefined,
		executor: TransactionExecutor<T, Mode>
	) {
		const parent = existing ?? this;
		await parent.init();

		console.debug(`txn execute ${parent.id}`);
		await executor(parent, {
			abortSignal: parent.options.abortSignal,
			afterwards: (actions) => {
				parent.#postHooks.push(actions);
			},
		});

		if (!existing) {
			console.debug(`txn finish ${parent.id}`);

			for (const hook of this.#postHooks.toReversed()) {
				await hook();
			}

			for (const table of this.tables) {
				if (!isReactiveTable(table)) continue;
				await db.tables[table].refresh(this.#sessionId);
			}
		}
	}

	async init() {
		if (!this.#tx) {
			const db = await openDatabase();
			console.debug(`txn init ${this.id}`);
			this.#tx = db.transaction(this.tables, this.mode);
		}
	}

	/** Should only be used WITHIN a transaction executor, otherwise it'll throw */
	get tx() {
		if (!this.#tx) throw new Error(`Dont use DBTransaction.tx outside of a executor`);
		return this.#tx;
	}

	objectStore<T extends Tables[number]>(name: T) {
		if (!this.#tx)
			throw new Error(`Dont use DBTransaction.objectStore() outside of a executor`);

		return this.tx.objectStore(name);
	}
}

type TransactionOptions = {
	refresh?: {
		sessionId: string;
	};
	abortSignal?: AbortSignal | undefined;
};

type TransactionExecutorTools = {
	abortSignal: AbortSignal | undefined;
	/**
	 * Register actions to run after the transaction completes. Especially useful if you don't know whether you are re-using a parent transaction or not. Hooks registered last are run first
	 */
	afterwards: (actions: () => Promise<void>) => void;
};

export type TransactionExecutor<Tables extends AnyTables, Mode extends IDBTransactionMode> = (
	tx: DBTransaction<Tables, Mode>,
	tools: TransactionExecutorTools
) => Promise<void>;
