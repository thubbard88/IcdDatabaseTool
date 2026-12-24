import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { baselineProject } from '../src/webview/lib/baselines';
import { collect } from '../src/webview/lib/simulink/collect';
import { simulinkFiles } from '../src/webview/lib/simulink/files';
import { complete, released } from './simulinkFixture';

/**
 * Runs the exported files in a real MATLAB with Simulink, in a process of its own. Only where ICD_MATLAB names the
 * program, as in ICD_MATLAB=/Applications/MATLAB_R2026a.app/bin/matlab. Everywhere else it is skipped.
 */
const matlab = process.env.ICD_MATLAB;

it.skipIf(!matlab)('the example runs in MATLAB, gives the expected bus objects and compiles in a model', () => {
  const { project, baseline } = released(complete());
  const p = baselineProject(project, baseline)!;
  const parts = collect(p, '');
  const folder = mkdtempSync(join(tmpdir(), 'icd-simulink-'));
  try {
    const files = simulinkFiles(p, baseline).filter((f) => f.make);
    for (const f of files) writeFileSync(join(folder, `${f.name}.m`), f.make!());
    writeFileSync(join(folder, 'expected.json'), JSON.stringify(files.map((f) => ({
      name: f.name,
      objects: f.parts.flatMap((x) => {
        const part = parts.find((y) => y.id === x.id)!;
        const raw = part.raw.filter((r) => f.kind === 'bus' || !r.device || r.device === f.of).map((r) => ({ kind: 'raw', o: r.object }));
        return [{ kind: 'values', o: part.values! }, ...raw].map(({ kind, o }) => ({ kind, name: o.name, elements: o.elements.map((e) => e.name), types: o.elements.map((e) => e.type) }));
      }),
    }))));
    const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;
    for (const target of ['base', 'dictionary']) {
      const said = execFileSync(matlab!, ['-batch', `addpath(${quote(join(__dirname, 'matlab'))}); checkSimulinkExport(${quote(folder)}, '${target}')`], { encoding: 'utf8', cwd: folder });
      expect(said).toContain('all checks passed');
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 600_000);
