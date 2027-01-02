import type { Project, SoftwareBlock } from '../../model/types';
import { sha256 } from '../../sha256';
import { blockById, blockPath, blocksOf, rootOf } from '../find';
import { buildFile, withoutLabel } from './bazel';
import { chartCpp } from './chart';
import { errorOf } from './errors';
import { blockIn, CASES_FOLDER, functionIn, harnessOf, harnessSupport, notWritten, type HandFile } from './harness';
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
export interface BlockFiles { files: GeneratedFile[]; once: GeneratedFile[]; /** What only the team writes, and a test waits for. Never written here. */ hand: HandFile[]; leftOut: LeftOut[]; /** False when the test programs are left out. */ tests: boolean; /** Blocks whose test cannot be linked with Bazel, as hand code has no label. With BUILD.bazel only. */ noLabel: NotRun[]; /** The root blocks: by them a folder knows whose files it holds. */ roots: string[]; /** The place of each block by its ID, such as `exec/nav_filter`. Also of those that are left out. */ paths: ReadonlyMap<string, string> }
/** The test of a block that runs nothing yet, and why. */
export interface NotRun { block: string; reason: string }
/** `source` is the text of icd.source. `bazel: false` leaves BUILD.bazel out, `tests: false` the test programs. */
export interface FileOptions { source: string; bazel?: boolean; tests?: boolean }

interface Made { files: GeneratedFile[]; once?: GeneratedFile[]; hand?: HandFile }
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

type Tested = (...x: [...Parameters<Generator>, boolean]) => ReturnType<Generator>;
/** The files of a block, and with them its test harness (#437), unless the tests are left out. */
const tested = (generator: Generator): Tested => (p, b, source, path, tests) => {
  const made = generator(p, b, source, path);
  if ('leftOut' in made || !tests) return made;
  const harness = harnessOf(p, b.id, source);
  return 'leftOut' in harness ? harness : { files: [...made.files, ...harness.files], once: harness.once, hand: harness.hand };
};

/** One generator for each kind of block. */
const GENERATORS: Record<SoftwareBlock['kind'], Tested> = { code: tested(header), parent: tested(parent), chart: tested(chart), logic: tested(logic) };

const byPath = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

export function blockFiles(p: Project, { source, ...choice }: FileOptions): BlockFiles {
  const all = [...blocksOf(p)].filter((b) => blockById(p, b.id) === b).sort((a, b) => (a.id < b.id ? -1 : 1));
  const [bazel, tests] = [choice.bazel !== false && p.blockSettings?.bazel !== false, choice.tests !== false && p.blockSettings?.tests !== false];
  const out: BlockFiles = { files: [], once: [], hand: [], leftOut: [], tests, noLabel: [], roots: all.filter((b) => b.parent === undefined).map((b) => b.id), paths: new Map(all.map((b) => [b.id, blockPath(p, b.id).join('/')])) };
  if (!all.length) return out;
  const generate = (block: SoftwareBlock) => (GENERATORS[block.kind] ?? tested(header))(p, block, source, ['icd_blocks', ...blockPath(p, block.id)].join('/'), tests);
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
      if (result.hand) out.hand.push(result.hand);
      const missing = bazel && tests ? withoutLabel(p, block).map((b) => blockPath(p, b.id).join('/')) : [];
      if (missing.length) out.noLabel.push({ block: block.id, reason: `${out.paths.get(block.id)}: the hand code of ${missing.join(', ')} has no Bazel label.` });
    }
  }
  out.leftOut.sort((a, b) => (a.block < b.block ? -1 : 1));
  if (out.files.length) {
    out.files.push({ path: 'icd_blocks/types.hpp', text: typesHeader(p, [...roots].sort(), source).text }, ...(tests ? [harnessSupport(source)] : []));
    if (bazel) out.files.push({ path: 'BUILD.bazel', text: buildFile(p, out.files, source, out.leftOut.map((x) => x.reason), out.hand) });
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

/**
 * The files that the workbench makes. A list with another one was changed by somebody, and what it names may be theirs: a run
 * would take it away.
 */
const isMade = (path: unknown): boolean => isBelow(path) && /^(BUILD\.bazel|icd_blocks(_test)?\/.+\.[ch]pp)$/.test(path);

/** What generated.json holds, or why it cannot be used. A path that is none of ours makes all of it unusable. */
export function readManifest(text: string): Manifest | { why: string } {
  let read: unknown;
  try { read = JSON.parse(text); } catch { return { why: /^<<<<<<< /m.test(text) ? 'It holds both sides of a Git merge. Take the file of one side, and run the command again.' : 'It is no JSON.' }; }
  const m = read as Partial<Manifest> | null;
  if (!m || typeof m !== 'object' || typeof m.formatVersion !== 'number') return { why: 'It is not a list of generated files.' };
  if (m.formatVersion > MANIFEST_VERSION) return { why: 'A newer version of ICD Workbench wrote it. Use that version.' };
  if (!Array.isArray(m.files) || !m.files.every((f) => f && isMade(f.path) && typeof f.sha256 === 'string')) return { why: 'Its list of files is damaged.' };
  // By them a run knows that the files are those of this project. Without them it would take away those of another.
  if (!Array.isArray(m.roots) || !m.roots.length || !m.roots.every((id) => typeof id === 'string')) return { why: 'Its list of root blocks is damaged.' };
  return { ...m, once: Array.isArray(m.once) ? m.once.filter((x) => isBelow(x) && x.startsWith(CASES_FOLDER)) : [], leftOut: Array.isArray(m.leftOut) ? m.leftOut : [] } as Manifest;
}

const manifestText = (m: Manifest): string => `${JSON.stringify(m, null, 2)}\n`;

export interface About { workbench: string; source: string }

/** Whether the files in the folder are those of another project: none of its root blocks is here. Also for a project without blocks. */
export const isOfAnother = (made: BlockFiles, last: Manifest | undefined): boolean =>
  !!last && !last.roots.some((id) => made.roots.includes(id));

/** The paths of which compareFiles has to know what is on the disk. */
export const pathsOf = (made: BlockFiles, last: Manifest | undefined): string[] =>
  [...new Set([MANIFEST, ...made.files.map((f) => f.path), ...made.once.map((f) => f.path), ...made.hand.map((f) => f.path), ...(last?.files.map((f) => f.path) ?? []), ...(last?.once ?? [])])].sort();

/** `no longer used`: a file of the team that no test includes any more, so its cases are not run. */
export type FileState = 'different' | 'missing' | 'no longer generated' | 'no longer used';
export interface Difference { path: string; state: FileState; /** It is not as it was written: somebody changed it. */ byHand: boolean; /** With `no longer used`: for which block it was, and what to do. */ why?: string; /** With `no longer used`: the ID of that block, where the block is still there. */ block?: string }

/** What a run would change. The files of the team that no test uses are only named. */
export const toRunFor = (differences: readonly Difference[]): Difference[] => differences.filter((d) => d.state !== 'no longer used');

export interface Comparison {
  /** What `--check` names: all that a run would change, and what it would leave though it is no longer generated. */
  differences: Difference[];
  /** What a run writes: new and changed files, and those written once that are not there. */
  write: GeneratedFile[];
  /** Files that are no longer generated and are as they were written. A run takes them away. */
  remove: string[];
  /** Files that are there, would be written, and were not made by the workbench. A run writes nothing while there is one. */
  foreign: string[];
  /** The tests that run nothing yet, by the files as they are after the run. */
  notRun: NotRun[];
  /** generated.json after the run. */
  manifest: GeneratedFile;
}

/**
 * The files of the team that no test includes: their block was renamed or moved, or does not own the requirement any more. Only
 * the team can say what becomes of them, so they are named each time and never touched. A file that is neither in the last list
 * nor says for which block it is, is a helper of the team. One of a block that is left out waits until the block is mended.
 */
function unusedFiles(made: BlockFiles, disk: ReadonlyMap<string, string>, last: Manifest | undefined, onDisk: (path: string) => string): Difference[] {
  // Without test programs every file of the team waits for them.
  if (!made.tests) return [];
  const used = new Set([...made.once, ...made.hand].map((f) => onDisk(f.path)));
  const leftOut = new Set(made.leftOut.map((x) => x.block));
  const waiting = [...leftOut].map((id) => `${CASES_FOLDER}${made.paths.get(id)}/`);
  const out = new Map<string, Difference>();
  for (const [name, text] of disk) {
    const path = onDisk(name);
    if (!path.startsWith(CASES_FOLDER) || used.has(path)) continue;
    const id = blockIn(text);
    if (id === undefined ? !last?.once.includes(name) || waiting.includes(path.slice(0, path.lastIndexOf('/') + 1)) : leftOut.has(id)) continue;
    const at = id === undefined ? undefined : made.paths.get(id);
    const cases = functionIn(text);
    const next = path.endsWith('/make.hpp')
      ? made.hand.find((f) => f.block === id)
      // A requirement can also have gone to another block.
      : [...made.once].sort((a, b) => Number(blockIn(b.text) === id) - Number(blockIn(a.text) === id)).find((f) => cases !== undefined && functionIn(f.text) === cases);
    out.set(path, {
      path, state: 'no longer used', byHand: false, ...(id !== undefined && at !== undefined && { block: id }),
      why: [
        id === undefined ? 'It does not say for which block it was.' : at === undefined ? `It was for block ${id}, which is gone.` : `It was for block ${id}, which is now ${at}.`,
        'No test includes it, so nothing in it is run.',
        next ? `Move what you need to ${next.path}, and remove this file.` : 'No other file takes its place. Remove it when you do not need it.',
      ].join(' '),
    });
  }
  return [...out.values()];
}

/** A file of cases without its comments: one in which nobody has written a step is as it was made, also when a title has changed since. */
const codeOf = (text: string): string => plain(text).split('\n').filter((l) => !l.startsWith('//')).join('\n');

/** The blocks whose make.hpp is not there yet, those without a label, and those whose files of cases hold no step. Each is told at every run: a test that is silently absent looks like one that passed. */
function notRunOf(made: BlockFiles, disk: ReadonlyMap<string, string>): NotRun[] {
  const waiting = made.hand.filter((f) => !disk.has(f.path)).map((f): NotRun => ({ block: f.block, reason: `${made.paths.get(f.block)}: ${notWritten(f)}` }));
  // A block can wait for both. It is one block, and is counted once.
  const by = new Map(waiting.map((x) => [x.block, x]));
  for (const x of made.noLabel) {
    const first = by.get(x.block);
    by.set(x.block, first ? { ...first, reason: `${first.reason} Also, ${x.reason.slice(x.reason.indexOf(': ') + 2)}` } : x);
  }
  const cases = new Map<string, boolean>();
  for (const f of made.once) {
    const block = blockIn(f.text);
    if (block !== undefined) cases.set(block, (cases.get(block) ?? true) && codeOf(disk.get(f.path) ?? f.text) === codeOf(f.text));
  }
  for (const [block, empty] of cases) if (empty && !by.has(block)) by.set(block, { block, reason: `${made.paths.get(block)}: no case has a step yet. Write steps into the files in ${CASES_FOLDER}${made.paths.get(block)}.` });
  return [...by.values()].sort((a, b) => (a.reason < b.reason ? -1 : 1));
}

/** A checkout on Windows can give each line two characters at its end. That changes nothing. */
const plain = (text: string): string => text.replaceAll('\r\n', '\n');

/**
 * How the generated files stand against the folder. `disk` has the text of each file of pathsOf that is there. `last` is
 * what generated.json of the last run says: only what it lists is the workbench's to change or to take away. `spelled` has
 * the name on the disk of each file that is there in other case: on macOS and Windows that is the same file.
 */
export function compareFiles(made: BlockFiles, disk: ReadonlyMap<string, string>, last: Manifest | undefined, about: About, spelled: ReadonlyMap<string, string> = new Map()): Comparison {
  const listed = new Map(last?.files.map((f) => [f.path, f.sha256]));
  const onDisk = (path: string) => spelled.get(path) ?? path;
  /** By the name on the disk: the checksum of each file that is ours. */
  const ours = new Map(last?.files.map((f) => [onDisk(f.path), f.sha256]));
  const wanted = new Set(made.files.map((f) => f.path));
  const differences: Difference[] = [];
  const write: GeneratedFile[] = [];
  const remove: string[] = [];
  const foreign: string[] = [];
  const kept: { path: string; sha256: string }[] = [];
  const changed = (path: string, text: string) => ours.has(onDisk(path)) && sha256(plain(text)) !== ours.get(onDisk(path));
  /** By the name on the disk: whether a file that is wanted there is written again. */
  const again = new Map<string, boolean>();

  for (const file of made.files) {
    const held = disk.get(file.path);
    const same = held !== undefined && plain(held) === file.text;
    if (held !== undefined) again.set(onDisk(file.path), !same);
    if (same) continue;
    if (held !== undefined && !ours.has(onDisk(file.path))) foreign.push(file.path);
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
    // Under its old name it is the file of a block that was renamed only in case, and that is as it has to be.
    if (wanted.has(path) || held === undefined || again.get(onDisk(path)) === false) continue;
    const byHand = changed(path, held);
    differences.push({ path, state: 'no longer generated', byHand });
    // One that was changed by hand stays, and stays in the list, so that it is named until somebody takes it away.
    // Where a wanted file takes its place, it goes, so that the new one gets its own case.
    if (byHand && !again.has(onDisk(path))) kept.push({ path, sha256: sum });
    else remove.push(path);
  }

  differences.push(...unusedFiles(made, disk, last, onDisk));

  const used = new Set([...made.once, ...made.hand].map((f) => onDisk(f.path)));
  const manifest: GeneratedFile = {
    path: MANIFEST,
    text: manifestText({
      formatVersion: MANIFEST_VERSION, ...about, roots: made.roots,
      files: [...made.files.map((f) => ({ path: f.path, sha256: sha256(f.text) })), ...kept].sort(byPath),
      // A make.hpp is in it from the start, so that the list is the same before and after the team writes it.
      // A file of the team stays in the list while it is there, so that it is named until somebody takes it away.
      once: [...made.once.map((f) => f.path), ...made.hand.map((f) => f.path), ...(last?.once ?? []).filter((x) => disk.has(x) && !used.has(onDisk(x)))].sort(), leftOut: made.leftOut,
    }),
  };
  const held = disk.get(MANIFEST);
  // A project without blocks gets no list where there is none.
  if ((made.files.length || last) && (held === undefined || plain(held) !== manifest.text)) differences.push({ path: MANIFEST, state: held === undefined ? 'missing' : 'different', byHand: false });
  differences.sort(byPath);
  return { differences, write, remove, foreign, notRun: notRunOf(made, disk), manifest };
}
