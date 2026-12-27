import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { exportProblem } from '../../../core/baselines';
import { isFiltered } from '../../../core/delayView';
import { signed } from '../../../core/report/format';
import { reportCsv } from '../../../core/report/reportCsv';
import { buildReport, reportFileName, type ReportInput } from '../../../core/report/reportModel';
import { reportPdf } from '../../../core/report/reportPdf';
import { filterText, NO_FILTER, type ScopeKind } from '../../../core/report/scope';
import { plural } from '../../../core/routing';
import { saveBytes } from '../../lib/saveFile';
import type { SaveResult } from '../../../core/releaseFiles';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { useDelayView } from '../delays/useDelayView';
import { ChipGroup, Panel } from '../ui';
import { UntilChecked } from '../UntilChecked';

/** The whole project, one record, or what the list of receiver delays shows now. */
type Choice = ScopeKind | 'filtered';
const SCOPES: { value: Choice; label: string }[] = [
  { value: 'project', label: 'Whole project' }, { value: 'filtered', label: 'As filtered in the list' }, { value: 'message', label: 'One message' }, { value: 'signal', label: 'One signal' }, { value: 'bus', label: 'One bus' }, { value: 'receiver', label: 'One receiver' },
];
const BREAKDOWNS = [{ value: 'limiting' as const, label: 'Limiting and late paths' }, { value: 'every' as const, label: 'Every path' }];

const recordsOf = (p: Project, kind: Choice): { id: string; name: string }[] => {
  switch (kind) {
    case 'project': case 'filtered': return [];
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
export function ReportPanel({ candidate, onClose }: { candidate?: ReportInput['candidate']; onClose: () => void }) {
  const { project, dirty } = useProject();
  const [kind, setKind] = useState<Choice>('project');
  const [id, setId] = useState('');
  const [view] = useDelayView();
  const [breakdown, setBreakdown] = useState<ReportInput['breakdown']>('limiting');
  const [baseline, setBaseline] = useState('');
  const [compared, setCompared] = useState(true);
  const [projectName, setProjectName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean }>();
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => top.current?.focus(), []);

  const { search, status, estimated } = useDeferredValue(view);
  const name = useDeferredValue(projectName);
  const used = compared && !baseline ? candidate : undefined;
  const input = useMemo<ReportInput>(() => ({
    project, source: baseline ? { kind: 'baseline', label: baseline } : { kind: 'working', unsaved: dirty }, scope: kind === 'project' || kind === 'filtered' ? { kind: 'project' } : { kind, id: id || undefined },
    filter: kind === 'filtered' ? { search, status, estimated } : NO_FILTER, breakdown, candidate: used, projectName: name, now: new Date(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  }), [project, baseline, dirty, kind, id, search, status, estimated, breakdown, used, name]);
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
        {kind === 'filtered' && (
          <p className="secondary" style={{ fontSize: 13 }}>
            {isFiltered(view) ? `Follows the receiver delay list below: ${filterText(view)}. Closed groups still count.` : 'The receiver delay list below has no search or filter, so this is the whole project. Set them there and this follows.'}
          </p>
        )}
        <div className="row" style={{ alignItems: 'flex-end', gap: '12px 16px' }}>
          {kind !== 'project' && kind !== 'filtered' && (
            <label className="field" style={{ flex: '1 1 220px', minWidth: 0 }}>
              <span>{kind[0].toUpperCase() + kind.slice(1)}</span>
              <select value={id} onChange={(e) => setId(e.target.value)}>
                <option value="">Choose a {kind}</option>
                {recordsOf(project, kind).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          )}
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
          <UntilChecked><button type="button" className="btn primary" disabled={!report || busy} onClick={() => void save('pdf')}>Save PDF</button></UntilChecked>
          <UntilChecked><button type="button" className="btn" disabled={!report || busy} onClick={() => void save('csv')}>Save CSV</button></UntilChecked>
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </div>
        {message && <p className={message.bad ? 'callout error' : 'secondary'} role={message.bad ? 'alert' : 'status'}>{message.text}</p>}
      </div>
    </Panel>
  );
}
