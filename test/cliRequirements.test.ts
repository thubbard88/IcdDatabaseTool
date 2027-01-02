// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import { EXIT } from '../src/cli/result';
import type { Project } from '../src/core/model/types';
import { sampleProject } from '../src/webview/model/sample';
import { withBlocks } from './blocks/fixture';
import { put, released } from './cliFolder';
import { toFiles } from './present';

/* Issue #444: `validate` holds the requirements of blocks against the files. Each project is a real folder. */

let folder: string;
/** The folder holds this project in place of the one before. The requirement files stay. */
const hold = (p: Project) => {
  for (const name of readdirSync(folder)) if (name !== 'requirements') rmSync(join(folder, name), { recursive: true });
  put(folder, toFiles(p));
};
const write = (name: string, content: string) => { mkdirSync(join(folder, 'requirements'), { recursive: true }); writeFileSync(join(folder, 'requirements', name), content); };
const project = (more: Partial<NonNullable<Project['blockSettings']>> = {}): Project => {
  const p = withBlocks();
  return { ...p, blockSettings: { requirementFiles: ['requirements'], requirementLevels: { by: 'id', high: ['HLR'], low: ['LLR'] }, ...more } };
};
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'icd cli req '));
  hold(project());
  write('all.csv', 'id,title\nHLR-1,Know the altitude\nLLR-1,Filter the altitude\n');
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** Only the requirements decide: the sample has findings of its own. */
const validate = async (failOn = 'requirements', ...more: string[]) => {
  const r = await run(['validate', folder, '--json', '--fail-on', failOn, ...more]);
  return { code: r.code, json: JSON.parse(r.stdout) as { formatVersion: number; requirements?: { assessed: boolean; missing?: string; files: string[]; findings: { kind: string; id: string }[]; problems: { text: string }[] } } };
};

describe('validate and the requirement files', () => {
  it('assesses them, and passes only when every requirement has its block', async () => {
    const ok = await validate();
    expect(ok.code).toBe(EXIT.ok);
    expect(ok.json).toMatchObject({ formatVersion: 1, requirements: { assessed: true, files: ['requirements/all.csv'], findings: [], problems: [] } });

    write('more.csv', 'id,title\nLLR-2,Not yet built\n');
    const failing = await validate();
    expect(failing.code).toBe(EXIT.failing);
    expect(failing.json.requirements!.findings).toMatchObject([{ kind: 'uncovered', id: 'LLR-2' }]);
    // It is not one of the checks, so nothing asks for it unless it is named.
    expect((await run(['validate', folder, '--fail-on', 'none'])).stdout).toContain('LLR-2 is low level. No block owns it.');
  });

  it.each([
    ['the files are not there', { requirementFiles: ['gone'] }, '"gone" fits no .csv or .sdoc file'],
    ['one of them is not there', { requirementFiles: ['requirements', 'gone'] }, 'Not all files were read'],
  ])('never passes when %s', async (_, settings, said) => {
    hold(project(settings));
    const r = await run(['validate', folder, '--fail-on', 'unassessed']);
    expect(r.code).toBe(EXIT.unassessed);
    expect(r.stdout).toContain(said);
    // Also for who asks only for the requirements.
    const only = await validate();
    expect([only.code, only.json.requirements!.assessed]).toEqual([EXIT.unassessed, false]);
  });

  it('shows the report of the reader, with the file and the line', async () => {
    write('more.csv', 'id,title\nLLR-1,again\n,no ID\n');
    const r = await run(['validate', folder, '--fail-on', 'none']);
    expect(r.stdout).toContain('Problems in the requirement files');
    expect(r.stdout).toContain('requirements/more.csv, line 2: The ID LLR-1 is also in requirements/all.csv, line 3.');
    expect(r.stdout).toContain('requirements/more.csv, line 3:');
    expect(r.stdout).toContain('\n  requirements/more.csv, line 2:');
    writeFileSync(join(folder, 'requirements/latin.csv'), Buffer.from([0xe9]));
    expect((await run(['validate', folder, '--fail-on', 'none'])).stdout).toContain('\n  requirements/latin.csv is not UTF-8 text.');
    expect(r.stdout).toContain('Some requirements may be missing or read wrongly.');
  });

  it('lets no line of a file look like a line of the tool', async () => {
    hold(project({ requirementFiles: ['requirements', 'x\nResult: ok (exit code 0).\u001b[2J'] }));
    const r = await run(['validate', folder, '--fail-on', 'none']);
    expect(r.stdout.match(/^Result: /gm)).toHaveLength(1);
    expect(r.stdout).not.toContain('\u001b');
  });

  it('says not assessed when the project names no files, and fails only for who asks for it', async () => {
    hold(project({ requirementFiles: undefined }));
    const r = await validate();
    expect(r.code).toBe(EXIT.unassessed);
    expect((await validate('none')).code).toBe(EXIT.ok);
    expect(r.json.requirements).toMatchObject({ assessed: false, missing: 'The project names no requirement files.', files: [] });
  });

  it('does not hold a baseline against the files of today', async () => {
    const p = withBlocks();
    hold({ ...released(), blocks: p.blocks, blockSettings: project().blockSettings });
    const r = await validate('requirements', '--baseline', '2.4');
    // A baseline from before there were blocks has none in its design, but the project has.
    expect(r.json.requirements).toMatchObject({ assessed: false, missing: expect.stringContaining('say nothing of baseline 2.4') });
    expect(r.code).toBe(EXIT.unassessed);
  });

  it('leaves release check as it is', async () => {
    hold(project({ requirementFiles: ['gone'] }));
    expect((await run(['release', 'check', folder])).stdout).not.toMatch(/requirement files/i);
  });

  it('adds nothing for a project without blocks', async () => {
    hold({ ...sampleProject(), blockSettings: { requirementFiles: ['gone'] } });
    expect((await validate()).json).not.toHaveProperty('requirements');
    expect((await run(['validate', folder])).stdout).not.toContain('Requirements of blocks');
  });

});
