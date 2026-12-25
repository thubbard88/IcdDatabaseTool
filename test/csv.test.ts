// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { pinCsv } from '../src/webview/lib/baselines';
import { contactIds, importPinsCsv } from '../src/webview/lib/connectorFace';
import { BUILT_IN_TYPES } from '../src/webview/lib/connectorTypes';
import { runChecks } from '../src/webview/lib/checks';
import { reportCsv as checksCsv, sortFindings } from '../src/webview/lib/dispositions';
import { reportCsv } from '../src/webview/lib/report/reportCsv';
import { buildReport } from '../src/webview/lib/report/reportModel';
import { projectRequirements, requirementsCsv } from '../src/webview/lib/requirements';
import { applyCsv, mappingsToCsv } from '../src/webview/lib/softwareCsv';
import { deviceMessages } from '../src/webview/lib/coverage';
import type { SoftwareMapping } from '../src/webview/model/types';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { readCsv } from './pdfReader';
import { issueInput } from './reportFixture';

/** Names that a spreadsheet would take for a formula or a number. */
const NASTY = ['=HYPERLINK("http://example.invalid","x")', '+cmd|calc', '@SUM(A1)', '-2+3', '\t=1+1', '\r=1+1'];
const formula = (cell: string) => /^\s*[=+\-@]/.test(cell) || /^[\t\r]/.test(cell);
const isNumber = (cell: string) => cell !== '' && Number.isFinite(Number(cell));

/** No cell starts a formula; what starts with a sign is a plain number. */
function safe(text: string) {
  const cells = readCsv(text).flat();
  expect(cells.filter((c) => formula(c) && !isNumber(c))).toEqual([]);
  return cells;
}

describe('names that look like formulas are written as text', () => {
  it('in the latency report, where figures stay numbers', () => {
    const input = structuredClone(issueInput());
    const p = input.project;
    p.signals.forEach((s, i) => { s.name = NASTY[i % NASTY.length]; });
    p.messages.forEach((m) => { m.name = '@SUM(A1)'; });
    const built = buildReport({ ...input, projectName: '-2+3' });
    if ('problem' in built) throw new Error(built.problem);
    const text = reportCsv(built.report);
    const cells = safe(text);
    expect(cells).toEqual(expect.arrayContaining(["'-2+3", "'@SUM(A1)"]));
    const rows = readCsv(text);
    const at = rows.findIndex((r) => r[0] === 'path_key');
    const col = (name: string) => rows.slice(at + 1).map((r) => r[rows[at].indexOf(name)]);
    const late = { ...built.report, rows: built.report.rows.map((r) => ({ ...r, marginMs: -1.27 })) };
    expect(readCsv(reportCsv(late))[at + 1][rows[at].indexOf('margin_ms')]).toBe('-1.27');
    for (const name of ['margin_ms', 'nominal_ms', 'slowest_ms', 'end_to_end_limit_ms', 'frame_rate_hz']) expect(col(name).filter((c) => c !== '' && !isNumber(c)), name).toEqual([]);
    expect(col('margin_ms').some(isNumber)).toBe(true);
  });

  it('in the generated requirements', () => {
    const p = sampleProject();
    p.signals = p.signals.map((s, i) => ({ ...s, name: NASTY[i % NASTY.length] }));
    const cells = safe(requirementsCsv(p, projectRequirements(p)));
    for (const n of NASTY) expect(cells.map((c) => c.replace(/\r/g, '')), n).toContain("'" + n.replace(/\r/g, ''));
  });

  it('in the pins of a baseline, and importing those cells as pins gives the names back', () => {
    const p = sampleProject();
    const c = p.connectors[0];
    const pins = Object.fromEntries(Object.keys(c.pins).slice(0, 4).map((pin, i) => [pin, [NASTY[i], '', '', '', '-Z_ACCEL'] as Project['connectors'][0]['pins'][string]]));
    const text = pinCsv({ label: '=B', state: 'Released', snapshot: { ...p.committed, connectors: [{ ...c, pins }] } });
    const cells = safe(text);
    expect(cells).toEqual(expect.arrayContaining(NASTY.slice(0, 4).map((n) => "'" + n)));
    const ids = contactIds(BUILT_IN_TYPES[0]);
    expect(importPinsCsv(`pin,signal\n${ids[0]},'+28V_BUS\n${ids[1]},'plain`, ids, {}).pins).toMatchObject({ [ids[0]]: ['+28V_BUS', '', '', '', ''], [ids[1]]: ["'plain", '', '', '', ''] });
  });

  it('in the checks report', () => {
    const p = sampleProject();
    p.devices = p.devices.map((d, i) => (i ? d : { ...d, id: '=ADC' }));
    const report = runChecks(p);
    expect(report.findings.some((f) => f.item.startsWith('=ADC'))).toBe(true);
    safe(checksCsv(report, sortFindings(report, p.dispositions)));
  });
});

const withoutPath = ({ frameId: _f, port: _p, subscriptionId: _s, ...rest }: SoftwareMapping) => rest;

describe('software mapping', () => {
  const device = 'FCC-A';
  const names = [
    '-gain', '+offset', '=x', '@y', ...NASTY, "'quoted", "''twice", "'=x", "''-gain", "'", "''", "'+", '-', ' lead', 'trail ', ' =x', "' =x", ' ', '\ttab', 'a\nb', '\n=x', 'a,b', 'a"b', '"', '""', '-1.27', '1e5', '＝x', '\uFEFF', 'x\r',
  ];
  it('gives back exactly the same names after an export and an import', () => {
    const p = sampleProject();
    const ids = [...new Set(deviceMessages(p, device).flatMap((m) => m.signals.map((s) => s.signal.id)))];
    expect(ids.length).toBeGreaterThan(1);
    // Every name in every column.
    for (let i = 0; i < names.length; i++) {
      const pick = (n: number) => names[(i + n) % names.length];
      const mappings = ids.map((signalId, k) => ({ device, signalId, variable: pick(k * 4), type: pick(k * 4 + 1), requirement: pick(k * 4 + 2), simulation: pick(k * 4 + 3) }));
      const text = mappingsToCsv({ ...p, mappings }, device);
      safe(text);
      // Each gets the path it is for.
      const back = applyCsv({ ...p, mappings: [] }, device, text).mappings;
      expect(back.every((m) => m.frameId !== undefined)).toBe(true);
      expect(back.map(withoutPath)).toEqual(mappings);
    }
  });
  it('still takes a file written by hand or by an earlier version', () => {
    const p = { ...sampleProject(), mappings: [] };
    const id = deviceMessages(p, device)[0].signals[0].signal.id;
    const text = `\uFEFFsignal_id, variable ,type\r\n ${id} , -gain , "float" \r\n`;
    expect(applyCsv(p, device, text).mappings.map(withoutPath)).toEqual([{ device, signalId: id, variable: '-gain', type: 'float', requirement: '' }]);
  });
});
