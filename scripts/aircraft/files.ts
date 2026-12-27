import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The text of every file in a data folder. */
export const readAll = (at: string): string => readdirSync(at, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? [readAll(join(at, e.name))] : e.name.endsWith('.json') ? [readFileSync(join(at, e.name), 'utf8')] : [])).join('\n');
