// @vitest-environment node
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { version } from '../package.json';
import { run } from '../src/cli/run';
import { GENERATOR } from '../src/core/baselines';
import { fixture, scratch } from './cliFolder';

/* Issue #403: what export and release verify did and said before there were release policies, for a project without one. */

afterEach(() => { vi.useRealTimers(); });

/** Folders, the version of this program and checksums of files differ from build to build. */
const plain = (text: string, folders: Record<string, string>) => Object.entries(folders)
  .reduce((t, [name, folder]) => t.replaceAll(JSON.stringify(folder).slice(1, -1), name).replaceAll(folder, name), text)
  .replaceAll(GENERATOR, '<generator>').replaceAll(version, '<version>')
  .replace(/\b[0-9a-f]{40,64}\b/g, '<sha>').replace(/"bytes": \d+/g, '"bytes": <n>')
  // Windows writes a path below a folder with its own separator.
  .replace(/(<\w+>)(?:\\\\|\\)/g, '$1/');

describe('a project without a release policy', () => {
  it('is exported and verified as it was', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-05-06T07:08:09Z') });
    const root = fixture('format2-release');
    const [project, old, out, some] = [join(root, 'project'), join(root, 'icd-release-2.4-r118'), scratch(), scratch()];
    const made = join(out, 'icd-release-2.4-r118');
    const said: string[] = [];
    for (const args of [
      ['export', project],
      ['export', project, '--baseline', '2.4', '--out', out],
      ['export', project, '--baseline', '2.4', '--without', 'pins', '--option', 'simulink=yes', '--out', some],
      ['release', 'verify', made, '--project', project],
      ['release', 'verify', join(some, 'icd-release-2.4-r118'), '--project', project],
      ['release', 'verify', old, '--project', project],
    ]) {
      for (const json of [[], ['--json']]) {
        const r = await run([...args, ...json]);
        said.push(plain(`$ icd-workbench ${[...args, ...json].join(' ')}\n${r.stdout}${r.stderr}exit ${r.code}\n`, { '<project>': project, '<out>': out, '<some>': some, '<old>': old, '<root>': root }));
      }
    }
    await expect(said.join('\n')).toMatchFileSnapshot(resolve('test/fixtures/cliNoPolicy.txt'));
  });
});
