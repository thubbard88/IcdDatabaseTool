import { saveFile } from '../lib/saveFile';
import { useMemo, useState } from 'react';
import type { ScreenProps } from '../App';
import { Chip, Level, Page, PageHead, Panel } from '../components/ui';
import { assumptions, runChecks, type Finding, type Unassessed } from '../lib/checks';
import { Go, SCREENS } from '../lib/router';
import { useProject } from '../model/store';

type Filter = 'all' | Finding['level'];
interface Accepted { finding: Finding; reason: string; on: string }

const key = (f: Finding) => `${f.item}\u0000${f.text}`;
const screenLabel = (id: Finding['where']) => SCREENS.find((s) => s.id === id)?.label ?? id;
const csvCell = (s: string) => `"${s.replace(/"/g, '""')}"`;

function reportCsv(open: Finding[], accepted: Accepted[], passing: string[], unassessed: Unassessed[]): string {
  const rows: string[][] = [['Status', 'Item', 'Level', 'Problem', 'Fix in', 'Reason', 'Accepted on']];
  for (const f of open) rows.push(['Open', f.item, f.level, f.text, screenLabel(f.where), '', '']);
  for (const a of accepted) rows.push(['Accepted', a.finding.item, a.finding.level, a.finding.text, screenLabel(a.finding.where), a.reason, a.on]);
  for (const u of unassessed) rows.push(['Not assessed', u.item, '', u.text, screenLabel(u.where), '', '']);
  for (const p of passing) rows.push(['Passing', p, '', '', '', '', '']);
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function Checks(_: ScreenProps) {
  const { project } = useProject();
  const report = useMemo(() => runChecks(project), [project]);
  const [filter, setFilter] = useState<Filter>('all');
  const [accepted, setAccepted] = useState<Accepted[]>([]);
  const [accepting, setAccepting] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const acceptedKeys = new Set(accepted.map((a) => key(a.finding)));
  const open = report.findings.filter((f) => !acceptedKeys.has(key(f)));
  const count = (l: Finding['level']) => open.filter((f) => f.level === l).length;
  const shown = open.filter((f) => filter === 'all' || f.level === filter);

  const accept = (f: Finding) => {
    if (!reason.trim()) return;
    setAccepted((a) => [...a, { finding: f, reason: reason.trim(), on: new Date().toISOString().slice(0, 10) }]);
    setAccepting(null);
    setReason('');
  };

  return (
    <Page>
      <PageHead title="Checks" lede="Every rule, run across the whole project after each edit. Errors block a release; warnings need a fix or a written reason.">
        <button type="button" className="btn" onClick={() => saveFile('icd-checks-report.csv', reportCsv(open, accepted, report.passing, report.unassessed))}>Export report</button>
      </PageHead>
      <div className="cols">
        <div className="main">
          <Panel title="Open">
            <div className="chips" role="group" aria-label="Filter findings" style={{ marginBottom: 10 }}>
              <Chip pressed={filter === 'all'} onClick={() => setFilter('all')}>All {open.length}</Chip>
              <Chip pressed={filter === 'Error'} onClick={() => setFilter('Error')}>Errors {count('Error')}</Chip>
              <Chip pressed={filter === 'Warning'} onClick={() => setFilter('Warning')}>Warnings {count('Warning')}</Chip>
              <Chip pressed={filter === 'Info'} onClick={() => setFilter('Info')}>Info {count('Info')}</Chip>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="t" style={{ minWidth: 680 }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '24%' }}>Item</th>
                    <th scope="col" style={{ width: '12%' }}>Level</th>
                    <th scope="col" style={{ width: '44%' }}>Problem</th>
                    <th scope="col" style={{ width: '20%' }}>Fix in</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((f) => (
                    <tr key={key(f)}>
                      <th scope="row">{f.item}</th>
                      <td><Level level={f.level} /></td>
                      <td>
                        {f.text}
                        {accepting === key(f) && (
                          <div className="row" style={{ marginTop: 8 }}>
                            <label>
                              <span className="muted">Reason </span>
                              <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} aria-label={`Reason for accepting ${f.item}`} />
                            </label>
                            <button type="button" className="btn primary" disabled={!reason.trim()} onClick={() => accept(f)}>Accept</button>
                            <button type="button" className="btn" onClick={() => { setAccepting(null); setReason(''); }}>Cancel</button>
                          </div>
                        )}
                      </td>
                      <td>
                        <Go to={f.where}>{screenLabel(f.where)}</Go>
                        {f.level === 'Warning' && accepting !== key(f) && (
                          <div>
                            <button type="button" className="btn" style={{ marginTop: 6 }} aria-label={`Accept warning for ${f.item}`} onClick={() => { setAccepting(key(f)); setReason(''); }}>Accept with a reason</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          {report.unassessed.length > 0 && (
            <Panel title="Not assessed" note={`${report.unassessed.length} not checked`}>
              <p className="secondary" style={{ fontSize: 13, marginBottom: 8 }}>Neither passed nor failed: data is missing, or the figure is only an estimate.</p>
              <div style={{ overflowX: 'auto' }}>
                <table className="t" aria-label="Not assessed" style={{ minWidth: 680 }}>
                  <thead><tr><th scope="col" style={{ width: '24%' }}>Item</th><th scope="col" style={{ width: '56%' }}>Why</th><th scope="col" style={{ width: '20%' }}>Complete in</th></tr></thead>
                  <tbody>
                    {report.unassessed.map((u) => (
                      <tr key={u.item + u.text}><th scope="row">{u.item}</th><td>{u.text}</td><td><Go to={u.where} param={u.param}>{screenLabel(u.where)}</Go></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </div>
        <aside className="aside">
          <Panel title="Passing" actions={<span className="ok">{report.passing.length} rules</span>}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, lineHeight: 1.5 }}>
              {report.passing.map((p) => <div key={p}>{p}</div>)}
            </div>
          </Panel>
          <Panel title="Assumptions">
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.5 }}>
              {assumptions(project).map((a) => <li key={a}>{a}</li>)}
              <li>Delay on a bus is a bound only where the priority of every frame is known. Elsewhere it is an estimate.</li>
            </ul>
          </Panel>
          <Panel title="Accepted with a reason">
            {accepted.length === 0 ? (
              <div className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>None. An accepted warning keeps its reason, who accepted it and when, and is listed in the release.</div>
            ) : (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.5 }}>
                {accepted.map((a) => (
                  <li key={key(a.finding)}>
                    <strong>{a.finding.item}</strong>: {a.finding.text}
                    <div className="muted">{a.reason} ({a.on})</div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </aside>
      </div>
    </Page>
  );
}
