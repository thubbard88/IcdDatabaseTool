import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

/** The sample aircraft in the package, and the copy of it that a user works on. Knows nothing of the editor. */

export const SAMPLE = 'puffin-p212';

const there = (file: string) => stat(file).then(() => true, () => false);

/** The folder of an earlier copy in `parent`, if there is one. */
export async function earlierCopy(parent: string): Promise<string | undefined> {
  const folder = path.join(parent, SAMPLE);
  return (await there(path.join(folder, 'icd', 'project.json'))) ? folder : undefined;
}

/** A new folder in `parent`: "puffin-p212", or the next free name. It is made here, so that nothing is ever written over. */
async function newFolder(parent: string): Promise<string> {
  for (let n = 1; ; n++) {
    const folder = path.join(parent, n === 1 ? SAMPLE : `${SAMPLE}-${n}`);
    try {
      await mkdir(folder);
      return folder;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
}

// Folder by folder: the Node of the oldest editor that is allowed cannot list a folder with what is below it.
async function fill(from: string, to: string): Promise<void> {
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const copy = path.join(to, entry.name);
    if (entry.isDirectory()) {
      await mkdir(copy);
      await fill(source, copy);
    } else await writeFile(copy, await readFile(source), { flag: 'wx' });
  }
}

/** Copies the sample at `from` into a new folder in `parent`, and says which. The files are written anew, so they can be changed however the package is kept. */
export async function copySample(from: string, parent: string): Promise<string> {
  const to = await newFolder(parent);
  try {
    await fill(from, to);
  } catch (e) {
    // Half a sample is no use, and the folder is the one made above.
    await rm(to, { recursive: true, force: true });
    throw e;
  }
  return to;
}
