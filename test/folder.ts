import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type FileSet } from '../src/storage/jsonFiles';
import { layoutOf } from '../src/storage/layout';
import type { Project } from '../src/core/model/types';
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

/** Windows does not replace a file while a thread reads it. The program tries again for a while then, and so does this. */
export function replace(from: string, to: string): void {
  for (let n = 0; ; n++) {
    try { return renameSync(from, to); } catch (e) { if (process.platform !== 'win32' || n === 200) throw e; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
}

/** The files as they were in format 3, before a message had a file of its own. */
export const format3 = (p: Project): FileSet => toFiles(p, layoutOf(3));

/** The files with one text put in the place of another, in the one file that has it, and which that is. */
export function altered(files: FileSet, from: string | RegExp, to: string): { files: FileSet; name: string } {
  const [name, ...more] = Object.keys(files).filter((n) => !n.startsWith('committed/') && files[n].search(from instanceof RegExp ? from : new RegExp(from.replace(/[^\w\s]/g, '\\$&'))) >= 0);
  if (!name || more.length) throw new Error(`"${from}" is in ${name ? [name, ...more].join(', ') : 'no file'}.`);
  return { name, files: { ...files, [name]: files[name].replace(from, to) } };
}

/** The files as they were in format 2, with commits, releases and the committed design in changes.json. */
export function format2(p: Project): FileSet {
  const { 'people.json': people, ...files } = toFiles(p, layoutOf(2));
  return p.lastChanged ? { ...files, 'people.json': people } : files;
}
