import { saveFile } from '../lib/saveFile';
import { useMemo, useState } from 'react';
import type { ScreenProps } from '../App';
import { Chip, Level, Page, PageHead, Panel } from '../components/ui';
import { AcceptForm } from '../components/review/AcceptForm';
import { Decisions } from '../components/review/Decisions';
import '../components/review/review.css';
import { assumptions, runChecks, type Finding } from '../lib/checks';
import { acceptWarning, reportCsv, screenLabel, signedBy, sortFindings, withdrawDecision } from '../lib/dispositions';
import { Go } from '../lib/router';
import { useProject } from '../model/store';

type Filter = 'all' | Finding['level'];

export function Checks(_: ScreenProps) {
  const { project, update, source } = useProject();
  const report = useMemo(() => runChecks(project), [project]);
  const [filter, setFilter] = useState<Filter>('all');
  const [accepting, setAccepting] = useState<string | null>(null);

  const sorted = useMemo(() => sortFindings(report, project.dispositions), [report, project.dispositions]);
  const { open } = sorted;
  const earlier = new Map(sorted.stale.map((x) => [x.finding.id, x.decision]));
  const count = (l: Finding['level']) => open.filter((f) => f.level === l).length;
  const shown = open.filter((f) => filter === 'all' || f.level === filter);

  const accept = (f: Finding, reason: string, reviewer: string) => {
    update((p) => acceptWarning(p, f, reason, reviewer, new Date().toISOString()));
    setAccepting(null);
  };

  return (
    <Page>
      <PageHead title="Checks" lede="Every rule, run across the whole project after each edit. Errors block a release; warnings need a fix or a written reason.">
        <button type="button" className="btn" onClick={() => saveFile('icd-checks-report.csv', reportCsv(report, sorted))}>Export report</button>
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
                    <tr key={f.id}>
                      <th scope="row">{f.item}</th>
                      <td><Level level={f.level} /></td>
                      <td>
                        {f.text}
                        {earlier.has(f.id) && <div className="warn">Reopened: this has changed since it was accepted. Earlier reason: {earlier.get(f.id)!.reason} ({signedBy(earlier.get(f.id)!)})</div>}
                        {accepting === f.id && <AcceptForm finding={f} user={source.user ?? ''} onAccept={(reason, reviewer) => accept(f, reason, reviewer)} onCancel={() => setAccepting(null)} />}
                      </td>
                      <td>
                        <Go to={f.where}>{screenLabel(f.where)}</Go>
                        {f.level === 'Warning' && accepting !== f.id && (
                          <div>
                            <button type="button" className="btn" style={{ marginTop: 6 }} aria-label={`Accept warning for ${f.item}`} onClick={() => { setAccepting(f.id); }}>Accept with a reason</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <Decisions sorted={sorted} onWithdraw={(id) => update((p) => withdrawDecision(p, id))} />
          {report.unassessed.length > 0 && (
            <Panel title="Not assessed" note={`${report.unassessed.length} not checked`}>
              <p className="secondary" style={{ fontSize: 13, marginBottom: 8 }}>Neither passed nor failed: data is missing, or the figure is only an estimate.</p>
              <div style={{ overflowX: 'auto' }}>
                <table className="t" aria-label="Not assessed" style={{ minWidth: 680 }}>
                  <thead><tr><th scope="col" style={{ width: '24%' }}>Item</th><th scope="col" style={{ width: '56%' }}>Why</th><th scope="col" style={{ width: '20%' }}>Complete in</th></tr></thead>
                  <tbody>
                    {report.unassessed.map((u) => (
                      <tr key={u.item + u.text}><th scope="row">{u.item}</th><td>{u.text}</td><td><Go to={u.where}>{screenLabel(u.where)}</Go></td></tr>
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
        </aside>
      </div>
    </Page>
  );
}
