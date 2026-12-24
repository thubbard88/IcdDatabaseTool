import { describe, expect, it } from 'vitest';
import { designOfStored, designRead, keptToShow, withDesign } from '../../src/storage/records';
import { parseCsv } from '../../src/webview/lib/csv';
import { wire } from '../../src/webview/lib/instances/installations';
import { workingRevisions } from '../../src/webview/lib/interfaceNames';
import { workingWarning } from '../../src/webview/lib/prepareRelease';
import { release, candidateOf } from '../../src/webview/lib/baselines';
import { MANIFEST, releaseFiles, writeRelease } from '../../src/webview/lib/releaseFiles';
import { reportCsv } from '../../src/webview/lib/report/reportCsv';
import { buildReport } from '../../src/webview/lib/report/reportModel';
import { reportPdf } from '../../src/webview/lib/report/reportPdf';
import { NO_FILTER } from '../../src/webview/lib/report/scope';
import { projectRequirements, requirementsCsv } from '../../src/webview/lib/requirements';
import { sampleProject } from '../../src/webview/model/sample';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import type { Project } from '../../src/webview/model/types';
import { readPdf } from '../pdfReader';
import { done, threeAdcs } from './fixtures';

const open = (d: InstanceDesign): Project => withDesign(sampleProject(), d);
const s = threeAdcs();
const base = open(s.d);
const sub = (message: number, fcc: number) => s.d.subscriptions.find((x) => x.messageId === s.messages[message] && x.device === s.fccs[fcc])!.id;
const fromL = sub(0, 1);
const table = (csv: string) => { const rows = parseCsv(csv); const at = rows.findIndex((r) => !r[0].replace('\ufeff', '').startsWith('#')); return rows.slice(at + 1).map((r) => Object.fromEntries(rows[at].map((h, i) => [h.replace('\ufeff', ''), r[i]]))); };
const report = (p: Project) => { const r = buildReport({ project: p, source: { kind: 'working', unsaved: false }, scope: { kind: 'project' }, filter: NO_FILTER, breakdown: 'limiting', now: new Date(0), timeZone: 'UTC' }); if ('problem' in r) throw new Error(r.problem); return r.report; };

describe('exports of a project with several sources', () => {
  it('say in the requirements file which instance and transmission each is about', () => {
    const rows = table(requirementsCsv(base, projectRequirements(base)));
    const sent = rows.find((r) => /^ADC-C shall transmit \[Calibrated Airspeed\]/.test(r.requirement))!;
    expect([sent.source, sent.message_id, sent.realization_id]).toEqual(['ADC-C', s.messages[1], s.d.realizations[1].id]);
    expect(rows.find((r) => / with a resolution of /.test(r.requirement))).toMatchObject({ source: '', message_id: '', realization_id: '' });
  });
  it('compare the latency report by subscription, and name the source of what does not arrive', () => {
    const cut = report(open(done(wire(s.d, s.adcs[1], 'P1', ''))));
    expect(new Set(cut.omissions.map((o) => `${o.publisher}>${o.receiver}`))).toEqual(new Set(['ADC-C>FCC-2', 'ADC-C>FCC-3']));
    const csv = reportCsv(cut);
    expect(parseCsv(csv).filter((r) => r[0] === '# Not modelled').every((r) => r.at(-1) === 'ADC-C')).toBe(true);
    const arrives = table(csv).filter((r) => r.receiver === 'FCC-2');
    expect(new Set(arrives.map((r) => `${r.publisher} ${r.subscription_id}`))).toEqual(new Set([`ADC-L ${fromL}`]));
    expect(readPdf(reportPdf(cut)).texts.map((t) => t.text).join(' ')).toContain('from ADC-C');
  });
});

describe('a release', () => {
  /** Without the limit that the scenario misses, which would block a release. */
  const unlimited = (d: InstanceDesign): Project => open({ ...d, signals: d.signals.map(({ endToEndMs: _limit, ...x }) => x) });
  const working = unlimited(threeAdcs({ released: false }).d);
  it('names the working revisions in use as a warning', () => {
    expect(workingRevisions(working).map((r) => `${r.name} ${r.label}`)).toEqual(['ADC-500 air data 1.2', 'AirData_Status 1.2']);
    expect(workingWarning(working)).toMatch(/^This release uses 2 working revisions: ADC-500 air data 1\.2 and AirData_Status 1\.2\./);
    expect(workingWarning(base)).toBeUndefined();
    expect(workingWarning(sampleProject())).toBeUndefined();
  });
  it('has them in the list of its files, and only then', async () => {
    const listOf = async (p: Project) => {
      const q: Project = { ...p, committed: designRead(designOfStored(keptToShow(p))) };
      const made = release(q, candidateOf(q), '9.9', 'A. Reviewer', '2026-12-24T00:00:00Z', q);
      expect(made.error).toBeUndefined();
      const b = made.project.baselines[0];
      const files = releaseFiles(b, 'values').filter((f) => f.key === 'requirements');
      let list = '';
      await writeRelease(b, files, [], {}, async (path, content) => { if (path === MANIFEST) list = new TextDecoder().decode(content); return { outcome: 'saved' }; }, () => {});
      return parseCsv(list).filter((r) => r[0] === '# Warning').map((r) => r[1]);
    };
    expect(await listOf(working)).toEqual(['Uses the working revision ADC-500 air data 1.2', 'Uses the working revision AirData_Status 1.2']);
    expect(await listOf(unlimited(s.d))).toEqual([]);
  });
});
