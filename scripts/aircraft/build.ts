import { copyFileSync, cpSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { JsonRepository } from '../../src/storage/jsonRepository';
import { named } from '../../src/core/stored/names';
import { kept, opened } from '../../src/core/stored/records';
import type { Project } from '../../src/core/model/types';
import { readAll } from './files';
import { story } from './history';
import { ids } from './ids';

/**
 * Makes the sample aircraft in `out`: the start data with the full aircraft added to it. `source` is the folder of
 * this script, which holds the start data and the README of the result. Nothing is written outside `out`, and a
 * folder with something in it is refused.
 */
export async function build(source: string, out: string): Promise<void> {
  if (existsSync(out) && (!statSync(out).isDirectory() || readdirSync(out).length)) throw new Error(`${out} is not an empty folder. Nothing written.`);
  const before = join(source, 'start');
  cpSync(before, out, { recursive: true });
  const repo = new JsonRepository(out);
  const loaded = (await repo.load())!;
  const start: Project = named(opened(loaded.project));
  const p = story(start, ids(readAll(before)));
  await repo.save(kept(p), loaded.revision, loaded.unknown);
  copyFileSync(join(source, 'data-readme.md'), join(out, 'README.md'));
}
