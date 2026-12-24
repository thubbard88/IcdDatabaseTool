import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { exportProblem } from '../../lib/baselines';
import { signed } from '../../lib/report/format';
import { reportCsv } from '../../lib/report/reportCsv';
import { buildReport, reportFileName, type ReportInput } from '../../lib/report/reportModel';
import { reportPdf } from '../../lib/report/reportPdf';
import { RESULT_LABEL, type ResultFilter, type ScopeKind } from '../../lib/report/scope';
import { plural } from '../../lib/routing';
import { saveBytes, type SaveResult } from '../../lib/saveFile';
import { useProject } from '../../model/store';
import type { Project } from '../../model/types';
import { ChipGroup, Panel } from '../ui';

const SCOPES: { value: ScopeKind; label: string }[] = [
  { value: 'project', label: 'Whole project' }, { value: 'message', label: 'One message' }, { value: 'signal', label: 'One signal' }, { value: 'bus', label: 'One bus' }, { value: 'receiver', label: 'One receiver' },
];
const BREAKDOWNS = [{ value: 'limiting' as const, label: 'Limiting and late paths' }, { value: 'every' as const, label: 'Every path' }];
const RESULTS = Object.keys(RESULT_LABEL) as ResultFilter[];

const recordsOf = (p: Project, kind: ScopeKind): { id: string; name: string }[] => {
  switch (kind) {
    case 'project': return [];
    case 'message': return p.messages.map((m) => ({ id: m.id, name: `${m.name} (${m.id})` }));
    case 'signal': return p.signals.map((s) => ({ id: s.id, name: `${s.name} (${s.id})` }));
    case 'bus': return p.buses.map((b) => ({ id: b.name, name: b.name }));
    case 'receiver': return p.devices.map((d) => ({ id: d.id, name: d.id }));
  }
};

const said = (r: SaveResult, name: string): { text: string; bad?: boolean } => {
  switch (r.outcome) {
    case 'saved': return { text: `Saved ${name}.` };
    case 'started': return { text: `Handed ${name} to the browser as a download.` };
    case 'cancelled': return { text: `${name} was not saved, because you cancelled.` };
    case 'failed': return { text: `${name} was not saved. ${r.message} Choose another folder or name and try again.`, bad: true };
  }
};

/**
 * Chooses what a latency report covers, shows what will be in it and saves it.
 * Everything here is local state: nothing in the project changes, whatever
 * becomes of the file. What is shown and what is saved are the same report.
 */
export function ReportPanel({ candidate, busOnlyShown, onClose }: { candidate?: ReportInput['candidate']; busOnlyShown: boolean; onClose: () => void }) {
  const { project, dirty } = useProject();
  const [kind, setKind] = useState<ScopeKind>('project');
  const [id, setId] = useState('');
  const [text, setText] = useState('');
  const [result, setResult] = useState<ResultFilter>('all');
  const [breakdown, setBreakdown] = useState<ReportInput['breakdown']>('limiting');
  const [baseline, setBaseline] = useState('');
  const [compared, setCompared] = useState(true);
  const [projectName, setProjectName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean }>();
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => top.current?.focus(), []);

  const search = useDeferredValue(text);
  const name = useDeferredValue(projectName);
  const used = compared && !baseline ? candidate : undefined;
  const input = useMemo<ReportInput>(() => ({
    project, source: baseline ? { kind: 'baseline', label: baseline } : { kind: 'working', unsaved: dirty }, scope: kind === 'project' ? { kind } : { kind, id: id || undefined },
    filter: { text: search, result }, breakdown, candidate: used, projectName: name, busOnlyShown, now: new Date(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  }), [project, baseline, dirty, kind, id, search, result, breakdown, used, name, busOnlyShown]);
  const built = useMemo(() => buildReport(input), [input]);
  const report = 'report' in built ? built.report : undefined;
  const releases = useMemo(() => project.baselines.map((b) => ({ label: b.label, problem: exportProblem(b) })), [project.baselines]);

  const save = async (extension: 'pdf' | 'csv') => {
    if (!report || busy) return;
    const file = reportFileName(input, report, extension);
    setBusy(true);
    setMessage(undefined);
    try {
      const bytes = extension === 'pdf' ? reportPdf(report) : new TextEncoder().encode(reportCsv(report));
      setMessage(said(await saveBytes(file, bytes, extension === 'pdf' ? 'application/pdf' : 'text/csv'), file));
    } catch (e) {
      setMessage({ text: `The report could not be made. ${e instanceof Error ? e.message : String(e)}`, bad: true });
    } finally {
      setBusy(false);
    }
  };

  const t = report?.tally;
  return (
    <Panel title="Latency report" note="Nothing in the project changes">
      <div className="stack" ref={top} tabIndex={-1} role="group" aria-label="Latency report">
        <ChipGroup label="What the report covers" options={SCOPES} value={kind} onChange={(k) => { setKind(k); setId(''); }} />
        <div className="row" style={{ alignItems: 'flex-end', gap: '12px 16px' }}>
          {kind !== 'project' && (
            <label className="field" style={{ flex: '1 1 220px', minWidth: 0 }}>
              <span>{kind[0].toUpperCase() + kind.slice(1)}</span>
              <select value={id} onChange={(e) => setId(e.target.value)}>
                <option value="">Choose a {kind}</option>
                {recordsOf(project, kind).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          )}
          <label className="field" style={{ flex: '1 1 200px', minWidth: 0 }}>
            <span>Only paths that contain</span>
            <input type="search" value={text} placeholder="Signal, message, LRU, bus or frame" onChange={(e) => setText(e.target.value)} />
          </label>
          <label className="field">
            <span>Result</span>
            <select value={result} onChange={(e) => setResult(e.target.value as ResultFilter)}>{RESULTS.map((x) => <option key={x} value={x}>{RESULT_LABEL[x]}</option>)}</select>
          </label>
          <label className="field" style={{ minWidth: 0 }}>
            <span>Version</span>
            <select value={baseline} onChange={(e) => setBaseline(e.target.value)}>
              <option value="">Working copy{dirty ? ', not saved' : ''}</option>
              {releases.map((b) => <option key={b.label} value={b.label} disabled={!!b.problem}>Baseline {b.label}{b.problem ? ' (no usable copy)' : ''}</option>)}
            </select>
          </label>
          <label className="field" style={{ flex: '1 1 180px', minWidth: 0 }}>
            <span>Project name to print, optional</span>
            <input value={projectName} onChange={(e) => setProjectName(e.target.value)} />
          </label>
        </div>
        <ChipGroup label="Paths to explain step by step" options={BREAKDOWNS} value={breakdown} onChange={setBreakdown} />
        {candidate
          ? <label className="row"><input type="checkbox" checked={compared && !baseline} disabled={!!baseline} onChange={(e) => setCompared(e.target.checked)} /> Compare with the candidate on this screen{baseline ? '. Only the working copy can be compared.' : ''}</label>
          : <p className="muted" style={{ fontSize: 13 }}>To add a comparison, enter trial values under Candidate below.</p>}

        <div aria-live="polite" className="stack">
          {'problem' in built && <p className="callout warn">{built.problem}</p>}
          {report && t && (
            <>
              <p className={{ bad: 'error', open: 'warn', good: 'ok' }[report.tone]}><strong>{report.headline}</strong></p>
              <p className="secondary" style={{ fontSize: 13 }}>
                {`Included: ${plural(t.paths, 'path')} for ${plural(t.signals, 'signal')}. Left out: ${report.excluded} of ${plural(report.total, 'path')}. Subscriptions without a modelled path: ${report.subscriptions.uncovered}.`} {report.evidence}
              </p>
              {report.notices.map((n) => <p key={n} className="callout warn">{n}</p>)}
            </>
          )}
        </div>
        {report && report.receivers.length > 0 && (
          <div className="scroll-x" tabIndex={0} role="region" aria-label="Receivers in the report">
            <table className="t" style={{ minWidth: 560 }}>
              <thead><tr><th scope="col">Receiver</th><th scope="col">Paths</th><th scope="col">Over limit</th><th scope="col">Incomplete</th><th scope="col">Overloaded</th><th scope="col">Not modelled</th><th scope="col">Smallest margin</th>{report.comparison && <th scope="col">With candidate</th>}</tr></thead>
              <tbody>
                {report.receivers.map((r) => (
                  <tr key={r.receiver}>
                    <th scope="row">{r.receiver}</th><td>{r.tally.paths}</td><td>{r.tally.over}</td><td>{r.tally.incomplete}</td><td>{r.tally.overloaded}</td><td>{r.uncovered}</td>
                    <td className="mono">{r.minMarginMs === undefined ? 'None finite' : `${signed(r.minMarginMs)} ms`}</td>
                    {report.comparison && <td className="mono">{r.candidate?.minMarginMs === undefined ? 'None finite' : `${signed(r.candidate.minMarginMs)} ms`}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {report && <p className="muted" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>File name: <span className="mono">{reportFileName(input, report, 'pdf')}</span>. The CSV has one row for each path.</p>}
        <div className="row">
          <button type="button" className="btn primary" disabled={!report || busy} onClick={() => void save('pdf')}>Save PDF</button>
          <button type="button" className="btn" disabled={!report || busy} onClick={() => void save('csv')}>Save CSV</button>
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </div>
        {message && <p className={message.bad ? 'callout error' : 'secondary'} role={message.bad ? 'alert' : 'status'}>{message.text}</p>}
      </div>
    </Panel>
  );
}
