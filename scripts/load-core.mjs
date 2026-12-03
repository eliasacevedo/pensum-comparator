// Loads every src/core/*.js classic script (in build order) so Node code and tests can use
// `globalThis.PensumCore`:   import '../scripts/load-core.mjs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { coreFiles, root } from './sources.mjs';

for (const f of coreFiles()) await import(pathToFileURL(join(root, f)).href);

export const core = globalThis.PensumCore;
