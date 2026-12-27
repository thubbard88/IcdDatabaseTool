import { keptDesign } from './stored/records';
import { emptyProject } from './model/empty';
import type { Baseline, Project } from './model/types';
import { baselineProject, exportProblem, identityRows, inFileName, pinCsv, pinFileName, policyRows } from './released';
import { busNamespace, codegenBuses, generateHeader, headerFileName, type StructMode } from './codegen';
import { defaultTemplate, type CodeLanguage } from './codeTemplates';
import { DEFAULT_CODEC } from './codec/cCodec';
import { filesFor, type CodecChoice, type CodecLanguage } from './codec/codecFiles';
import { hasWireFrames } from './codec/wireFrames';
import { hasDissector } from './codec/wireshark';
import { auditRows } from './auditMark';
import { toCsv } from './csv';
import type { AuditSaid } from './model/governed';
import { tryRender } from './jinja';
import { withBusTypes } from './protocols';
import type { FileKind } from './releasePolicy';
import { reportCsv } from './report/reportCsv';
import { buildReport, reportFileName, type ReportInput } from './report/reportModel';
import { reportPdf } from './report/reportPdf';
import { NO_FILTER } from './report/scope';
import { madeWith, provenanceRows, type ReleaseOptions } from './provenance';
import { projectRequirements, requirementsCsv } from './requirements';
import { busByName, deviceById, plural } from './routing';
import { workingRevisionsInUse } from './instances/decisions';
import { usesInstances } from './instances/shown';
import { definitionRevision, interfaceRevision } from './instances/values';
import { refTo } from './stored/names';
import { sha256 } from './sha256';
import { simulationFiles } from './simulation/files';
import { simulinkFiles, whyNotReady } from './simulink/files';

/** What became of one file that was to be saved. `started`: in a browser the download has only been handed over, and where it went, or whether it was refused, is not known here. */
export type SaveResult = { outcome: 'saved' | 'cancelled' | 'started' } | { outcome: 'failed'; message: string };

/**
 * The files of a release. All of them are made from the baseline alone, never from the working copy, and carry its label,
 * revision and checksum. The same baseline always gives the same bytes, so what failed can be made again later.
 */

export interface ReleaseFile {
  key: string;
  /** What a release policy calls it. */
  kind: FileKind;
  /** The permanent ID of the bus or LRU that it is of. `key` and `path` have the name, which can change. */
  about?: string;
  /** Below the folder of the package. */
  path: string;
  title: string;
  type: string;
  /** Why it is not made. */
  skip?: string;
  make: () => Uint8Array;
}

export const MANIFEST = 'release-manifest.csv';
export const packageFolder = (b: Pick<Baseline, 'label' | 'revision'>) => `icd-release-${inFileName(b.label)}-${inFileName(b.revision ?? '')}`;

const bytes = (text: string) => new TextEncoder().encode(text);
const once = <T>(work: () => T) => { let had: { is: T } | undefined; return () => (had ??= { is: work() }).is; };

/** Files that a release has only when they are asked for. */
export interface AlsoMake {
  /** Wire codecs, made in this way. */
  codecs?: CodecChoice;
  /** MATLAB files for Simulink. */
  simulink?: boolean;
  /** Files for simulation, SIL and HIL: the whole system, and each LRU. */
  simulation?: boolean;
}

/** The options with every kind of `files` asked for that has to be, so that a release can give what its policy asks for. */
export function withRequired(options: ReleaseOptions, files: readonly FileKind[]): ReleaseOptions {
  const [c, python, wireshark] = (['c-codecs', 'python-codecs', 'wireshark'] as const).map((k) => files.includes(k));
  return {
    ...options,
    ...(c || python || wireshark ? { codecs: { ...DEFAULT_CODEC, ...options.codecs, ...(python ? { python } : {}), ...(wireshark ? { wireshark } : {}) } } : {}),
    ...(files.includes('simulink') ? { simulink: true } : {}), ...(files.includes('simulation') ? { simulation: true } : {}),
  };
}

/**
 * What a package lacks of the kinds that are asked for, under the keys of core/releaseEvaluation.ts. `lacking` says why a
 * file is not in it, or nothing where it is. One entry for each key: the files of one kind for one bus go together.
 */
export function missingRequired(files: ReleaseFile[], required: readonly FileKind[], lacking: (f: ReleaseFile) => string | undefined): { key: string; item: string; text: string; path: string }[] {
  const found = new Map<string, { key: string; item: string; text: string; path: string }>();
  for (const f of files) {
    const text = required.includes(f.kind) ? lacking(f) : undefined;
    const key = `files:${f.kind}${f.about === undefined ? '' : `:{${refTo(f.about)}}`}`;
    if (text !== undefined && !found.has(key)) found.set(key, { key, item: f.title, text, path: f.path });
  }
  return [...found.values()];
}

const CODEC_KIND: Record<CodecLanguage, FileKind> = { c: 'c-codecs', python: 'python-codecs', wireshark: 'wireshark' };

export function releaseFiles(b: Baseline, mode: StructMode, { codecs, simulink, simulation }: AlsoMake = {}): ReleaseFile[] {
  // With nothing else in it, nothing of the working copy can get into a file. Being superseded later changes no file either.
  const of: Baseline = { ...b, state: 'Released' };
  const whole: Project = { ...emptyProject(), baseline: b.label, baselines: [of] };
  const p = baselineProject(whole, of);
  if (!p) return [];
  const csv = 'text/csv';
  const idOfBus = (name: string) => busByName(p, name)?.id ?? name;
  const idOfLru = (name: string) => deviceById(p, name)?.uid ?? name;
  const input: ReportInput = {
    project: whole, source: { kind: 'baseline', label: b.label }, scope: { kind: 'project' }, filter: NO_FILTER, breakdown: 'limiting', now: new Date(b.date ?? 0), timeZone: 'UTC',
  };
  const report = once(() => { const r = buildReport(input); if ('problem' in r) throw new Error(r.problem); return r.report; });
  const reportName = (extension: 'pdf' | 'csv') => reportFileName(input, { snapshot: { checksum: b.checksum ?? '' } }, extension);
  const source = `baseline ${b.id ?? b.label}, revision ${b.revision}, checksum ${b.checksum}`;
  const codec = (bus: string, language: CodecLanguage, { outOfRange, label }: CodecChoice): ReleaseFile[] => {
    const c = filesFor(p, bus, language, { outOfRange, label }, source);
    const why = [...c.wire.problems, ...c.wire.refused.map((r) => `${r.title}: ${r.reasons.join(' ')}`)];
    if (!c.files.length && !why.length) return [];
    // Without any frame there are no files, but what was asked for and not made still has to be seen.
    const files = c.files.length ? c.files : [{ name: `icd_${busNamespace(bus)}_${{ c: 'codec.c', python: 'codec.py', wireshark: 'wireshark.lua' }[language]}`, title: `${{ c: 'Wire codec', python: 'Python codec', wireshark: 'Wireshark dissector' }[language]}, ${bus}`, type: 'text/plain', text: '' }];
    const [kind, about] = [CODEC_KIND[language], idOfBus(bus)];
    const skip = c.ready ? {} : { skip: `Not ready for integration. ${why.slice(0, 3).join(' ')}${why.length > 3 ? ` And ${why.length - 3} more, see Code.` : ''}` };
    return files.map((f) => ({ key: `codec:${f.name}`, kind, about, path: `codecs/${f.name}`, title: f.title, type: f.type, ...skip, make: () => bytes(f.text) }));
  };
  const header = (bus: string, lang: CodeLanguage): ReleaseFile | undefined => {
    const h = generateHeader(p, bus, lang, mode, { source });
    const parts = h.definitions.filter((d) => !d.example);
    // As on Health: a bus with nothing to generate lacks nothing.
    if (!parts.length && !h.problems.length) return undefined;
    const wrong = parts.filter((d) => d.state !== 'included');
    const why = [...h.problems, ...wrong.slice(0, 3).map((d) => `${d.title}: ${d.notes.join(' ')}`), ...(wrong.length > 3 ? [`And ${wrong.length - 3} more, see Code.`] : [])];
    return {
      key: `${lang}:${bus}`, kind: lang === 'c' ? 'c-headers' : 'cpp-headers', about: idOfBus(bus), path: `headers/${headerFileName(bus, lang)}`, title: `${lang === 'c' ? 'C' : 'C++'} header, ${bus}`, type: 'text/plain',
      ...(h.ready ? {} : { skip: `Not ready for integration. ${why.join(' ')}`.trim() }),
      make: () => {
        const r = tryRender(defaultTemplate(lang).text, { ...h.context });
        if (r.error) throw new Error(r.error);
        return bytes(r.output);
      },
    };
  };
  return withBusTypes(p.busTypes, () => [
    { key: 'pins', kind: 'pins', path: pinFileName(b.label), title: 'Pin lists', type: csv, make: () => bytes(pinCsv(b)) },
    { key: 'requirements', kind: 'requirements', path: `generated-requirements-${inFileName(b.label)}.csv`, title: 'Generated requirements', type: csv, make: () => withBusTypes(p.busTypes, () => bytes(requirementsCsv(p, projectRequirements(p), identityRows(b)))) },
    { key: 'latency-pdf', kind: 'latency', path: reportName('pdf'), title: 'Latency report, PDF', type: 'application/pdf', make: () => reportPdf(report()) },
    { key: 'latency-csv', kind: 'latency', path: reportName('csv'), title: 'Latency report, CSV', type: csv, make: () => bytes(reportCsv(report())) },
    ...codegenBuses(p).flatMap((bus) => (['c', 'cpp'] as const).flatMap((lang) => header(bus.name, lang) ?? [])),
    ...(codecs ? codegenBuses(p).filter(hasWireFrames).flatMap((bus) => [
      ...codec(bus.name, 'c', codecs), ...(codecs.python ? codec(bus.name, 'python', codecs) : []), ...(codecs.wireshark && hasDissector(bus) ? codec(bus.name, 'wireshark', codecs) : []),
    ]) : []),
    ...(simulation ? simulationFiles(p, of) : []).map((f): ReleaseFile => ({ key: f.key, kind: 'simulation', ...(f.lru === undefined ? {} : { about: idOfLru(f.lru) }), path: `simulation/${f.name}`, title: f.title, type: 'application/json', make: () => bytes(f.make()) })),
    ...(simulink ? simulinkFiles(p, of) : []).map((f): ReleaseFile => ({
      key: f.key, kind: 'simulink', about: f.kind === 'bus' ? idOfBus(f.of) : idOfLru(f.of), path: `simulink/${f.name}.m`, title: f.title, type: 'text/plain', ...(f.ready ? {} : { skip: whyNotReady(f) }),
      make: () => { if (!f.make) throw new Error(whyNotReady(f)); return bytes(f.make()); },
    })),
  ]);
}

export type FileResult =
  /** In the folder. */
  | { state: 'written'; sum: string }
  /** Given to the browser as a download. Whether it was stored is not known. */
  | { state: 'handed'; sum: string }
  | { state: 'skipped' | 'failed'; why: string };
export type Results = Record<string, FileResult>;

const there = (r: FileResult | undefined): r is Extract<FileResult, { sum: string }> => r?.state === 'written' || r?.state === 'handed';

/** The working revisions that a release uses. It holds an exact copy of them, so this only warns. */
function workingRows(b: Baseline): string[][] {
  const d = b.snapshot && keptDesign(b.snapshot);
  if (!d || !usesInstances(d)) return [];
  return workingRevisionsInUse(d).revisions.map((id) => { const r = (interfaceRevision(d, id) ?? definitionRevision(d, id))!; return ['# Warning', `Uses the working revision ${r.name} ${r.label}`, id]; });
}

/** What was released with what checksum, and what made it. The same choice of files gives the same text, but for the audit history of a governed project. */
function manifest(b: Baseline, files: ReleaseFile[], off: string[], results: Results, options: ReleaseOptions, audit?: AuditSaid): Uint8Array {
  const skipped = files.filter((f) => !off.includes(f.key) && !there(results[f.key])).length;
  return bytes(toCsv([
    ...identityRows(b), ...policyRows(b, audit && !('missing' in audit) ? audit.release : undefined), ...workingRows(b), ...provenanceRows(madeWith(options), skipped), ...(audit ? auditRows(audit) : []), ['file', 'result', 'sha256', 'reason'],
    ...files.map((f) => {
      const r = results[f.key];
      if (off.includes(f.key)) return [f.path, 'left out', '', 'Not selected'];
      return there(r) ? [f.path, 'included', r.sum, ''] : [f.path, 'skipped', '', r && 'why' in r ? r.why : ''];
    }),
  ]));
}

/**
 * Writes the files that are wanted and not there yet, one after the other, and says after each how it went. A file that
 * fails holds up none of the others, except the list of all of them: that is only written once nothing has failed.
 * `audit` is for a release of a governed project. It is asked right before the list is made, each time, and never fails.
 */
export async function writeRelease(
  b: Baseline, files: ReleaseFile[], off: string[], before: Results, write: (path: string, content: Uint8Array, type: string) => Promise<SaveResult>, tell: (r: Results) => void,
  options: ReleaseOptions, audit?: () => Promise<AuditSaid>,
): Promise<Results> {
  let results = { ...before };
  const put = (key: string, r: FileResult) => { results = { ...results, [key]: r }; tell(results); };
  const save = async (key: string, path: string, type: string, make: () => Uint8Array) => {
    try {
      const altered = exportProblem(b);
      if (altered) return put(key, { state: 'failed', why: altered });
      const content = make();
      const r = await write(path, content, type);
      if (r.outcome === 'saved' || r.outcome === 'started') return put(key, { state: r.outcome === 'saved' ? 'written' : 'handed', sum: sha256(content) });
      put(key, { state: 'failed', why: r.outcome === 'failed' ? r.message : 'It was cancelled.' });
    } catch (e) {
      put(key, { state: 'failed', why: e instanceof Error ? e.message : String(e) });
    }
  };
  const wanted = files.filter((f) => !off.includes(f.key));
  for (const f of wanted) {
    if (there(results[f.key])) continue;
    if (f.skip) put(f.key, { state: 'skipped', why: f.skip });
    else await save(f.key, f.path, f.type, f.make);
  }
  if (there(results[MANIFEST]) || !wanted.length) return results;
  if (wanted.some((f) => results[f.key]?.state === 'failed')) put(MANIFEST, { state: 'skipped', why: 'It is written last, once no other file fails.' });
  else {
    const said = await audit?.();
    await save(MANIFEST, MANIFEST, 'text/csv', () => manifest(b, files, off, results, options, said));
  }
  return results;
}

export interface Outcome { tone: 'ok' | 'warn' | 'error'; text: string; /** Something failed, so it can be tried again. */ failed: number }

/** What may be said about the package as a whole. It is complete only when everything asked for is in the folder, `lacking` of the release policy too. */
export function outcomeOf(files: ReleaseFile[], off: string[], results: Results, lacking = false): Outcome {
  const wanted = [...files.filter((f) => !off.includes(f.key)).map((f) => f.key), MANIFEST];
  const count = (state: FileResult['state']) => wanted.filter((k) => results[k]?.state === state).length;
  const [written, handed, skipped, failed] = (['written', 'handed', 'skipped', 'failed'] as const).map(count);
  const tally = [written && `${written} written`, handed && `${handed} handed to the browser`, skipped && `${skipped} skipped`, failed && `${failed} failed`].filter(Boolean).join(', ');
  if (failed) return { tone: 'error', text: `The package is not complete: ${tally}.`, failed };
  if (lacking || skipped || written + handed < wanted.length) return { tone: 'warn', text: `The package is not complete: ${tally}.`, failed };
  if (handed) return { tone: 'warn', text: `${plural(handed, 'file')} handed to the browser as downloads. Whether each was stored cannot be seen from here.`, failed };
  return { tone: 'ok', text: `The package is complete: ${plural(written, 'file')} written.`, failed };
}
