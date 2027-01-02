// @vitest-environment node
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import { FINDING_RULES } from '../src/core/checks';
import { EXIT } from '../src/cli/result';
import { folderOf } from './cliFolder';
import { sampleProject } from '../src/webview/model/sample';

/* Issue #404: a name that --fail-on does not know is a usage error, and never a build that passes. */

const folder = folderOf(sampleProject());
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const failOn = (...lists: string[]) => run(['validate', folder, ...lists.flatMap((x) => ['--fail-on', x])]);

describe('--fail-on', () => {
  it('refuses a misspelled rule, and says which one was meant', async () => {
    const r = await failOn('rule:latnecy');
    expect(r).toMatchObject({ code: EXIT.usage, stdout: '' });
    expect(r.stderr).toContain('"rule:latnecy" (did you mean rule:latency?)');
    expect(r.stderr).toContain('--help');
  });

  it('refuses an empty suffix', async () => {
    const r = await failOn('rule:');
    expect(r.code).toBe(EXIT.usage);
    expect(r.stderr).toContain('"rule:"');
    expect(r.stderr).not.toContain('did you mean');
  });

  it('names every unknown one, in a list with commas and in a repeated option', async () => {
    for (const lists of [['error,rule:latnecy,eror,lone-device'], ['error', 'rule:latnecy', 'eror', 'lone-device']]) {
      const r = await failOn(...lists);
      expect(r.code).toBe(EXIT.usage);
      for (const said of ['"rule:latnecy" (did you mean rule:latency?)', '"eror" (did you mean error?)', '"lone-device" (did you mean rule:lone-device?)']) expect(r.stderr).toContain(said);
      expect(r.stderr).not.toContain('"error"');
    }
  });

  it('suggests nothing where no name is close', async () => {
    expect((await failOn('rule:xyz')).stderr).not.toContain('did you mean');
  });

  it('runs nothing else: the folder is not read', async () => {
    expect((await run(['validate', join(folder, 'not-there'), '--fail-on', 'rule:latnecy'])).code).toBe(EXIT.usage);
  });

  it('passes a known rule without findings, and fails one with an open finding', async () => {
    expect((await failOn('rule:overlap')).code).toBe(EXIT.ok);
    expect((await failOn('rule:lone-device')).code).toBe(EXIT.failing);
  });

  it('takes rules for validate only', async () => {
    const r = await run(['timing', folder, '--fail-on', 'rule:latency']);
    expect(r.code).toBe(EXIT.usage);
    expect(r.stderr).toContain('"rule:latency"');
  });

  it('lists every rule in --help', async () => {
    const words = (await run(['--help'])).stdout.split(/[\s,]+/);
    expect(FINDING_RULES.filter((r) => !words.includes(r))).toEqual([]);
  });
});

/* A rule of a sample project that is not listed fails checkRules.test.ts. No project has a finding of every rule, so the code is read too. */
describe('the list of the rules', () => {
  const files = [...readdirSync('src/core/checks').map((f) => `src/core/checks/${f}`), 'src/core/analogChecks.ts', 'src/core/instances/shown.ts'];
  const code = files.map((f) => readFileSync(f, 'utf8')).join('\n');

  it('has every kind of finding that the code writes out', () => {
    const written = [...code.matchAll(/\b(?:finding|add|judge|shape)\('([a-z-]+)'|\brule: '([a-z-]+)'/g)].map((m) => m[1] ?? m[2]).filter((k) => k !== 'channels' && k !== 'frames');
    expect(written).toContain('lone-device');
    expect(written.filter((k) => !FINDING_RULES.includes(k))).toEqual([]);
  });

  it('knows each place that works a kind out', () => {
    // A new one has to take its kinds from a list that the type check holds complete, as these do.
    const worked = [...code.matchAll(/(?<!function )\bfinding\((?!')([^,]+),/g)].map((m) => m[1]);
    expect(worked.sort()).toEqual(['`routing-${i.kind}`', 'id', 'kind']);
  });
});
