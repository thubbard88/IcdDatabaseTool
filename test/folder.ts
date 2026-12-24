import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type FileSet } from '../src/storage/jsonFiles';
import { layoutOf } from '../src/storage/layout';
import type { Project } from '../src/webview/model/types';
import { toFiles } from './present';

/** Everything in a data folder, by path with "/" in it, folders within it included. Git's own is left out. */
export function readFolder(dir: string, below = ''): FileSet {
  return Object.fromEntries(readdirSync(join(dir, below), { withFileTypes: true }).filter((e) => e.name !== '.git').sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((e) => {
    const name = below ? `${below}/${e.name}` : e.name;
    return e.isDirectory() ? Object.entries(readFolder(dir, name)) : [[name, readFileSync(join(dir, name), 'utf8')]];
  }));
}

/** Makes a folder hold exactly these files, beside hidden ones. */
export function writeFolder(dir: string, files: FileSet): void {
  for (const name of Object.keys(readFolder(dir))) if (!name.startsWith('.') && !(name in files)) rmSync(join(dir, name));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}

/** The files as they were in format 2, with commits, releases and the committed design in changes.json. */
export function format2(p: Project): FileSet {
  const { 'people.json': people, ...files } = toFiles(p, layoutOf(2));
  return p.lastChanged ? { ...files, 'people.json': people } : files;
}
