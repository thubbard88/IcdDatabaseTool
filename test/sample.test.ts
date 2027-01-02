// @vitest-environment node
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copySample, earlierCopy, SAMPLE } from '../src/extension/sample';
import { checked } from '../src/storage/checked';
import { inMemory } from '../src/storage/inMemory';
import { JsonRepository } from '../src/storage/jsonRepository';
import { named } from '../src/core/stored/names';
import { runChecks } from '../src/core/checks';
import { HELP_PAGES, pageOf } from '../src/webview/lib/help';
import { blockPath } from '../src/core/blocks/find';
import { sortFindings } from '../src/core/dispositions';
import { readSdoc } from '../src/core/requirementsList/sdoc';
import { SCREENS } from '../src/webview/lib/screens';

/** What a new user is given: the sample aircraft, the walkthrough and the how-to pages (#384). */

const root = join(__dirname, '..');
const from = join(root, 'samples', SAMPLE);
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-sample-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

const tree = (at: string): Record<string, string> => Object.fromEntries(readdirSync(at, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => [join(e.parentPath, e.name).slice(at.length), readFileSync(join(e.parentPath, e.name), 'utf8')]));

describe('the sample aircraft', () => {
  it('opens with no error in Checks, and is in the format of today, so nothing asks to upgrade it', async () => {
    const copy = await copySample(from, dir);
    const before = tree(copy);
    const repo = inMemory(checked(new JsonRepository(join(copy, 'icd'))));
    const opened = (await repo.load())!;
    expect(runChecks(named(opened.project)).findings.filter((f) => f.level === 'Error')).toEqual([]);
    await repo.save(opened.project, opened.revision);
    expect(tree(copy)).toEqual(before);
  });

  it('is copied whole, and the next copy takes the next free name', async () => {
    const first = await copySample(from, dir);
    expect(first).toBe(join(dir, SAMPLE));
    expect(tree(first)).toEqual(tree(from));
    expect(await earlierCopy(dir)).toBe(first);
    writeFileSync(join(first, 'icd', 'project.json'), 'my own work');
    expect(await copySample(from, dir)).toBe(join(dir, `${SAMPLE}-2`));
    expect(readFileSync(join(first, 'icd', 'project.json'), 'utf8')).toBe('my own work');
  });

  it('never writes into a folder or over a file that has the name', async () => {
    mkdirSync(join(dir, SAMPLE));
    writeFileSync(join(dir, `${SAMPLE}-2`), 'a file');
    expect(await earlierCopy(dir)).toBeUndefined();
    expect(await copySample(from, dir)).toBe(join(dir, `${SAMPLE}-3`));
    expect(readdirSync(join(dir, SAMPLE))).toEqual([]);
    expect(readFileSync(join(dir, `${SAMPLE}-2`), 'utf8')).toBe('a file');
  });

  it('fails for a place that cannot be written, and leaves no half copy', async () => {
    writeFileSync(join(dir, 'file'), '');
    await expect(copySample(from, join(dir, 'file'))).rejects.toThrow();
    cpSync(from, join(dir, 'from'), { recursive: true });
    await expect(copySample(join(dir, 'gone'), dir)).rejects.toThrow();
    expect(readdirSync(dir).sort()).toEqual(['file', 'from']);
  });
});

describe('the walkthrough and the how-to pages', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const steps: { description: string; media: { image: string }; completionEvents?: string[] }[] = manifest.contributes.walkthroughs[0].steps;
  const links = steps.flatMap((s) => [...s.description.matchAll(/\(command:([\w.]+)(?:\?([^)]*))?\)/g)].map((m) => ({ command: m[1], args: m[2] ? JSON.parse(decodeURIComponent(m[2])) as string[] : [] })));

  it('name only commands, screens and pages that exist', () => {
    expect(steps).toHaveLength(8);
    expect(links).toHaveLength(23);
    const commands = manifest.contributes.commands.map((c: { command: string }) => c.command);
    for (const { command, args } of links) {
      expect(commands).toContain(command);
      if (command === 'icdWorkbench.help') expect(HELP_PAGES).toContain(args[0]);
      if (command === 'icdWorkbench.open') expect(SCREENS.map((s) => s.id)).toContain(args[0]);
    }
    for (const s of steps) expect(existsSync(join(root, s.media.image))).toBe(true);
    // What a step waits for is what its button opens: a screen, or the part of one that it names.
    for (const s of steps.slice(1)) {
      const [screen, , target] = JSON.parse(decodeURIComponent(/icdWorkbench\.open\?([^)]*)/.exec(s.description)![1])) as [string, null?, { show: string }?];
      expect(s.completionEvents).toEqual([`onContext:icdWorkbench.opened.${target?.show ?? screen}`]);
    }
  });

  it('lead to every one of the sixteen pages, each from some place or from a page that does', () => {
    const places = [...SCREENS.map((s) => pageOf({ screen: s.id })), pageOf({ screen: 'devices', target: { show: 'receives' } }, 'FCC-1'),
      pageOf({ screen: 'descriptions', target: { tab: 'revisions' } })];
    // A page of one task among several, as those of the blocks, is reached by the links of another page.
    const reached = new Set<string>(places);
    for (const page of reached) for (const [, to] of readFileSync(join(root, 'docs/help', page), 'utf8').matchAll(/\]\(([a-z-]+\.md)\)/g)) reached.add(to);
    expect([...reached].sort()).toEqual([...HELP_PAGES].sort());
    expect(pageOf({ screen: 'devices' }, 'FCC-1')).toBe('install-and-connect.md');
    expect(pageOf({ screen: 'descriptions', target: { interface: 'x' } })).toBe('upgrade.md');
    expect(pageOf({ screen: 'descriptions', target: { interface: 'x', tab: 'needs' } })).toBe('describe-an-lru.md');
  });

  // The pages are written apart from this: once they are there, all of them are.
  it.skipIf(!existsSync(join(root, 'docs/help/start.md')))('are all in docs/help', () => {
    for (const page of HELP_PAGES) expect(existsSync(join(root, 'docs/help', page)), page).toBe(true);
  });
});

describe('the software blocks of the sample aircraft (#453)', () => {
  const opened = async () => (await inMemory(checked(new JsonRepository(join(from, 'icd')))).load())!.project;

  it('are a program of the FCC with each kind of block, which both channels run', async () => {
    const p = named(await opened());
    const blocks = p.blocks!;
    const root = blocks.filter((b) => b.parent === undefined);
    expect(root.map((b) => b.name)).toEqual(['fcc']);
    expect(root[0].lrus).toHaveLength(2);
    expect(blocks.filter((b) => b.kind === 'code')).toHaveLength(3);
    // Two levels: one code block lies inside a parent inside the root.
    expect(new Set(blocks.filter((b) => b.kind === 'code').map((b) => blockPath(p, b.id).length))).toEqual(new Set([2, 3]));
    expect(blocks.filter((b) => b.kind === 'chart' || b.kind === 'logic').map((b) => b.kind).sort()).toEqual(['chart', 'logic']);
    for (const b of blocks) expect(b.description?.length, b.name).toBeGreaterThan(20);
  });

  it('add no open finding, and only one warning, which is accepted with its reason', async () => {
    const p = named(await opened());
    const open = (x: typeof p) => sortFindings(runChecks(x), x.dispositions).open.map((f) => f.id).sort();
    expect(open(p)).toEqual(open({ ...p, blocks: undefined, blockTypes: undefined }));
    const mine = runChecks(p).findings.filter((f) => f.where === 'blocks');
    expect(sortFindings({ findings: mine }, p.dispositions)).toMatchObject({ open: [], stale: [] });
    expect(mine.map((f) => f.rule)).toEqual(['block-signal']);
  });

  it('have each requirement in the file that ships with the sample, and each low-level one there has an owner', async () => {
    const p = named(await opened());
    const [file] = p.blockSettings!.requirementFiles!;
    const read = readSdoc(readFileSync(join(from, 'icd', file), 'utf8'), file);
    expect(read.problems).toEqual([]);
    const owned = p.blocks!.flatMap((b) => b.lowLevel ?? []);
    const high = new Set(p.blocks!.flatMap((b) => b.highLevel ?? []).map((r) => r.id));
    expect([...owned.map((r) => r.id), ...high].sort()).toEqual(read.items.map((i) => i.id).sort());
    const titles = new Map(read.items.map((i) => [i.id, i.title]));
    for (const b of p.blocks!) for (const r of [...b.lowLevel ?? [], ...b.highLevel ?? []]) expect(r.title, r.id).toBe(titles.get(r.id));
  });

  it('has each block a place, so that the picture is the same for all', async () => {
    const p = named(await opened());
    const drawn = new Map((p.blockPlaces ?? []).map((x) => [x.id, Object.keys(x.at)]));
    for (const b of p.blocks!) if (b.parent !== undefined) expect(drawn.get(b.parent), b.name).toContain(b.id);
    for (const b of p.blocks!) {
      for (const inner of [...b.logic?.elements ?? [], ...b.chart?.states ?? []]) expect(drawn.get(b.id), inner.id).toContain(inner.id);
    }
  });
});
