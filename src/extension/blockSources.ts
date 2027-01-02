import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Agreed, BlocksCompared } from '../core/blocks/compared';
import { blockById, blocksOf } from '../core/blocks/find';
import { blockFiles, MANIFEST, toRunFor, type BlockFiles, type Comparison, type Manifest } from '../core/blocks/generate/files';
import { folderRefusal, headerPath, namesToFind, sourcePathOf, visibilityRefusal, whereNamed } from '../core/blocks/sources';
import { openedPaths } from '../core/bindings/fixPaths';
import type { Project, SoftwareBlock } from '../core/model/types';
import { once } from '../core/once';
import { plural } from '../core/routing';
import { sha256 } from '../core/sha256';
import { named } from '../core/stored/names';
import { compareFolder, FolderRefusal, GeneratedFolder, inGit, lastRun, settingPlace, within, workingSource, writeFolder } from '../storage/generatedFiles';
import type { Location } from '../storage/location';
import type { ToHost, ToWebview } from '../storage/messages';
import type { Watching } from './requirements';

/**
 * The files of the blocks, for the page (issue 436): compares the generated files with what `blocks generate` would write,
 * writes them on a click, and opens the hand-written source of a block. Knows nothing of the editor, so it can be tested on
 * its own.
 *
 * The settings come with the project, which can be one that somebody else wrote. So nothing is read or written outside the
 * Git repository of the project folder and the folders open in the editor (settingPlace), also not through a link, and nothing from the project becomes a
 * command or a pattern.
 */

export const NO_FOLDER = 'This project is not in a folder yet, so it has no files beside it. Save it to a folder first.';
export const IN_DATABASE = 'This project is kept in a database, so it has no files beside it. Generated files cannot be compared or written, and source cannot be opened. Copy the project to a folder for that.';
export const NOT_SET = 'No folder for generated files is set. Set it on the screen Requirements, Of software blocks, under Folders of the code.';
export const NOT_TRUSTED = 'Nothing was written: this workspace is not trusted.';
export const SAVE_FIRST = 'Save first. The files are written from the project as it is saved, as the command does.';

/** A folder is compared again a moment after a change in it, but not put off for ever by a build that changes files without a pause. */
const LONGEST = 10;
/** As the command makes them. Made once for each version of the project, as the editor asks again at every look. */
const madeOf = once((project: Project) => {
  const p = openedPaths(named(project));
  const source = workingSource(p);
  return { source, made: blockFiles(p, { source }) };
});

/** A larger source file is opened at its top, and not searched. */
const SEARCHED = 5 * 1024 * 1024;

export interface SourceSpot { line: number; column: number; length: number }
type Shown = { session: number; at?: Location; project: Project };
export type Saved = Shown & { readOnly?: string; unsaved: boolean };
type Said = { text: string; bad?: true; ask?: Agreed[]; place?: string };
/** The folders that the person has agreed to write into. */
export interface Consent { has(place: string): boolean; add(place: string): void }
type Post = (message: Extract<ToWebview, { type: 'blocksCompared' | 'blocksSaid' }>) => void;

const bad = (text: string): Said => ({ text, bad: true });
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code;
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The hand-written file of a block, checked to be inside the source folder, or why there is none. */
export async function sourceFile(projectFolder: string, p: Project, block: SoftwareBlock, open: readonly string[]): Promise<{ at: string; real: string; name: string; size: number; changed: number } | { why: string }> {
  if (!block.source?.path) return { why: `Block ${block.name} names no source file.` };
  const setting = p.blockSettings?.sourceRoot ?? '';
  const read = sourcePathOf(block.source.path);
  const refused = folderRefusal('sourceRoot', setting) ?? ('why' in read ? read.why : undefined);
  if (refused !== undefined || 'why' in read) return { why: refused! };
  const folder = setting || 'the project folder';
  try {
    const root = await settingPlace(projectFolder, setting, open);
    if ('why' in root) return root;
    if (!(await fs.stat(root.real).catch(() => undefined))?.isDirectory()) return { why: `The source folder ${folder} is not there.` };
    const at = path.join(root.at, ...read.path.split('/'));
    const real = await fs.realpath(at);
    if (!within(root.real, real) || inGit(real)) return { why: `${read.path} leads out of the source folder through a link. It is not opened.` };
    const found = await fs.stat(real);
    // A pipe or a device could make the reading wait for ever.
    if (!found.isFile()) return { why: `${read.path} in ${folder} is not a file.` };
    return { at, real, name: read.path, size: found.size, changed: found.mtimeMs };
  } catch (e) {
    return { why: codeOf(e) === 'ENOENT' || codeOf(e) === 'ENOTDIR' ? `The file ${read.path} is not in ${folder}.` : `The file ${read.path} cannot be read (${codeOf(e) ?? why(e)}).` };
  }
}

interface Look { made: BlockFiles; folder: GeneratedFolder; real: string; setting: string; last: Manifest | undefined; compared: Comparison & { disk: ReadonlyMap<string, string>; left: string[] } }

export class BlockSources {
  private timer?: ReturnType<typeof setTimeout>;
  /** When the first call came that was not answered yet. */
  private since?: number;
  /** A comparison that has not begun yet. Who asks meanwhile gets that one. */
  private due?: Promise<void>;
  private folder?: { at: string; watching: Watching };
  /** The page has gone. */
  private gone = false;
  /** One thing after the other, so that an older answer never comes after a newer one, and no comparison reads half a write. */
  private working: Promise<void> = Promise.resolve();

  constructor(
    private readonly saved: () => Saved | undefined,
    private readonly shown: () => Shown | undefined,
    private readonly post: Post,
    /** Opens a file in the editor, at the place that `find` gives of its text, or at its top. The text is the one of the editor: it can have changes that are not on the disk. */
    private readonly open: (file: string, find?: (text: string) => SourceSpot | undefined) => Promise<SourceSpot | undefined>,
    /** The version of the program, which generated.json keeps. */
    private readonly workbench: string,
    private readonly trusted: () => boolean,
    private readonly consent: Consent,
    /** The folders that are open in the editor. */
    private readonly openFolders: () => readonly string[] = () => [],
    /** Watches the folder of generated files: a checkout in the terminal of the editor gives it no new focus. */
    private readonly watch?: (folder: string, onChange: () => void) => Watching,
    private readonly waitMs = 200,
  ) {}

  /** In a workspace that is not trusted, opening a folder says nothing. */
  private opened(): readonly string[] { return this.trusted() ? this.openFolders() : []; }

  /** Compare a moment later, once for many calls. */
  look(): void {
    this.gone = false;
    this.since ??= Date.now();
    clearTimeout(this.timer);
    const left = this.since + LONGEST * this.waitMs - Date.now();
    this.timer = setTimeout(() => void this.now(), Math.max(0, Math.min(this.waitMs, left)));
  }

  /** Compares what is due, now. */
  now(): Promise<void> {
    clearTimeout(this.timer);
    this.since = undefined;
    this.due ??= this.then(() => { this.due = undefined; return this.compare(); });
    return this.due;
  }

  /** The page has gone. */
  dispose(): void {
    clearTimeout(this.timer);
    this.since = undefined;
    this.gone = true;
    this.follow(undefined);
  }

  private follow(at: string | undefined): void {
    if (at === this.folder?.at) return;
    this.folder?.watching.dispose();
    this.folder = at === undefined || !this.watch ? undefined : { at, watching: this.watch(at, () => this.look()) };
  }

  async receive(m: Extract<ToHost, { type: 'blocks' }>): Promise<void> {
    if (m.ask === 'compare') return this.now();
    await this.then(async () => {
      const said = await (m.ask === 'write' ? this.write(m.session, m.agreed, m.place) : this.openSource(m.session, m.block));
      this.post({ type: 'blocksSaid', session: m.session, ...said });
      if (m.ask === 'write') await this.compare();
    });
  }

  private then(next: () => Promise<void>): Promise<void> {
    this.working = this.working.then(next).catch((e) => console.error(e));
    return this.working;
  }

  /** What `blocks generate` would do with the saved project, or why that cannot be told. */
  private async lookAt({ at, project }: Saved): Promise<Look | { why: string }> {
    if (!at) return { why: NO_FOLDER };
    if (at.kind !== 'folder') return { why: IN_DATABASE };
    const setting = project.blockSettings?.generatedFolder;
    if (!setting) return { why: NOT_SET };
    const refused = folderRefusal('generatedFolder', setting);
    if (refused) return { why: refused };
    const unseen = project.blockSettings?.bazel === false ? undefined : visibilityRefusal(project.blockSettings?.bazelVisibility ?? []);
    if (unseen) return { why: unseen };
    try {
      const place = await settingPlace(at.path, setting, this.opened());
      if ('why' in place) return place;
      if (!this.gone) this.follow(place.real);
      const { made, source } = madeOf(project);
      const folder = new GeneratedFolder(place.at, [at.path], 'in the settings', place.real);
      const last = await lastRun(folder, made, setting);
      return { made, folder, real: place.real, setting, last, compared: await compareFolder(folder, made, last, { workbench: this.workbench, source }) };
    } catch (e) {
      return { why: e instanceof FolderRefusal ? e.message : `The folder ${setting} could not be compared. ${why(e)}` };
    }
  }

  private async compare(): Promise<void> {
    const saved = this.saved();
    // A project without blocks does not change.
    if (!saved?.project.blocks?.length) return this.follow(undefined);
    const nothing: BlocksCompared = { session: saved.session, differences: [], foreign: [], left: [], leftOut: [], notRun: [], older: [] };
    if (saved.at?.kind !== 'folder' || !saved.project.blockSettings?.generatedFolder) this.follow(undefined);
    // What was told before must not stand as if it were of now.
    const compared = await this.comparison(saved, nothing).catch((e): BlocksCompared => ({ ...nothing, why: `The generated files could not be compared. ${why(e)}` }));
    const now = this.saved();
    if (this.gone || now?.session !== saved.session) return;
    // Stored again meanwhile: this answer is of the version before.
    if (now.project !== saved.project) return this.look();
    this.post({ type: 'blocksCompared', compared });
  }

  private async comparison(saved: Saved, nothing: BlocksCompared): Promise<BlocksCompared> {
    const look = await this.lookAt(saved);
    const sourceRoot = saved.project.blockSettings?.sourceRoot;
    if (sourceRoot && saved.at?.kind === 'folder') {
      const refused = folderRefusal('sourceRoot', sourceRoot);
      const place = refused ? { why: refused } : await settingPlace(saved.at.path, sourceRoot, this.opened()).catch((e) => ({ why: why(e) }));
      if ('why' in place) nothing.sourceWhy = place.why;
    }
    if ('why' in look) return { ...nothing, why: look.why };
    const there = await fs.stat(look.real).then(() => true, () => false);
    return {
      ...nothing, folder: look.setting, place: look.real, differences: look.compared.differences, foreign: look.compared.foreign, left: look.compared.left, leftOut: look.made.leftOut, notRun: look.compared.notRun,
      older: await this.older(saved, look),
      ...(there ? {} : { why: `The folder ${look.setting} is not there yet, so every file is missing.` }),
    };
  }

  /** The code blocks whose source was changed before the header on disk was. */
  private async older({ at, project }: Saved, look: Look): Promise<string[]> {
    const older: string[] = [];
    for (const block of blocksOf(project)) {
      const header = block.kind === 'code' && block.source?.path ? headerPath(project, block.id) : undefined;
      if (at?.kind !== 'folder' || !header || !look.compared.disk.has(header)) continue;
      const source = await sourceFile(at.path, project, block, this.opened());
      const written = await fs.stat(path.join(look.real, ...header.split('/'))).catch(() => undefined);
      if (!('why' in source) && written && source.changed < written.mtimeMs) older.push(block.id);
    }
    return older;
  }

  private async write(session: number, agreed: readonly Agreed[], place: string | undefined): Promise<Said> {
    const saved = this.saved();
    if (saved?.session !== session) return bad('Another project was opened, so nothing was written.');
    if (!this.trusted()) return bad(NOT_TRUSTED);
    if (saved.readOnly) return bad(`Nothing was written. ${saved.readOnly}`);
    if (saved.unsaved) return bad(SAVE_FIRST);
    const look = await this.lookAt(saved);
    if ('why' in look) return bad(`Nothing was written. ${look.why}`);
    const { made, folder, setting, last, compared } = look;
    const { differences, write, remove, foreign, disk } = compared;
    const unused = differences.filter((d) => d.state === 'no longer used');
    const left = unused.length ? ` Not run any more, and left: ${unused.map((d) => d.path).join(', ')}.` : '';
    if (!toRunFor(differences).length) return { text: `Nothing to write. All files are as they would be written.${left}` };
    if (foreign.length) return bad(`Nothing was written. ${setting} has files that ICD Workbench did not make, where it would write: ${foreign.join(', ')}. Move them away.`);
    try {
      if (!last && made.files.length && await folder.holdsFiles()) return bad(`Nothing was written. ${setting} holds files and no ${MANIFEST}. Name an empty folder.`);
      // The setting can come from another person: where it leads is shown before it is written to the first time.
      if (!this.consent.has(look.real)) {
        if (place !== look.real) return { text: `Nothing was written yet. ICD Workbench has not written into this folder before: ${look.real}`, place: look.real };
        this.consent.add(look.real);
      }
      // On macOS and Windows a path that differs only in case is the same file.
      const byHand = new Set(differences.filter((d) => d.byHand).map((d) => d.path.toLowerCase()));
      const ask = write.filter((f) => disk.has(f.path) && byHand.has(f.path.toLowerCase())).map((f) => ({ path: f.path, sha256: sha256(disk.get(f.path)!) }));
      if (ask.some((a) => !agreed.some((x) => x.path === a.path && x.sha256 === a.sha256))) {
        return { text: `Nothing was written yet. ${ask.length === 1 ? 'A file was' : `${ask.length} files were`} changed by hand, and writing would take those changes away.`, ask };
      }
      // Comparing takes a while, and somebody else can have saved meanwhile, also another folder.
      const now = this.saved();
      if (now?.session !== session || now.project !== saved.project || now.unsaved || now.readOnly || !this.trusted()) return bad('Nothing was written. The project was changed while its files were compared. Look at it, and write again.');
      await writeFolder(folder, made, last, compared);
    } catch (e) {
      return bad(why(e));
    }
    const kept = differences.filter((d) => d.state === 'no longer generated' && !remove.includes(d.path)).map((d) => d.path);
    return {
      text: `${plural(toRunFor(differences).length - kept.length, 'file')} written or removed in ${setting}.`
        + (kept.length ? ` Left as changed by hand, though no longer generated: ${kept.join(', ')}.` : '') + left,
    };
  }

  private async openSource(session: number, blockId: string): Promise<Said> {
    // Of the project as it is on screen: a path that was just typed counts.
    const shown = this.shown();
    if (shown?.session !== session) return bad('Another project was opened, so nothing was opened.');
    if (!shown.at) return bad(NO_FOLDER);
    if (shown.at.kind !== 'folder') return bad(IN_DATABASE);
    const block = blockById(shown.project, blockId);
    if (block?.kind !== 'code') return bad('Only a code block has hand-written source.');
    const file = await sourceFile(shown.at.path, shown.project, block, this.opened());
    if ('why' in file) return bad(file.why);
    const names = namesToFind(shown.project, block);
    try {
      const found = await this.open(file.at, file.size > SEARCHED ? undefined : (text) => whereNamed(text, names));
      return found ? { text: `Opened ${file.name}.` }
        : { text: file.size > SEARCHED ? `Opened ${file.name} at its top. It is too large to search.` : `Opened ${file.name} at its top: ${names[0]} was not found in it.` };
    } catch (e) {
      return bad(`${file.name} could not be opened. ${why(e)}`);
    }
  }
}
