import type { BlockSettings, Project, SoftwareBlock } from '../model/types';
import type { Result } from './edit';
import { blockById, blockPath } from './find';

/**
 * Where the hand-written source of a block is, and where the generated files go (issue 436). All paths come with the
 * project, which can be one that somebody else wrote. Here is what can be told from the text of a path alone. Where it
 * leads on disk is the matter of storage/generatedFiles.ts. Nothing here reads a file.
 */

const NOT_IN_NAMES = /[\u0000-\u001f:*?"<>|]/;

export type Folder = 'sourceRoot' | 'generatedFolder';

/**
 * The one folder inside the project folder that takes generated files. One fixed name, and no list of the forbidden ones: a
 * later version can add folders of its own. No folder of the workbench is ever called so.
 */
export const GENERATED = 'generated';
export const ONLY_GENERATED = `inside the project folder only ${GENERATED}, or a folder in it, takes generated files`;

/** The parts of a relative path, without "." and empty ones, or why it is not one. ".." stands only at the start. */
function relative(text: string): { parts: string[] } | { why: string } {
  if (text.startsWith('/') || /^[A-Za-z]:/.test(text)) return { why: `${text} is a whole path. Give it from the project folder, such as ../src.` };
  if (text.includes('\\')) return { why: `Write ${text} with / between the folders.` };
  if (NOT_IN_NAMES.test(text)) return { why: `${text} has a sign that a folder or file name cannot have.` };
  const parts = text.split('/').filter((part) => part !== '' && part !== '.');
  const ups = parts.findIndex((part) => part !== '..');
  if (ups >= 0 && parts.slice(ups).includes('..')) return { why: `In ${text}, write .. only at the start.` };
  if (parts.some((part) => part.toLowerCase() === '.git')) return { why: `${text} is inside the folder of Git. Choose another one.` };
  return { parts };
}

/** Why this cannot be the folder, in a sentence. Undefined when it can. An empty text means that it is not set. */
export function folderRefusal(which: Folder, text: string): string | undefined {
  const typed = text.trim();
  if (!typed) return undefined;
  const read = relative(typed);
  if ('why' in read) return read.why;
  if (which !== 'generatedFolder') return undefined;
  if (!read.parts.length) return `${typed} is the project folder itself, which holds the data. Name another folder.`;
  if (read.parts.every((part) => part === '..')) return `${typed} holds the project folder, and the data in it. Name another folder.`;
  // One that leaves the project folder and comes back is found where it leads on disk.
  if (read.parts[0] !== '..' && read.parts[0].toLowerCase() !== GENERATED) return `${typed} cannot be used: ${ONLY_GENERATED}.`;
  return undefined;
}

/** The folder as it is stored and used. Absent: the project folder itself, or for generated files none. */
export const folderOfSetting = (text: string): string => {
  const read = relative(text.trim());
  return 'why' in read ? text.trim() : read.parts.join('/');
};

/** One name of a package or a target. Only signs that need no quoting in BUILD.bazel. */
const PART = '(?!\\.+(?:[/:]|$))[A-Za-z0-9_.+=~@-]+';
const WAY = `${PART}(?:/${PART})*`;
/** `//src/app:__pkg__`, `@other//src/app`, `//:group` or `:group`. */
const LABEL = new RegExp(`^(?:(?:@{1,2}[A-Za-z0-9_.+~-]*)?//(?:${WAY}(?::${WAY})?|:${WAY})|:${WAY})$`);
const ALONE = ['//visibility:public', '//visibility:private'];

/** Why these cannot be the visibility in BUILD.bazel, in a sentence. Undefined when they can. None at all: everybody, as without the setting. */
export function visibilityRefusal(labels: readonly string[]): string | undefined {
  const wrong = labels.find((x) => typeof x !== 'string' || !LABEL.test(x) || (/^@{0,2}\/\/visibility(?:[:/]|$)/.test(x) && !ALONE.includes(x)));
  if (wrong !== undefined) return `${JSON.stringify(wrong)} is not a visibility of Bazel. Write one label on each line, such as //src/app:__subpackages__ or //src/app:__pkg__.`;
  const alone = labels.find((x) => ALONE.includes(x));
  return alone !== undefined && new Set(labels).size > 1 ? `${alone} stands by itself. Remove it, or the other labels.` : undefined;
}

export interface SourceChange extends Partial<Record<Folder, string>> {
  /** Labels. Empty: everybody. */
  visibility?: readonly string[];
  /** Whether the test programs are written. */
  tests?: boolean;
}

/** One edit of these settings. Only those that are given change, and an empty one is taken away. */
export function setSourceSettings(p: Project, change: SourceChange): Result {
  const next: BlockSettings = { ...p.blockSettings };
  for (const key of ['sourceRoot', 'generatedFolder'] as const) {
    const typed = change[key];
    if (typed === undefined) continue;
    const why = folderRefusal(key, typed);
    if (why) return { refused: why };
    const folder = folderOfSetting(typed);
    if (folder) next[key] = folder;
    else delete next[key];
  }
  if (change.visibility !== undefined) {
    const labels = [...new Set(change.visibility.map((x) => x.trim()).filter(Boolean))];
    const why = visibilityRefusal(labels);
    if (why) return { refused: why };
    if (labels.length) next.bazelVisibility = labels;
    else delete next.bazelVisibility;
  }
  if (change.tests === false) next.tests = false;
  else if (change.tests) delete next.tests;
  const was = p.blockSettings;
  if (next.sourceRoot === was?.sourceRoot && next.generatedFolder === was?.generatedFolder && next.tests === was?.tests && JSON.stringify(next.bazelVisibility) === JSON.stringify(was?.bazelVisibility)) return { project: p };
  if (Object.keys(next).length) return { project: { ...p, blockSettings: next } };
  const { blockSettings: _gone, ...project } = p;
  return { project: project as Project };
}

/**
 * The path of a source file below the source root. A Bazel label becomes a path by its text only: //src/nav:filter.cpp is
 * src/nav/filter.cpp (section 6 of docs/design/software-blocks.md).
 */
export function sourcePathOf(stored: string): { path: string } | { why: string } {
  if (stored.startsWith('@')) return { why: `${stored} is a label of another repository. Give the path of the file below the source root.` };
  let path = stored;
  if (stored.startsWith('//')) {
    const [folder, file, ...more] = stored.slice(2).split(':');
    if (!file || more.length) return { why: `${stored} names no file. A label such as //src/nav:filter.cpp does.` };
    path = folder ? `${folder}/${file}` : file;
  }
  const read = relative(path);
  if ('why' in read) return { why: read.why };
  if (read.parts[0] === '..') return { why: `${stored} leads out of the source folder. It is not opened.` };
  return read.parts.length ? { path: read.parts.join('/') } : { why: 'No source file is set.' };
}

/** What to look for in the source file, the best first. The first says what is missing when none is there. */
export function namesToFind(p: Project, block: SoftwareBlock): string[] {
  const symbol = block.source?.symbol?.trim();
  const namespace = ['icd_blocks', ...blockPath(p, block.id)].join('::');
  if (block.source?.form === 'class') {
    const last = symbol?.split('::').pop();
    return symbol && last ? [...new Set([`class ${last}`, `struct ${last}`, symbol, last])] : [`${namespace}::Block`, block.name];
  }
  return [...(symbol ? [symbol] : []), `${namespace}::Block::step`, 'Block::step'];
}

const partOfName = (c: string | undefined): boolean => !!c && /[A-Za-z0-9_]/.test(c);

/**
 * Where the first of these names stands in a text, as a plain search: a name is never read as a pattern. Not inside a longer
 * name. Line and column count from 0.
 */
export function whereNamed(text: string, names: readonly string[]): { line: number; column: number; length: number } | undefined {
  for (const name of names) {
    if (!name) continue;
    for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
      if (partOfName(name[0]) && partOfName(text[at - 1])) continue;
      if (partOfName(name[name.length - 1]) && partOfName(text[at + name.length])) continue;
      const before = text.slice(0, at);
      return { line: before.split('\n').length - 1, column: at - (before.lastIndexOf('\n') + 1), length: name.length };
    }
  }
  return undefined;
}

/** The path of the generated header of a block, below the generated folder. Undefined for a block without a root. */
export function headerPath(p: Project, blockId: string): string | undefined {
  const path = blockById(p, blockId) ? blockPath(p, blockId) : [];
  return path.length ? `${['icd_blocks', ...path].join('/')}.hpp` : undefined;
}
