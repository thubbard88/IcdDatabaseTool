// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli/run';
import { EXIT } from '../src/cli/result';
import type { Project } from '../src/core/model/types';
import { sampleProject } from '../src/webview/model/sample';
import { withBlocks } from './blocks/fixture';
import { fromPlain } from './present';

/*
 * Issue #444: `validate` holds the requirements of blocks against the files. The folder does not keep blocks yet (#428), so
 * the project is handed to the tool in its place. The requirement files are real ones in that folder.
 */

const held = vi.hoisted(() => ({ project: undefined as unknown }));
vi.mock('../src/storage/readOnly', () => ({ loadReadOnly: async () => ({ project: fromPlain(held.project as Project), revision: 'r1' }) }));

let folder: string;
const write = (name: string, content: string) => { mkdirSync(join(folder, 'requirements'), { recursive: true }); writeFileSync(join(folder, 'requirements', name), content); };
const project = (more: Partial<NonNullable<Project['blockSettings']>> = {}): Project => {
  const p = withBlocks();
  return { ...p, blockSettings: { requirementFiles: ['requirements'], requirementLevels: { by: 'id', high: ['HLR'], low: ['LLR'] }, ...more } };
};
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'icd cli req '));
  held.project = project();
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
    held.project = project(settings);
    const r = await run(['validate', folder, '--fail-on', 'unassessed']);
    expect(r.code).toBe(EXIT.unassessed);
    expect(r.stdout).toContain(said);
    expect((await validate()).json.requirements!.assessed).toBe(false);
  });

  it('shows the report of the reader, with the file and the line', async () => {
    write('more.csv', 'id,title\nLLR-1,again\n,no ID\n');
    const r = await run(['validate', folder, '--fail-on', 'none']);
    expect(r.stdout).toContain('Problems in the requirement files');
    expect(r.stdout).toContain('requirements/more.csv, line 2: The ID LLR-1 is also in requirements/all.csv, line 3.');
    expect(r.stdout).toContain('requirements/more.csv, line 3:');
    expect(r.stdout).toContain('Some requirements may be missing or read wrongly.');
  });

  it('says not assessed when the project names no files, and fails nothing for it', async () => {
    held.project = project({ requirementFiles: undefined });
    const r = await validate();
    expect(r.code).toBe(EXIT.ok);
    expect(r.json.requirements).toMatchObject({ assessed: false, missing: 'The project names no requirement files.', files: [] });
  });

  it('does not hold a baseline against the files of today', async () => {
    const p = withBlocks();
    const { released } = await import('./cliFolder');
    held.project = { ...released(), blocks: p.blocks, blockSettings: project().blockSettings };
    const r = await validate('requirements', '--baseline', '2.4');
    // A baseline from before there were blocks has none in its design, but the project has.
    expect(r.json.requirements).toMatchObject({ assessed: false, missing: expect.stringContaining('say nothing of baseline 2.4') });
  });

  it('leaves release check as it is', async () => {
    held.project = project({ requirementFiles: ['gone'] });
    expect((await run(['release', 'check', folder])).stdout).not.toMatch(/requirement files/i);
  });

  it('adds nothing for a project without blocks', async () => {
    held.project = { ...sampleProject(), blockSettings: { requirementFiles: ['gone'] } };
    expect((await validate()).json).not.toHaveProperty('requirements');
    expect((await run(['validate', folder])).stdout).not.toContain('Requirements of blocks');
  });

});
