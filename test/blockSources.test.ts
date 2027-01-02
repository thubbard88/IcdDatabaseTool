// @vitest-environment node
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import type { BlocksCompared } from '../src/core/blocks/compared';
import type { Project } from '../src/core/model/types';
import { BlockSources, IN_DATABASE, NO_FOLDER, NOT_SET, NOT_TRUSTED, SAVE_FIRST, type Saved, type SourceSpot } from '../src/extension/blockSources';
import { compareFolder, GeneratedFolder, lastRun, writeFolder } from '../src/storage/generatedFiles';
import { blockFiles } from '../src/core/blocks/generate/files';
import { copyProject } from '../src/storage/copyProject';
import { JsonRepository } from '../src/storage/jsonRepository';
import type { ToWebview } from '../src/storage/messages';
import { block, blockId, in_, of, out, portId, program } from './blocks/generate/programs';
import { folderOf, held, link, put, scratch } from './cliFolder';

/* Issue #436: what the host of the editor does with the files of the blocks, on a temporary folder. */

function model(unit?: string, settings: Project['blockSettings'] = { sourceRoot: '../src', generatedFolder: '../gen' }): Project {
  const type = () => of('int32', unit ? { unit } : {});
  return {
    ...program([
      block(1, 'exec', 'parent', [in_('value', type()), out('result', type(), { from: portId(2, 2) })], { rateHz: 100 }),
      block(2, 'scale', 'code', [in_('value', type(), { from: portId(1, 1) }), out('scaled', type())], { parent: blockId(1), source: { form: 'function', path: '//nav:scale.cpp' } }),
      block(3, 'filter', 'code', [], { parent: blockId(1), source: { form: 'class', symbol: 'nav::Filter', path: 'nav/filter.cpp' } }),
    ]),
    blockSettings: settings,
  };
}
const CODE = '// The hand code\nvoid icd_blocks::exec::scale::Block::step(const In&, const Out&, Ports_1) {}\n';

/** A Git repository with the design, the hand code beside it, and the workbench on it. */
function workbench(p = model(), more: Partial<Saved> = {}) {
  const repo = scratch();
  mkdirSync(join(repo, '.git'));
  const folder = join(repo, 'icd');
  cpSync(folderOf(p), folder, { recursive: true });
  put(join(repo, 'src'), { 'nav/scale.cpp': CODE, 'nav/filter.cpp': '#pragma once\nclass Filter final : public Block {};\n' });
  const said: Extract<ToWebview, { type: 'blocksCompared' | 'blocksSaid' }>[] = [];
  const opened: [string, SourceSpot | undefined][] = [];
  const agreed = new Set<string>();
  const w = {
    repo, folder, said, opened,
    saved: { session: 1, at: { kind: 'folder', path: folder }, project: p, unsaved: false, ...more } as Saved,
    trusted: true,
    /** The folders open in the editor. */
    open: [] as string[],
    host: undefined as unknown as BlockSources,
    gen: join(repo, 'gen'),
    /** What the editor holds of a file, where that is not saved. */
    typed: new Map<string, string>(),
    /** The folders that are watched. */
    watched: [] as string[],
    async compare(): Promise<BlocksCompared> {
      await w.host.receive({ type: 'blocks', session: 1, ask: 'compare' });
      return (said.filter((m) => m.type === 'blocksCompared').at(-1) as { compared: BlocksCompared }).compared;
    },
    async ask(m: { ask: 'open'; block: string } | { ask: 'write'; agreed?: { path: string; sha256: string }[]; place?: string }) {
      await w.host.receive({ type: 'blocks', session: 1, ...(m.ask === 'write' ? { agreed: [], ...m } : m) });
      return said.filter((x) => x.type === 'blocksSaid').at(-1) as Extract<ToWebview, { type: 'blocksSaid' }>;
    },
    /** Writes, agreeing to the folder when asked. */
    async write() {
      const first = await w.ask({ ask: 'write' });
      return first.place ? w.ask({ ask: 'write', place: first.place }) : first;
    },
    async command() {
      const r = await run(['blocks', 'generate', folder, '--out', w.gen, '--check', '--json']);
      return JSON.parse(r.stdout).differences;
    },
  };
  w.host = new BlockSources(() => w.saved, () => w.saved, (m) => said.push(m), async (file, find) => { const at = find?.(w.typed.get(file) ?? readFileSync(file, 'utf8')); opened.push([file, at]); return at; }, version, () => w.trusted, { has: (x) => agreed.has(x), add: (x) => void agreed.add(x) }, () => w.open, (at) => { w.watched.push(at); return { dispose: () => void w.watched.splice(w.watched.indexOf(at), 1) }; });
  return w;
}
const version = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;

describe('the folder generated inside the project folder', () => {
  it('is left alone by opening, saving, Copy Project and the revision, also with a file that a stopped run left', async () => {
    const w = workbench(model(undefined, { generatedFolder: 'generated' }));
    const repository = new JsonRepository(w.folder);
    const before = (await repository.load())!;
    expect((await w.write()).bad).toBeUndefined();
    const left = '.0a1b2c3d-1111-2222-3333-0123456789ab-2.icd-part';
    put(join(w.folder, 'generated'), { [left]: 'old' });
    const made = held(join(w.folder, 'generated'));
    expect((await w.compare()).left).toEqual([left]);
    const again = (await new JsonRepository(w.folder).load())!;
    expect(again.revision).toBe(before.revision);
    expect(again.warning).toBeUndefined();
    const opened = (await repository.load())!;
    await repository.save({ ...opened.project, blockSettings: { generatedFolder: 'generated', sourceRoot: 'src' } }, opened.revision, opened.unknown ?? {});
    expect(held(join(w.folder, 'generated'))).toEqual(made);
    const to = join(w.repo, 'copy');
    await copyProject(repository, new JsonRepository(to));
    expect(existsSync(join(to, 'generated'))).toBe(false);
  });
});

describe('comparing', () => {
  it('names what the command names, also with Windows line ends, a file changed by hand, a missing one and one too many', async () => {
    const w = workbench();
    const first = await w.compare();
    expect(first.why).toContain('is not there yet');
    expect(first.differences).toEqual(await w.command());
    expect((await w.write()).bad).toBeUndefined();
    expect((await w.compare()).differences).toEqual([]);
    const header = join(w.gen, 'icd_blocks/exec/scale.hpp');
    writeFileSync(header, readFileSync(header, 'utf8').replaceAll('\n', '\r\n'));
    expect((await w.compare()).differences).toEqual([]);
    expect(await w.command()).toEqual([]);
    writeFileSync(header, `${readFileSync(header, 'utf8')}// mine\n`);
    unlinkSync(join(w.gen, 'icd_blocks/exec.cpp'));
    const now = await w.compare();
    expect(now.differences).toEqual(await w.command());
    expect(now.differences).toEqual([{ path: 'icd_blocks/exec.cpp', state: 'missing', byHand: false }, { path: 'icd_blocks/exec/scale.hpp', state: 'different', byHand: true }]);
    // Too many: a block that is gone. With it goes what the test of its parent needed from hand code.
    w.saved = { ...w.saved, project: { ...model(), blocks: model().blocks!.filter((b) => b.name !== 'filter') } };
    expect((await w.compare()).differences.filter((d) => d.state === 'no longer generated')).toEqual(['icd_blocks/exec/filter.hpp', 'icd_blocks_test/exec/filter_make_example.hpp', 'icd_blocks_test/exec/filter_test.cpp', 'icd_blocks_test/exec/filter_test.hpp', 'icd_blocks_test/exec_make_example.hpp'].map((path) => ({ path, state: 'no longer generated', byHand: false })));
  });

  it('says why nothing was compared', async () => {
    const why = async (more: Partial<Saved>, p = model()) => (await workbench(p, more).compare()).why;
    expect(await why({ at: undefined })).toBe(NO_FOLDER);
    expect(await why({ at: { kind: 'postgres', host: 'h', port: 5432, database: 'd', user: 'u', project: 'p' } })).toBe(IN_DATABASE);
    expect(await why({}, model(undefined, {}))).toBe(NOT_SET);
    expect(await why({}, model(undefined, { generatedFolder: '../../x' }))).toContain('outside the Git repository');
    expect(await why({}, model(undefined, { generatedFolder: 'blocks' }))).toContain('only generated');
    expect(await why({}, model(undefined, { generatedFolder: '.' }))).toContain('project folder itself');
    expect((await workbench(model(undefined, { sourceRoot: '../../x' })).compare()).sourceWhy).toContain('outside the Git repository');
  });

  it('says nothing of a project without blocks', async () => {
    const w = workbench(program([]));
    await w.host.now();
    expect(w.said).toEqual([]);
  });

  it('also takes a folder that is open in the editor, in a trusted workspace only: the design can have a repository of its own', async () => {
    const code = scratch();
    put(join(code, 'src'), { 'nav/scale.cpp': CODE });
    const w = workbench();
    const from = relative(w.folder, code).replaceAll('\\', '/');
    const p = model(undefined, { sourceRoot: `${from}/src`, generatedFolder: `${from}/gen` });
    w.saved = { ...w.saved, project: p };
    const refused = await w.compare();
    expect(refused.why).toContain('Open the folder of the code in this window');
    expect(refused.sourceWhy).toContain('Open the folder of the code in this window');
    expect((await w.ask({ ask: 'open', block: blockId(2) })).bad).toBe(true);
    w.open = [code];
    expect((await w.write()).bad).toBeUndefined();
    expect((await w.ask({ ask: 'open', block: blockId(2) })).text).toBe('Opened nav/scale.cpp.');
    expect(existsSync(join(code, 'gen/icd_blocks/exec.hpp'))).toBe(true);
    w.trusted = false;
    expect((await w.compare()).why).toContain('Open the folder of the code');
    expect((await w.ask({ ask: 'open', block: blockId(2) })).bad).toBe(true);
    // An open folder does not open the data folder to generated files.
    w.trusted = true;
    w.open = [w.repo];
    w.saved = { ...w.saved, project: model(undefined, { generatedFolder: 'blocks' }) };
    expect((await w.compare()).why).toContain('only generated');
  });

  it('follows no link out of the repository', async () => {
    const w = workbench();
    const outside = scratch();
    link(outside, w.gen);
    expect((await w.compare()).why).toContain('outside the Git repository');
    expect((await w.write()).bad).toBe(true);
    expect(held(outside)).toEqual({});
  });

  it('gives the hint from file times for a source that was changed before its header', async () => {
    const w = workbench();
    await w.write();
    utimesSync(join(w.repo, 'src/nav/scale.cpp'), 1000, 1000);
    utimesSync(join(w.repo, 'src/nav/filter.cpp'), 4e9, 4e9);
    expect((await w.compare()).older).toEqual([blockId(2)]);
  });
});

describe('writing', () => {
  it('shows the whole path of a folder before it writes there the first time', async () => {
    const w = workbench();
    const first = await w.ask({ ask: 'write' });
    expect(first.place).toMatch(/[\\/]gen$/);
    expect(first.text).toContain(first.place!);
    expect(existsSync(w.gen)).toBe(false);
    expect((await w.ask({ ask: 'write', place: '/somewhere/else' })).place).toBe(first.place);
    await w.ask({ ask: 'write', place: first.place });
    expect(existsSync(join(w.gen, 'icd_blocks/exec.hpp'))).toBe(true);
    rmSync(join(w.gen, 'icd_blocks/exec.hpp'));
    expect((await w.ask({ ask: 'write' })).place).toBeUndefined();
    expect(existsSync(join(w.gen, 'icd_blocks/exec.hpp'))).toBe(true);
  });

  it('asks before it writes over a file that was changed by hand, and again when that file changed since', async () => {
    const w = workbench();
    await w.write();
    const header = join(w.gen, 'icd_blocks/exec/scale.hpp');
    writeFileSync(header, '// mine\n');
    const asked = await w.ask({ ask: 'write' });
    expect(asked.ask?.map((a) => a.path)).toEqual(['icd_blocks/exec/scale.hpp']);
    expect(readFileSync(header, 'utf8')).toBe('// mine\n');
    writeFileSync(header, '// mine, and more\n');
    expect((await w.ask({ ask: 'write', agreed: asked.ask })).ask).toBeDefined();
    expect(readFileSync(header, 'utf8')).toBe('// mine, and more\n');
    await w.ask({ ask: 'write', agreed: (await w.ask({ ask: 'write' })).ask });
    expect(readFileSync(header, 'utf8')).toContain('class Block');
    expect(await w.command()).toEqual([]);
  });

  it('writes nothing for a read-only project, with unsaved changes, without trust, or over a file it did not make', async () => {
    for (const [more, why] of [[{ readOnly: 'A newer version made it.' }, 'A newer version made it.'], [{ unsaved: true }, SAVE_FIRST]] as const) {
      const w = workbench(model(), more);
      expect((await w.write()).text).toContain(why);
      expect(existsSync(w.gen)).toBe(false);
    }
    const w = workbench();
    w.trusted = false;
    expect((await w.write()).text).toBe(NOT_TRUSTED);
    expect(existsSync(w.gen)).toBe(false);
    w.trusted = true;
    put(w.gen, { 'icd_blocks/exec.hpp': 'mine' });
    expect((await w.write()).text).toContain('did not make');
    rmSync(w.gen, { recursive: true });
    put(w.gen, { 'notes.txt': 'mine' });
    expect((await w.write()).text).toContain('Name an empty folder');
    expect(held(w.gen)['notes.txt:']).toBeDefined();
    expect(existsSync(join(w.gen, 'icd_blocks'))).toBe(false);
  });
});

describe('open source', () => {
  it('opens the file of a function and of a class at the name, and at its top when the name is not there', async () => {
    const w = workbench();
    expect((await w.ask({ ask: 'open', block: blockId(2) })).text).toBe('Opened nav/scale.cpp.');
    await w.ask({ ask: 'open', block: blockId(3) });
    expect(w.opened.map(([file, at]) => [file.replaceAll('\\', '/').split('/src/')[1], at?.line])).toEqual([['nav/scale.cpp', 1], ['nav/filter.cpp', 1]]);
    writeFileSync(join(w.repo, 'src/nav/scale.cpp'), '// empty\n');
    expect((await w.ask({ ask: 'open', block: blockId(2) })).text).toContain('at its top: icd_blocks::exec::scale::Block::step was not found');
    expect(w.opened.at(-1)![1]).toBeUndefined();
  });

  it('says what is missing, and opens nothing outside the source folder', async () => {
    const say = async (w: ReturnType<typeof workbench>) => (await w.ask({ ask: 'open', block: blockId(3) })).text;
    const missing = workbench();
    unlinkSync(join(missing.repo, 'src/nav/filter.cpp'));
    expect(await say(missing)).toBe('The file nav/filter.cpp is not in ../src.');
    expect(await say(workbench(model(undefined, { sourceRoot: 'nowhere' })))).toBe('The source folder nowhere is not there.');
    expect(await say(workbench(model(undefined, { sourceRoot: '../..' })))).toContain('outside the Git repository');
    expect(await say(workbench(model(), { at: undefined }))).toBe(NO_FOLDER);
    for (const target of ['outside the repository', 'elsewhere in the repository', 'Git']) {
      const w = workbench();
      const other = target === 'outside the repository' ? scratch() : join(w.repo, target === 'Git' ? '.git' : 'other');
      put(other, { 'filter.cpp': 'x' });
      rmSync(join(w.repo, 'src/nav'), { recursive: true });
      link(other, join(w.repo, 'src/nav'));
      expect(await say(w), target).toContain('leads out of the source folder');
      expect(w.opened).toEqual([]);
    }
  });

  it('finds the name in the text that the editor holds, which can have unsaved changes', async () => {
    const w = workbench();
    w.typed.set(join(w.repo, 'src/nav/scale.cpp'), `// one\n// two\n${CODE}`);
    await w.ask({ ask: 'open', block: blockId(2) });
    expect(w.opened[0][1]?.line).toBe(3);
  });

  it('works for a read-only project and with unsaved changes', async () => {
    const w = workbench(model(), { readOnly: 'No.', unsaved: true });
    expect((await w.ask({ ask: 'open', block: blockId(2) })).bad).toBeUndefined();
  });
});

describe('the files of the team', () => {
  const owning = (title: string, ...ids: string[]) => { const p = model(); return { ...p, blocks: p.blocks!.map((b) => (b.name === 'scale' ? { ...b, lowLevel: ids.map((id) => ({ id, title })) } : b)) }; };
  const CASES = 'icd_blocks_cases/exec/scale';

  it('name the same as the command when a requirement or a block was changed, and leave the cases', async () => {
    const w = workbench(owning('Scale it', 'LLR-1'));
    expect((await w.write()).bad).toBeUndefined();
    expect((await w.compare()).differences).toEqual([]);
    const store = async (p: Project) => { w.saved = { ...w.saved, project: p }; rmSync(w.folder, { recursive: true }); cpSync(folderOf(p), w.folder, { recursive: true }); };
    // Another text of the requirement: the header names it too, and the test. The cases stay.
    await store(owning('Scale it right', 'LLR-1'));
    expect((await w.compare()).differences.filter((d) => d.path !== 'generated.json')).toEqual(['icd_blocks/exec/scale.hpp', 'icd_blocks_test/exec/scale_test.cpp'].map((path) => ({ path, state: 'different', byHand: false })));
    await w.write();
    // Another requirement: the old cases are used by no test.
    await store(owning('Scale it right', 'LLR-2'));
    const now = await w.compare();
    expect(now.differences).toEqual(await w.command());
    expect(now.differences).toContainEqual(expect.objectContaining({ path: `${CASES}/LLR-1.hpp`, state: 'no longer used', block: blockId(2) }));
    expect((await w.write()).text).toContain(`Not run any more, and left: ${CASES}/LLR-1.hpp.`);
    expect(existsSync(join(w.gen, CASES, 'LLR-1.hpp'))).toBe(true);
    // Also when a Git merge lost it from the list.
    const list = JSON.parse(readFileSync(join(w.gen, 'generated.json'), 'utf8'));
    writeFileSync(join(w.gen, 'generated.json'), `${JSON.stringify({ ...list, once: list.once.filter((x: string) => !x.endsWith('LLR-1.hpp')) }, null, 2)}\n`);
    const left = await w.compare();
    expect(left.differences.map((d) => d.state)).toEqual(['no longer used']);
    expect((await w.ask({ ask: 'write' })).text).toContain('Nothing to write.');
  });

  it('are not looked for through a link', async () => {
    const w = workbench();
    await w.write();
    const outside = put(scratch(), { 'old/LLR-9.hpp': `// For block ${blockId(2)}. Keep this line: by it the file is found when the block is renamed.\n` });
    mkdirSync(join(w.gen, 'icd_blocks_cases'), { recursive: true });
    link(join(outside, 'old'), join(w.gen, 'icd_blocks_cases', 'old'));
    expect((await w.compare()).differences).toEqual([]);
  });
});

describe('a place that changes', () => {
  it('follows no link to a folder that is not there yet', async () => {
    const w = workbench();
    const outside = join(scratch(), 'later');
    mkdirSync(outside);
    link(outside, w.gen);
    rmSync(outside, { recursive: true });
    expect((await w.compare()).why).toContain('outside the Git repository');
    expect((await w.write()).bad).toBe(true);
    expect(existsSync(outside)).toBe(false);
  });

  it('writes nothing through a link that was put there after the comparison, for the folder and inside it', async () => {
    const made = blockFiles(model(), { source: 'x' });
    const about = { workbench: '1', source: 'x' };
    for (const inside of [false, true]) {
      const [repo, outside] = [scratch(), scratch()];
      const gen = join(repo, 'gen');
      mkdirSync(join(gen, 'icd_blocks'), { recursive: true });
      const folder = new GeneratedFolder(gen, []);
      const last = await lastRun(folder, made, 'gen');
      const compared = await compareFolder(folder, made, last, about);
      const swapped = inside ? join(gen, 'icd_blocks') : gen;
      rmSync(swapped, { recursive: true });
      link(outside, swapped);
      await expect(writeFolder(folder, made, last, compared)).rejects.toThrow();
      expect(held(outside), String(inside)).toEqual({});
    }
  });

  it('writes nothing when the project was changed while it was compared', async () => {
    for (const change of [(s: Saved) => ({ ...s, project: model(undefined, { generatedFolder: '../other' }) }), (s: Saved) => ({ ...s, readOnly: 'No.' }), (s: Saved) => ({ ...s, session: 2 })]) {
      const w = workbench();
      const place = (await w.ask({ ask: 'write' })).place;
      const real = w.saved;
      let asked = 0;
      // The first answer is for the start of the write. What is stored changes after it.
      Object.defineProperty(w, 'saved', { get: () => (asked++ ? change(real) : real) });
      expect((await w.ask({ ask: 'write', place })).bad).toBe(true);
      expect(existsSync(w.gen)).toBe(false);
    }
  });
});

describe('comparing again', () => {
  it('compares once for all that is asked while one runs, and makes the files of one project once', async () => {
    const w = workbench();
    await w.write();
    w.said.length = 0;
    await Promise.all(Array.from({ length: 10 }, () => w.host.now()));
    expect(w.said.length).toBeLessThanOrEqual(2);
  });

  it('does not tell of a version that is not the stored one any more', async () => {
    const w = workbench();
    await w.write();
    w.said.length = 0;
    const running = w.host.now();
    await Promise.resolve();
    w.saved = { ...w.saved, project: model('kg') };
    await running;
    expect(w.said.filter((m) => m.type === 'blocksCompared' && !m.compared.differences.length)).toEqual([]);
  });

  it('says so when it could not compare, and does not leave the last answer standing', async () => {
    const w = workbench();
    await w.write();
    expect((await w.compare()).differences).toEqual([]);
    Object.defineProperty(w, 'open', { get: () => { throw new Error('no answer'); } });
    const now = await w.compare();
    expect(now.folder).toBeUndefined();
    expect(now.why).toContain('no answer');
  });

  it('watches the folder of generated files, and no longer once the page has gone', async () => {
    const w = workbench();
    await w.write();
    await w.compare();
    expect(w.watched).toEqual([expect.stringMatching(/[\\/]gen$/)]);
    w.saved = { ...w.saved, project: model(undefined, {}) };
    await w.compare();
    expect(w.watched).toEqual([]);
    w.saved = { ...w.saved, project: model() };
    await w.compare();
    expect(w.watched).toHaveLength(1);
    w.host.dispose();
    expect(w.watched).toEqual([]);
  });
});
