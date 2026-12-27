import { useMemo, useState } from 'react';
import type { ChangedItem } from '../../core/changes';
import { contentOf, impactOf, impactSummary, loadChange, marginChange, reasonOf, type ImpactRow } from '../../core/impact';
import { joinPaths } from '../../core/replacedSignals';
import { latestLabel } from '../../core/commits';
import { Go } from '../lib/router';
import { plural } from '../../core/routing';
import type { Project } from '../../core/model/types';
import { Panel } from './ui';
import { UntilChecked } from './UntilChecked';

const TONE: Record<ImpactRow['action'], string> = { Update: 'warn', Unknown: 'error', 'Read only': '', None: '' };
const LABEL: Record<ImpactRow['action'], string> = { Update: 'Needs update', Unknown: 'Unknown', 'Read only': 'Read only', None: 'No change here' };

/** Which LRUs and software a change reaches, from the committed and the working design. */
export function ImpactPanel({ project, items, title }: { project: Project; items: ChangedItem[]; title: string }) {
  const impact = useMemo(() => joinPaths(impactOf(project, items), project.committed, project), [project, items]);
  const candidate = useMemo(() => contentOf(project), [project]);
  const [text, setText] = useState<string>();
  const [copied, setCopied] = useState('');
  const copy = () => {
    const summary = impactSummary(project, items, impact, candidate);
    const manual = () => { setText(summary); setCopied('Copy is blocked here. Select the text below instead.'); };
    try {
      navigator.clipboard.writeText(summary).then(() => setCopied('Summary copied.'), manual);
    } catch {
      manual();
    }
  };
  const groups = (['Publisher', 'Subscriber'] as const).map((role) => ({ role, rows: impact.rows.filter((r) => r.role === role) })).filter((g) => g.rows.length);
  return (
    <Panel title={title} actions={<UntilChecked><button type="button" className="btn" onClick={copy}>Copy review summary</button></UntilChecked>}>
      <div className="muted" style={{ fontSize: 13 }}>
        {project.history[0] ? `Changes since ${latestLabel(project.history)}.` : 'Not committed yet.'}
        <details><summary>Checksum of what is reviewed</summary><p>It names the exact content of the working copy: <span className="mono">{candidate}</span></p></details>
      </div>
      <p role="status" className="secondary" style={{ fontSize: 13 }}>{copied}</p>
      {text && <textarea readOnly aria-label="Review summary" className="mono" rows={10} value={text} style={{ width: '100%', marginBottom: 12 }} onFocus={(e) => e.target.select()} />}
      <p style={{ margin: '8px 0 12px' }}>
        {impact.devices.length ? <>{plural(impact.devices.length, 'LRU')}: {impact.devices.map((d, i) => <span key={d.id}>{i ? ', ' : ''}<Go to="devices" param={d.id}>{d.id}</Go> <span className={TONE[d.action]}>({LABEL[d.action].toLowerCase()})</span></span>)}</> : impact.untraced.length ? 'Which LRUs this change reaches is not known.' : impact.unused?.join(' ') ?? 'No LRU was found on any path of this change.'}
      </p>
      {impact.untraced.map((u) => <p key={u} className="warn" style={{ marginBottom: 8 }}>Unknown: {u}</p>)}
      {impact.devices.length > 0 && impact.unused?.map((u) => <p key={u} className="muted" style={{ marginBottom: 8 }}>{u}</p>)}
      {groups.map((g) => (
        <div key={g.role} className="scroll-x" style={{ marginTop: 12 }}>
          <table className="t" style={{ minWidth: 840 }}>
            <caption style={{ textAlign: 'left', fontWeight: 600, marginBottom: 6 }}>{g.role === 'Publisher' ? 'Publishers' : 'Receivers'}</caption>
            <thead>
              <tr>
                <th scope="col">LRU</th><th scope="col">Status</th><th scope="col">Signal</th><th scope="col">Route</th><th scope="col">Software</th>
                {g.role === 'Subscriber' && <th scope="col">Timing margin</th>}<th scope="col">Bus load</th><th scope="col">Why it is listed</th>
              </tr>
            </thead>
            <tbody>
              {g.rows.map((r) => (
                <tr key={r.key}>
                  <th scope="row"><Go to="devices" param={r.device}>{r.device}</Go></th>
                  <td><span className={'badge ' + TONE[r.action]}>{LABEL[r.action]}</span></td>
                  <td><Go to="signals" param={r.signalId}>{r.signalName}</Go></td>
                  <td>
                    <strong>{r.route}</strong>: <Go to="messages" param={r.messageId}>{r.messageName}</Go>
                    {r.bus ? <> on <Go to="buses" param={r.bus}>{r.bus}</Go>{r.frame ? `, ${r.frame}` : ''}</> : <span className="warn"> on no bus</span>}
                  </td>
                  <td>
                    <Go to="software" param={`${r.device}~${r.signalId}`}>{r.variable ? <span className="mono">{r.variable}</span> : 'Mapping missing'}</Go>
                    {r.requirement && <div className="mono muted">{r.requirement}</div>}
                  </td>
                  {g.role === 'Subscriber' && <td className="mono">{marginChange(r)}</td>}
                  <td className="mono">{loadChange(r)}</td>
                  <td>{reasonOf(r)}{r.unknown && <div className="warn">Unknown: {r.unknown}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {impact.requirements.length > 0 && <p style={{ marginTop: 12 }}>Linked requirements: <span className="mono">{impact.requirements.join(', ')}</span></p>}
    </Panel>
  );
}
