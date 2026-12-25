import { type FileSet } from '../src/storage/jsonFiles';
import { named } from '../src/storage/names';
import { approvalStates } from '../src/webview/lib/approvals';
import { baselineDesign, exportProblem, pinCsv } from '../src/webview/lib/baselines';
import { busBounds } from '../src/webview/lib/busBound';
import { busLoad } from '../src/webview/lib/busLoad';
import { compareDesigns, designAt, groupChanges, pendingItems, showValue, type ChangedItem } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader, headerBanner, headerFileName } from '../src/webview/lib/codegen';
import { defaultTemplate } from '../src/webview/lib/codeTemplates';
import { historyProblems, identityOf } from '../src/webview/lib/commits';
import { sortFindings, reportCsv as checksCsv } from '../src/webview/lib/dispositions';
import { receiverDelays } from '../src/webview/lib/endToEndDelay';
import { flowsOf } from '../src/webview/lib/flows';
import { impactOf } from '../src/webview/lib/impact';
import { renderTemplate } from '../src/webview/lib/jinja';
import { standingOf, standingText } from '../src/webview/lib/people';
import { withBusTypes } from '../src/webview/lib/protocols';
import { reportCsv } from '../src/webview/lib/report/reportCsv';
import { buildReport } from '../src/webview/lib/report/reportModel';
import { projectRequirements, requirementsCsv } from '../src/webview/lib/requirements';
import { routingIssues } from '../src/webview/lib/routing';
import { mappingsToCsv } from '../src/webview/lib/softwareCsv';
import { timingPaths } from '../src/webview/lib/timing';
import { topology } from '../src/webview/lib/topology';
import type { Project } from '../src/webview/model/types';
import { inputFor } from './reportFixture';
import { fromFiles } from './present';

/** ARINC 429 words were called labels, though two words can have one label (#274). Recorded answers are put in the words of today. */
export const inWords = (text: string) => text.replace(/\b(\d+) label(s?)(?=, 32 bits each|"|\\")/g, '$1 word$2').replaceAll('Hz by label', 'Hz by word');

/**
 * What the program says about a folder in format 1, where devices and buses were referred to by name.
 * fixtures/format1/<name>.answers.json was recorded with this function from the last version that wrote that format,
 * so it holds answers in which permanent IDs had no part.
 */

export const openFormat1 = (files: FileSet): Project => named(fromFiles(files));

const lines = (text: string) => text.split('\n');
/** A device, one of its ports or a bus without what it did not have in format 1. */
const bare = (x: object): object => {
  if ('bus' in x && 'id' in x && /^P\d+$/.test(String(x.id))) { const { id: _port, ...port } = x; return port; }
  if (!('uid' in x) && !('protocol' in x && 'settings' in x)) return x;
  const { uid: _uid, code: _code, ...rest } = x as { uid?: string; code?: string };
  return rest;
};
/** Keys sorted: the order in which an object got its fields is no answer. */
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (k, x: unknown) =>
  // A result points back at its path, which is listed itself.
  k === 'path' && !Array.isArray(x) ? undefined : typeof x === 'number' && !Number.isFinite(x) ? String(x)
    : x instanceof Map ? [...x] : x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(bare(x)).sort(([a], [b]) => (a < b ? -1 : 1))) : x) ?? 'null');

/** A whole device or bus that came or went, without its permanent ID and code. */
const asThen = (v: unknown): unknown => {
  if (typeof v !== 'object' || v === null) return v;
  const { code: _code, name, ...rest } = v as { id?: string; code?: string; name?: string };
  return /^ICD-DEV-\d+$/.test(rest.id ?? '') ? { ...rest, id: name } : /^ICD-BUS-/.test(rest.id ?? '') ? bare({ uid: '', ...v }) : v;
};

/** Answers with the keys sorted in each text that shows a whole record: their order is no answer, and form 4 does not keep it. */
export const sameOrder = (answers: unknown): unknown => JSON.parse(JSON.stringify(answers), (_k, v: unknown) => (
  // A role that was taken away is no role, whether an empty text or nothing was stored for it.
  Array.isArray(v) && v.length === 2 && (v[0] === 'P' || v[0] === 'S') && v[1] === '(blank)' ? [v[0], ''] : typeof v === 'string' && v.startsWith('{\n') ? JSON.stringify(sortedKeys(JSON.parse(v)), null, 1) : v));
const sortedKeys = (v: unknown): unknown => (Array.isArray(v) ? v.map(sortedKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.entries('ports' in v || 'bus' in v ? bare(v) : v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sortedKeys(x)])) : v);

/** What the Changes screen shows of an item. IDs of the records themselves are left out: that they became permanent is the change. */
const shown = (items: ChangedItem[]) => items.map((i) => [i.collection, i.name, i.kind, i.rows.map((r) => [showValue(asThen(r.before)), showValue(asThen(r.after))])]);

/** A device as every screen reads it. */
const device = ({ id, title, typeId, ports, supplier, hardwarePart, softwarePart, assuranceLevel, power, sampling, diagram }: Project['devices'][number]) =>
  ({ id, title, typeId, ports, supplier, hardwarePart, softwarePart, assuranceLevel, power, sampling, diagram });
const bus = ({ name, id, protocol, kind, bitRate, loadLimitPct, settings, draft, color, fill, diagram }: Project['buses'][number]) =>
  ({ name, id, protocol, kind, bitRate, loadLimitPct, settings, draft, color, fill, diagram });

export function formatAnswers(p: Project): Record<string, unknown> {
  const report = runChecks(p);
  const sorted = sortFindings(report, p.dispositions);
  const headers = (q: Project, name: string) => (['c', 'cpp'] as const).flatMap((lang) => (['values', 'raw'] as const).map((mode) => {
    const h = generateHeader(q, name, lang, mode);
    return [lang, mode, headerFileName(name, lang), lines(headerBanner(h) + renderTemplate(defaultTemplate(lang).text, { ...h.context }))];
  }));
  const latency = buildReport(inputFor(p, { breakdown: 'every' }));
  const paths = timingPaths(p);
  // What the screens show, although the changes are of the records of format 4.
  const pending = pendingItems(p);
  return plain(withBusTypes(p.busTypes, () => ({
    design: {
      signals: p.signals, subsystems: p.subsystems, messages: p.messages, devices: p.devices.map(device), buses: p.buses.map(bus), realizations: p.realizations, roles: p.roles,
      mappings: p.mappings, discreteLinks: p.discreteLinks, connectors: p.connectors, samplingMethods: p.samplingMethods, deviceTypes: p.deviceTypes, busTypes: p.busTypes,
    },
    checks: { ...report, open: sorted.open.map((f) => f.id), accepted: sorted.accepted, stale: sorted.stale, resolved: sorted.resolved, csv: lines(checksCsv(report, sorted)) },
    routing: routingIssues(p),
    loads: p.buses.map((b) => [b.name, busLoad(p, b)]),
    bounds: p.buses.map((b) => [b.name, busBounds(p, b)]),
    delays: { paths, receivers: receiverDelays(paths) },
    // The checksum of a working copy covers the form it is stored in, so it is not an answer about the design.
    latency: 'problem' in latency ? latency : lines(reportCsv(latency.report)).map((l) => l.replace(/[0-9a-f]{64}/g, '(checksum)').replace(/\d+ items changed/, `${pending.length} records changed`)),
    requirements: lines(requirementsCsv(p, projectRequirements(p))),
    headers: p.buses.map((b) => [b.name, headers(p, b.name)]),
    software: p.devices.map((d) => [d.id, lines(mappingsToCsv(p, d.id))]),
    flows: flowsOf(p),
    topology: topology(p),
    pending: shown(pending),
    impact: impactOf(p, pending),
    history: { problems: historyProblems(p), commits: p.history.map((h) => [h.rev, identityOf(h), h.changes && shown(groupChanges(p.committed, p, h.changes, undefined, h.format ?? 1))]), steps: p.history.slice(1).map((h, i) => {
      const [from, to] = [designAt(p, identityOf(h)), designAt(p, identityOf(p.history[i]))];
      return from && to ? shown(compareDesigns(from, to)) : null;
    }) },
    approvals: approvalStates(p),
    baselines: p.baselines.map((b) => {
      const was = baselineDesign(p, b.label);
      const old = buildReport(inputFor(p, { source: { kind: 'baseline', label: b.label } }));
      return { b, problem: exportProblem(b), pins: b.snapshot && lines(pinCsv(b)), against: was && shown(compareDesigns(was, p)), latency: 'problem' in old ? old : lines(reportCsv(old.report)) };
    }),
    names: Object.keys(p.lastChanged ?? {}).length ? { devices: p.devices.map((d) => [d.id, standingText(standingOf(p, p, ['devices', d.uid ?? d.id]))]), signals: p.signals.map((s) => [s.id, standingText(standingOf(p, p, ['signals', s.id]))]),
      buses: p.buses.map((b) => [b.id, standingText(standingOf(p, p, ['buses', b.id]))]) } : null,
  }))) as Record<string, unknown>;
}
