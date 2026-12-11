/**
 * Minimal local utilities so that `protocols-server` is self-contained and does
 * not pull in the heavy `#lib/utils.js` module (and its transitive dependencies)
 * at runtime. These are verbatim copies of the implementations in
 * `src/lib/utils.ts`.
 */

export function nonnull<T>(value: T): value is NonNullable<T> {
	return value !== null && value !== undefined;
}

type MaybeArray<T> = T | T[];

export function ensureArray<T>(subject: MaybeArray<T>): T[] {
	return Array.isArray(subject) ? subject : [subject];
}

/**
 * Replaces accents and punctuations with dashes, lowercases, and replaces
 * accents with ASCII equivalents.
 */
export function slugify(text: string): string {
	const result = text
		.normalize(/* @wc-ignore */ 'NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[^\w\s-]/g, '')
		.trim()
		.replace(/[\s_-]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.toLowerCase();

	if (!result) throw new Error(`Cannot slugify "${text}" (result is empty)`);

	return result;
}

/**
 * Specify an array value to put a param multiple times:
 * ```js
 * const params = searchParams({ foo: ['bar', 'quux'] })
 * result.toString() === "foo=bar&foo=quux"
 * ```
 */
export function searchParams(init: Record<string, MaybeArray<string | number>>): URLSearchParams {
	return new URLSearchParams(
		Object.entries(init).flatMap(([key, values]) =>
			ensureArray(values).map((value) => [key, value.toString()])
		)
	);
}
