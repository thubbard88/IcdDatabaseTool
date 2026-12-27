// @vitest-environment node
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copySample, earlierCopy, SAMPLE } from '../src/extension/sample';
import { checked } from '../src/storage/checked';
import { inMemory } from '../src/storage/inMemory';
import { JsonRepository } from '../src/storage/jsonRepository';
import { named } from '../src/storage/names';
import { runChecks } from '../src/webview/lib/checks';
import { HELP_PAGES, pageOf } from '../src/webview/lib/help';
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
    expect(steps).toHaveLength(7);
    expect(links).toHaveLength(14);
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

  it('lead to every one of the eight pages, each from some place', () => {
    const places = [...SCREENS.map((s) => pageOf({ screen: s.id })), pageOf({ screen: 'devices', target: { show: 'receives' } }, 'FCC-1'),
      pageOf({ screen: 'descriptions', target: { tab: 'revisions' } })];
    expect([...new Set(places)].sort()).toEqual([...HELP_PAGES].sort());
    expect(pageOf({ screen: 'devices' }, 'FCC-1')).toBe('install-and-connect.md');
    expect(pageOf({ screen: 'descriptions', target: { interface: 'x' } })).toBe('upgrade.md');
    expect(pageOf({ screen: 'descriptions', target: { interface: 'x', tab: 'needs' } })).toBe('describe-an-lru.md');
  });

  // The pages are written apart from this: once they are there, all of them are.
  it.skipIf(!existsSync(join(root, 'docs/help/start.md')))('are all in docs/help', () => {
    for (const page of HELP_PAGES) expect(existsSync(join(root, 'docs/help', page)), page).toBe(true);
  });
});
