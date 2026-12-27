import { basename } from 'node:path';
import { exportProblem } from '../core/baselines';
import { listsOf } from '../core/bindings/data';
import { connectionPlan } from '../core/bindings/plan/build';
import type { Level } from '../core/bindings/resolve';
import { codegenBuses, generateHeader, headerBanner, headerFileName, type StructMode } from '../core/codegen';
import { defaultTemplate, type CodeLanguage } from '../core/codeTemplates';
import { reportCsv as checksCsv, sortFindings } from '../core/dispositions';
import { tryRender } from '../core/jinja';
import { MANIFEST, missingRequired, packageFolder, releaseFiles, withRequired, writeRelease, type ReleaseFile, type Results } from '../core/releaseFiles';
import { reportCsv } from '../core/report/reportCsv';
import { buildReport, reportFileName, type ReportInput } from '../core/report/reportModel';
import { reportPdf } from '../core/report/reportPdf';
import { NO_FILTER } from '../core/report/scope';
import type { ReleaseOptions } from '../core/provenance';
import { requirementsCsv } from '../core/requirements';
import { plural } from '../core/routing';
import { sha256 } from '../core/sha256';
import { checksOf, requirementsOf } from '../core/shared';
import { simulationFiles } from '../core/simulation/files';
import { withBusTypes } from '../core/protocols';
import type { AuditSaid } from '../core/model/governed';
import type { Project } from '../core/model/types';
import type { Output } from './output';
import { busRef, findBaseline, type Opened } from './project';
import { compare, EXIT, Refusal, section, type Classes, type Result } from './result';

/** `generate` and `export`: the files that Code, the reports and Prepare a baseline release make, with the same bytes. */

export const GENERATE_CLASSES: Classes = { 'not-ready': 'failing' };
export const EXPORT_CLASSES: Classes = { skipped: 'failing', 'no-audit': 'failing' };
export const CONNECTIONS_CLASSES: Classes = { 'not-ready': 'failing' };

/** Written: it is in the folder now. Unchanged: it was there already. Made: nothing was to be written. */
interface Made { path: string; state: 'written' | 'unchanged' | 'made' | 'skipped' | 'left out' | 'failed'; sha256: string | null; bytes: number | null; reason: string | null }

const because = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Without an output the file is made all the same, so that what is said about it is true. */
async function put(out: Output | undefined, path: string, make: () => Uint8Array): Promise<Made> {
  try {
    const content = make();
    return { path, state: out ? await out.put(path, content) : 'made', sha256: sha256(content), bytes: content.length, reason: null };
  } catch (e) {
    if (e instanceof Refusal) throw e;
    return { path, state: 'failed', sha256: null, bytes: null, reason: because(e) };
  }
}
const fileLines = (files: Made[]) => files.map((f) => `${f.path}: ${f.state}${f.reason ? `. ${f.reason}` : ''}${f.sha256 ? `, sha256 ${f.sha256}` : ''}`);
const unwritten = (out: Output | undefined) => (out ? [] : ['', 'Nothing was written. Name a folder with --out to write the files.']);

export interface HeaderChoice { buses: string[]; langs: CodeLanguage[]; mode: StructMode; drafts: boolean }

/** The headers of the working copy as Code shows them, whether ready or not. */
function headersOf(p: Project, { langs, mode }: HeaderChoice) {
  return codegenBuses(p).flatMap((bus) => langs.flatMap((lang) => {
    const h = generateHeader(p, bus.name, lang, mode);
    const parts = h.definitions.filter((d) => !d.example);
    // As on Health: a bus with nothing to generate lacks nothing.
    if (!parts.length && !h.problems.length) return [];
    return [{
      bus: bus.name, lang, ready: h.ready, path: headerFileName(bus.name, lang), reasons: h.ready ? [] : [...h.problems, ...parts.filter((d) => d.state !== 'included').map((d) => `${d.title} (${d.frameId}): ${d.notes.join(' ')}`)],
      make: () => {
        const r = tryRender(defaultTemplate(lang).text, { ...h.context });
        if (r.error) throw new Error(r.error);
        return new TextEncoder().encode(headerBanner(h) + r.output);
      },
    }];
  }));
}

/** The headers of a baseline exactly as its release has them. */
const releasedHeaders = (files: ReleaseFile[], { langs }: HeaderChoice) => files.flatMap((f) => {
  const at = f.key.indexOf(':');
  const lang = f.key.slice(0, at) as CodeLanguage;
  return at < 0 || !langs.includes(lang) ? [] : [{ bus: f.key.slice(at + 1), lang, ready: !f.skip, path: f.path.replace(/^headers\//, ''), reasons: f.skip ? [f.skip] : [], make: f.make }];
});

export async function generate(o: Opened, label: string | undefined, choice: HeaderChoice, out: Output | undefined): Promise<Result> {
  if (label !== undefined && choice.drafts) throw new Refusal(EXIT.usage, 'A header of a baseline is made only when it is ready, so --drafts goes with the working copy only.');
  const all = label === undefined ? headersOf(o.project, choice) : releasedHeaders(filesOf(o, label, choice), choice);
  const unknown = choice.buses.filter((b) => !all.some((h) => h.bus === b));
  if (unknown.length) throw new Refusal(EXIT.usage, `There is nothing to generate for ${unknown.join(', ')}. ${all.length ? `There is for ${[...new Set(all.map((h) => h.bus))].join(', ')}.` : 'No bus carries anything that is generated.'}`);
  const headers = [];
  for (const h of all.filter((x) => !choice.buses.length || choice.buses.includes(x.bus)).sort((a, b) => compare(a.path, b.path))) {
    const made: Made = h.ready || choice.drafts ? await put(out, h.path, h.make) : { path: h.path, state: 'skipped', sha256: null, bytes: null, reason: 'Not ready for integration.' };
    const bus = busRef(o.project, h.bus);
    headers.push({ key: `header:${bus.id}/${h.lang}`, bus, language: h.lang, ready: h.ready, reasons: h.reasons, ...made });
  }
  const open = headers.filter((h) => !h.ready);
  return {
    data: { members: choice.mode, headers, summary: { ready: headers.length - open.length, notReady: open.length } },
    text: [
      ...section('Headers', fileLines(headers)), ...section('Not ready for integration', open.flatMap((h) => [h.key, ...h.reasons.map((r) => `  ${r}`)])), ...unwritten(out),
      '', `${plural(headers.length, 'header')}, ${headers.length - open.length} ready.`,
    ],
    counts: { 'not-ready': open.length },
    fault: headers.some((h) => h.state === 'failed'),
  };
}

function filesOf(o: Opened, label: string, options: ReleaseOptions): ReleaseFile[] {
  const b = findBaseline(o, label);
  const problem = exportProblem(b);
  if (problem) throw new Refusal(EXIT.invalid, problem);
  return releaseFiles(b, options.mode, options);
}

/** Files for simulation: of the LRUs that are named, or of the whole system. Those of a baseline are the ones its release has. */
export async function simulation(o: Opened, label: string | undefined, lrus: string[], out: Output | undefined): Promise<Result> {
  const all = label === undefined ? simulationFiles(o.project).map((f) => ({ key: f.key, path: f.name, make: () => new TextEncoder().encode(f.make()) }))
    : filesOf(o, label, { mode: 'values', simulation: true }).filter((f) => /^simulation(-lru)?:/.test(f.key)).map((f) => ({ ...f, path: f.path.replace(/^simulation\//, '') }));
  const wanted = (lrus.length ? [...new Set(lrus)].map((x) => `simulation-lru:${x}`) : ['simulation:system']).map((key) => {
    const f = all.find((x) => x.key === key);
    if (!f) throw new Refusal(EXIT.usage, `There is no LRU "${key.replace('simulation-lru:', '')}". There is ${all.slice(1).map((x) => x.key.replace('simulation-lru:', '')).join(', ') || 'none'}.`);
    return f;
  });
  const files: (Made & { key: string })[] = [];
  for (const f of wanted) files.push({ key: f.key, ...await put(out, f.path, f.make) });
  files.sort((a, b) => compare(a.path, b.path));
  return {
    data: { files, summary: { made: files.filter((f) => f.sha256).length, failed: files.filter((f) => f.state === 'failed').length } },
    text: [...section('Files', fileLines(files)), ...unwritten(out), '', `${plural(files.filter((f) => f.sha256).length, 'file')} made.`],
    counts: {}, fault: files.some((f) => f.state === 'failed'),
  };
}

/** A configuration by its ID, or by the name that only it has. */
function configurationOf(o: Opened, asked: string) {
  const all = listsOf(o.project).configurations;
  const found = all.filter((c) => c.id === asked);
  const named = found.length ? found : all.filter((c) => c.name === asked);
  if (named.length === 1) return named[0];
  const list = (cs: typeof all) => cs.map((c) => `"${c.name}" (${c.id})`).join(', ');
  if (named.length) throw new Refusal(EXIT.usage, `Several configurations are called "${asked}": ${list(named)}. Name one by its ID.`);
  throw new Refusal(EXIT.usage, `There is no configuration "${asked}". ${all.length ? `There is ${list(all)}.` : 'The project has none yet.'}`);
}

/** The connection plan of one configuration, written whether it is ready or not. */
export async function connections(o: Opened, label: string | undefined, asked: string, out: Output, file: string): Promise<Result> {
  if (o.project.integrationNewer !== undefined) throw new Refusal(EXIT.invalid, `${o.folder} has software endpoints, signal bindings and configurations made by a newer version of ICD Workbench, which this one does not read.`);
  const b = label === undefined ? undefined : findBaseline(o, label);
  const problem = b && exportProblem(b);
  if (problem) throw new Refusal(EXIT.invalid, problem);
  const { id } = configurationOf(o, asked);
  const { plan, text } = connectionPlan(o.project, id, b);
  const made = { key: 'connections', ...await put(out, basename(file), () => new TextEncoder().encode(text)) };
  const of = (level: Level, observer?: boolean) => plan.diagnostics.filter((d) => d.level === level && (observer === undefined || !!d.observer === observer))
    .map(({ code, record, frame, port, message }) => ({ code, record, ...(frame === undefined ? {} : { frame }), ...(port === undefined ? {} : { port }), message }));
  const [errors, observerErrors, warnings] = [of('error', false), of('error', true), of('warning')];
  return {
    data: { configuration: plan.configuration, ready: plan.ready, observersReady: plan.observersReady, symbolLists: plan.symbolLists ?? [], errors, observerErrors, warnings, files: [made] },
    text: [
      ...section('Files', fileLines([made])), ...section('Errors', errors.map((e) => `${e.code}: ${e.message}`)),
      ...section('Not recorded', observerErrors.map((e) => `${e.code}: ${e.message}`)),
      ...section('Warnings', warnings.map((e) => `${e.code}: ${e.message}`)),
      ...section('Lists of names', !plan.symbolLists ? ['Symbols are not checked.'] : plan.symbolLists.map((x) => {
        const name = plan.targets.find((t) => t.id === x.target)!.name;
        return x.list ? `${name}: checked against ${x.list.file}, read on ${x.list.read.slice(0, 10)}, ${plural(x.list.names, 'name')}. ${x.wrong!.length ? plural(x.wrong!.length, 'finding') : 'Nothing is wrong'}.` : `${name}: not checked.`;
      })),
      '', `Configuration "${plan.configuration.name}": the connections are ${plan.ready ? 'ready' : `not ready, ${plural(errors.length, 'error')}`}.`,
      ...(plan.observersReady ? [] : ['What the observers record is not ready.']),
    ],
    counts: { 'not-ready': plan.ready ? 0 : 1 },
    fault: made.state === 'failed',
  };
}

/** What the screens export from the working copy, by the key that --without takes. */
function workingFiles(p: Project): { key: string; path: string; make: () => Uint8Array }[] {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const input: ReportInput = { project: p, source: { kind: 'working', unsaved: false }, scope: { kind: 'project' }, filter: NO_FILTER, breakdown: 'limiting', now: new Date(), timeZone: 'UTC' };
  const built = buildReport(input);
  if ('problem' in built) throw new Error(built.problem);
  const { report } = built;
  return [
    { key: 'checks', path: 'icd-checks-report.csv', make: () => { const r = checksOf(p); return bytes(checksCsv(r, sortFindings(r, p.dispositions))); } },
    { key: 'requirements', path: 'generated-requirements.csv', make: () => withBusTypes(p.busTypes, () => bytes(requirementsCsv(p, requirementsOf(p)))) },
    { key: 'latency-pdf', path: reportFileName(input, report, 'pdf'), make: () => reportPdf(report) },
    { key: 'latency-csv', path: reportFileName(input, report, 'csv'), make: () => bytes(reportCsv(report)) },
  ];
}

export async function exportFiles(o: Opened, label: string | undefined, options: ReleaseOptions, without: string[], out: Output | undefined, ask?: () => Promise<AuditSaid>): Promise<Result> {
  let audit: AuditSaid | undefined;
  const known = (keys: string[]) => { const odd = without.filter((k) => !keys.includes(k)); if (odd.length) throw new Refusal(EXIT.usage, `There is no file ${odd.map((k) => `"${k}"`).join(', ')} to leave out. There is ${keys.join(', ')}.`); };
  const files: (Made & { key: string })[] = [];
  let folder: string | null = null;
  // Only of a release that was made under a policy.
  let lacking: ReturnType<typeof missingRequired> | undefined;
  if (label === undefined) {
    const all = workingFiles(o.project);
    known(all.map((f) => f.key));
    for (const f of all) files.push({ key: f.key, ...(without.includes(f.key) ? { path: f.path, state: 'left out', sha256: null, bytes: null, reason: null } : await put(out, f.path, f.make)) });
  } else {
    const b = findBaseline(o, label);
    const required = b.policy?.effective.files;
    const asked = required ? withRequired(options, required) : options;
    const all = filesOf(o, label, asked);
    known(all.map((f) => f.key));
    folder = packageFolder(b);
    await out?.check(folder);
    const put = new Map<string, { state: Made['state']; bytes: number }>();
    const results: Results = await writeRelease(b, all, without, {}, async (path, content) => {
      put.set(path, { state: out ? await out.put(`${folder}/${path}`, content) : 'made', bytes: content.length });
      return { outcome: 'saved' };
    }, () => {}, asked, ask && (async () => (audit = await ask())));
    for (const { key, path } of [...all, { key: MANIFEST, path: MANIFEST }]) {
      const r = results[key];
      const at = put.get(path);
      files.push({ key, path, state: !r ? 'left out' : 'sum' in r ? at!.state : r.state === 'skipped' ? 'skipped' : 'failed', sha256: r && 'sum' in r ? r.sum : null, bytes: r && 'sum' in r ? at!.bytes : null, reason: r && 'why' in r ? r.why : null });
    }
    if (required) {
      lacking = missingRequired(all, required, (f) => {
        const r = results[f.key];
        return r && 'sum' in r ? undefined : !r ? 'It was left out.' : r.why;
      });
    }
  }
  files.sort((a, b) => compare(a.path, b.path));
  const none = audit && 'missing' in audit ? audit : undefined;
  // What it recorded of the release is in the manifest, as who checked it.
  const mark = audit && 'number' in audit ? { project: audit.project, number: audit.number, sum: audit.sum, read: audit.read } : audit;
  const count = (state: Made['state']) => files.filter((f) => f.state === state).length;
  return {
    data: { folder, files, ...(ask ? { audit: mark ?? null } : {}), ...(lacking ? { complete: !lacking.length, missing: lacking.map(({ key, item, text }) => ({ key, item, text })) } : {}), summary: { made: files.filter((f) => f.sha256).length, skipped: count('skipped'), leftOut: count('left out'), failed: count('failed') } },
    text: [...section(folder ? `Files in ${folder}` : 'Files', fileLines(files)), ...section('Audit history', !audit ? [] : 'missing' in audit ? [['The number is missing, and the manifest says so.', audit.missing, audit.detail].filter(Boolean).join(' ')] : [`The manifest holds event ${audit.number}, sum ${audit.sum}. Keep the files outside the database.`]), ...section('The package is not complete. The release policy asks for', (lacking ?? []).flatMap((m) => [m.key, `  ${m.item}: ${m.text}`])), ...unwritten(out), '', `${plural(files.filter((f) => f.sha256).length, 'file')} made, ${count('skipped')} skipped, ${count('left out')} left out, ${count('failed')} failed.`],
    counts: { skipped: count('skipped'), 'no-audit': none ? 1 : 0 },
    fault: count('failed') > 0,
    incomplete: !!lacking?.length,
  };
}
