import { readFile, writeFile } from 'node:fs/promises';
import type { FixturePaths } from '../filepaths.js';

import JSZip from 'jszip';

import { absoluteFixturePath } from './core.js';

export function zipMutator(
	source: FixturePaths.Any
): (saveAs: FixturePaths.Any, mutator: (zip: JSZip) => Promise<void>) => Promise<void> {
	return async (saveAs, mutator) => {
		const zipData = await readFile(absoluteFixturePath(source));
		const zip = await JSZip.loadAsync(zipData);
		await mutator(zip);
		const newZipData = await zip.generateAsync({ type: 'nodebuffer' });
		await writeFile(absoluteFixturePath(saveAs), newZipData);
	};
}
