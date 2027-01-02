import type { Project, SoftwareBlock } from '../../model/types';
import { sha256 } from '../../sha256';
import { blockById, blockPath, blocksOf, rootOf } from '../find';
import { buildFile } from './bazel';
import { chartCpp } from './chart';
import { errorOf } from './errors';
import { harnessOf, harnessSupport } from './harness';
import { glueOf } from './glue';
import { headerOf, leftOutOf } from './header';
import { logicCode } from './logic';
import { typesHeader } from './types';

/**
 * All files that are generated for the blocks of a project (section 6 of docs/design/software-blocks.md), and how they
 * stand against what is in a folder. The command line tool, the editor and the C++ check use these functions, so that all
 * three write the same and say the same. Nothing here reads or writes a file.
 */

export interface GeneratedFile { path: string; text: string }
export interface LeftOut { block: string; reason: string }
/** `once`: files that are written when they are not there, and belong to the team from then on. */
export interface BlockFiles { files: GeneratedFile[]; once: GeneratedFile[]; leftOut: LeftOut[]; /** The root blocks: by them a folder knows whose files it holds. */ roots: string[] }
/** `source` is the text of icd.source. `bazel: false` leaves BUILD.bazel out. */
export interface FileOptions { source: string; bazel?: boolean }

interface Made { files: GeneratedFile[]; once?: GeneratedFile[] }
type Generator = (p: Project, block: SoftwareBlock, source: string, path: string) => Made | { leftOut: string };

/** The header of a block, and the calls.hpp of one that has calls. */
const header: Generator = (p, b, source, path) => {
  const made = headerOf(p, b.id, source);
  if ('leftOut' in made) return made;
  return { files: [{ path: `${path}.hpp`, text: made.text }, ...(made.calls ? [{ path: `${path}/calls.hpp`, text: made.calls }] : [])] };
};

const parent: Generator = (p, b, source, path) => {
  const made = glueOf(p, b.id, source);
  if ('leftOut' in made) return made;
  return { files: [{ path: `${path}.hpp`, text: made.header }, { path: `${path}.cpp`, text: made.code }, ...(made.calls ? [{ path: `${path}/calls.hpp`, text: made.calls }] : [])] };
};

const chart: Generator = (p, b, source, path) => {
  const made = chartCpp(p, b.id, source);
  return 'leftOut' in made ? made : { files: [{ path: `${path}.hpp`, text: made.header }, { path: `${path}.cpp`, text: made.code }] };
};

const logic: Generator = (p, b, source, path) => {
  const made = logicCode(p, b.id, source);
  return 'leftOut' in made ? made : { files: [{ path: `${path}.hpp`, text: made.header }, { path: `${path}.cpp`, text: made.code }] };
};

/** The files of a block, and with them its test harness (#437). */
const tested = (generator: Generator): Generator => (p, b, source, path) => {
  const made = generator(p, b, source, path);
  if ('leftOut' in made) return made;
  const harness = harnessOf(p, b.id, source);
  return 'leftOut' in harness ? harness : { files: [...made.files, ...harness.files], once: harness.once };
};

/** One generator for each kind of block. */
const GENERATORS: Record<SoftwareBlock['kind'], Generator> = { code: tested(header), parent: tested(parent), chart: tested(chart), logic: tested(logic) };

const byPath = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

export function blockFiles(p: Project, { source, bazel }: FileOptions): BlockFiles {
  const all = [...blocksOf(p)].filter((b) => blockById(p, b.id) === b).sort((a, b) => (a.id < b.id ? -1 : 1));
  const out: BlockFiles = { files: [], once: [], leftOut: [], roots: all.filter((b) => b.parent === undefined).map((b) => b.id) };
  if (!all.length) return out;
  const generate = (block: SoftwareBlock) => (GENERATORS[block.kind] ?? tested(header))(p, block, source, ['icd_blocks', ...blockPath(p, block.id)].join('/'));
  // The rules of all blocks, of charts and of logic diagrams are asked for every file. A block with an error is left out.
  const left = leftOutOf(p, (b) => errorOf(p, b));
  const made = new Map<string, Made>();
  /*
   * A generator can refuse a block that has no error: two values of one signal, or two names that meet in Parts. Then no file
   * of that program is written, as the rest of it was never tried. By the ID of the root: the blocks that were refused.
   */
  const refused = new Map<string, string[]>();
  for (const block of all) {
    const reason = left.get(block.id);
    const result = reason === undefined ? generate(block) : { leftOut: reason };
    if (!('leftOut' in result)) made.set(block.id, result);
    else {
      out.leftOut.push({ block: block.id, reason: result.leftOut });
      const root = reason === undefined ? rootOf(p, block.id)?.id : undefined;
      if (root !== undefined) refused.set(root, [...(refused.get(root) ?? []), blockPath(p, block.id).join('/')]);
    }
  }
  const roots = new Set<string>();
  for (const block of all) {
    const result = made.get(block.id);
    if (!result) continue;
    const root = rootOf(p, block.id)!.id;
    const why = refused.get(root);
    if (why) out.leftOut.push({ block: block.id, reason: `Block ${blockPath(p, block.id).join('/')} is not written: no file of its program is, as ${why.join(' and ')} cannot be generated.` });
    else {
      roots.add(root);
      out.files.push(...result.files);
      out.once.push(...(result.once ?? []));
    }
  }
  out.leftOut.sort((a, b) => (a.block < b.block ? -1 : 1));
  if (out.files.length) {
    out.files.push({ path: 'icd_blocks/types.hpp', text: typesHeader(p, [...roots].sort(), source).text }, harnessSupport(source));
    if (bazel !== false && p.blockSettings?.bazel !== false) out.files.push({ path: 'BUILD.bazel', text: buildFile(p, out.files, source) });
  }
  out.files.sort(byPath);
  out.once.sort(byPath);
  return out;
}

/* ---------- generated.json, and what is in the folder ---------- */

export const MANIFEST = 'generated.json';
export const MANIFEST_VERSION = 1;

export interface Manifest {
  formatVersion: number;
  workbench: string;
  /** The root blocks of the project: a folder holds the files of one. */
  roots: string[];
  source: string;
  files: { path: string; sha256: string }[];
  once: string[];
  leftOut: LeftOut[];
}

/** A path that stays below the folder: parts separated by "/", none of them empty, "." or "..". */
const isBelow = (path: unknown): path is string =>
  typeof path === 'string' && !/[\\:\u0000]/.test(path) && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..') && path !== MANIFEST;

/** What generated.json holds, or why it cannot be used. A path that leads out of the folder makes all of it unusable. */
export function readManifest(text: string): Manifest | { why: string } {
  let read: unknown;
  try { read = JSON.parse(text); } catch { return { why: 'It is no JSON.' }; }
  const m = read as Partial<Manifest> | null;
  if (!m || typeof m !== 'object' || typeof m.formatVersion !== 'number') return { why: 'It is not a list of generated files.' };
  if (m.formatVersion > MANIFEST_VERSION) return { why: 'A newer version of ICD Workbench wrote it. Use that version.' };
  if (!Array.isArray(m.files) || !m.files.every((f) => f && isBelow(f.path) && typeof f.sha256 === 'string')) return { why: 'Its list of files is damaged.' };
  return { ...m, roots: Array.isArray(m.roots) ? m.roots : [], once: Array.isArray(m.once) ? m.once.filter(isBelow) : [], leftOut: Array.isArray(m.leftOut) ? m.leftOut : [] } as Manifest;
}

const manifestText = (m: Manifest): string => `${JSON.stringify(m, null, 2)}\n`;

export interface About { workbench: string; source: string }

/** Whether the files in the folder are those of another project: it has root blocks, and none of them is here. */
export const isOfAnother = (made: BlockFiles, last: Manifest | undefined): boolean =>
  !!last?.roots?.length && made.roots.length > 0 && !last.roots.some((id) => made.roots.includes(id));

/** The paths of which compareFiles has to know what is on the disk. */
export const pathsOf = (made: BlockFiles, last: Manifest | undefined): string[] =>
  [...new Set([MANIFEST, ...made.files.map((f) => f.path), ...made.once.map((f) => f.path), ...(last?.files.map((f) => f.path) ?? [])])].sort();

export type FileState = 'different' | 'missing' | 'no longer generated';
export interface Difference { path: string; state: FileState; /** It is not as it was written: somebody changed it. */ byHand: boolean }

export interface Comparison {
  /** What `--check` names: all that a run would change, and what it would leave though it is no longer generated. */
  differences: Difference[];
  /** What a run writes: new and changed files, and those written once that are not there. */
  write: GeneratedFile[];
  /** Files that are no longer generated and are as they were written. A run takes them away. */
  remove: string[];
  /** Files that are there, would be written, and were not made by the workbench. A run writes nothing while there is one. */
  foreign: string[];
  /** generated.json after the run. */
  manifest: GeneratedFile;
}

/** A checkout on Windows can give each line two characters at its end. That changes nothing. */
const plain = (text: string): string => text.replaceAll('\r\n', '\n');

/**
 * How the generated files stand against the folder. `disk` has the text of each file of pathsOf that is there. `last` is
 * what generated.json of the last run says: only what it lists is the workbench's to change or to take away.
 */
export function compareFiles(made: BlockFiles, disk: ReadonlyMap<string, string>, last: Manifest | undefined, about: About): Comparison {
  const listed = new Map(last?.files.map((f) => [f.path, f.sha256]));
  // On macOS and Windows a path that differs only in case is the same file.
  const known = new Set(last?.files.map((f) => f.path.toLowerCase()));
  const wanted = new Set(made.files.map((f) => f.path));
  const differences: Difference[] = [];
  const write: GeneratedFile[] = [];
  const remove: string[] = [];
  const foreign: string[] = [];
  const kept: { path: string; sha256: string }[] = [];
  const changed = (path: string, text: string) => listed.has(path) && sha256(plain(text)) !== listed.get(path);

  for (const file of made.files) {
    const held = disk.get(file.path);
    if (held !== undefined && plain(held) === file.text) continue;
    if (held !== undefined && !known.has(file.path.toLowerCase())) foreign.push(file.path);
    differences.push({ path: file.path, state: held === undefined ? 'missing' : 'different', byHand: held !== undefined && changed(file.path, held) });
    write.push(file);
  }
  for (const file of made.once) {
    if (disk.has(file.path)) continue;
    differences.push({ path: file.path, state: 'missing', byHand: false });
    write.push(file);
  }
  for (const [path, sum] of listed) {
    const held = disk.get(path);
    if (wanted.has(path) || held === undefined) continue;
    const byHand = changed(path, held);
    differences.push({ path, state: 'no longer generated', byHand });
    // One that was changed by hand stays, and stays in the list, so that it is named until somebody takes it away.
    if (byHand) kept.push({ path, sha256: sum });
    else remove.push(path);
  }

  const manifest: GeneratedFile = {
    path: MANIFEST,
    text: manifestText({
      formatVersion: MANIFEST_VERSION, ...about, roots: made.roots,
      files: [...made.files.map((f) => ({ path: f.path, sha256: sha256(f.text) })), ...kept].sort(byPath),
      once: made.once.map((f) => f.path), leftOut: made.leftOut,
    }),
  };
  const held = disk.get(MANIFEST);
  // A project without blocks gets no list where there is none.
  if ((made.files.length || last) && (held === undefined || plain(held) !== manifest.text)) differences.push({ path: MANIFEST, state: held === undefined ? 'missing' : 'different', byHand: false });
  differences.sort(byPath);
  return { differences, write, remove, foreign, manifest };
}
