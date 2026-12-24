import { useState } from 'react';
import type { ScreenProps } from '../App';
import { Columns, Page, PageHead, Panel } from '../components/ui';
import { useProject } from '../model/store';
import type { Revision } from '../model/types';

/** Next revision label after the highest rNNN in history. */
export function nextRevision(history: Revision[]): string {
  const nums = history.map((h) => /^r(\d+)$/.exec(h.rev)).filter((m): m is RegExpExecArray => !!m).map((m) => Number(m[1]));
  return 'r' + (nums.length ? Math.max(...nums) + 1 : 1);
}

const heading = { fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 6 } as const;

export function Changes({ param }: ScreenProps) {
  const { project, update } = useProject();
  const changes = project.changes;
  const [viewId, setViewId] = useState<string | undefined>(param);
  const [checked, setChecked] = useState<Set<string> | null>(null); // null = all selected
  const [message, setMessage] = useState(project.commitDraft);
  const [request, setRequest] = useState('[CHANGE REQUEST ID]');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState('');

  const ids = changes.map((c) => c.id);
  const selected = checked ? ids.filter((i) => checked.has(i)) : ids;
  const current = changes.find((c) => c.id === viewId) ?? changes[0];
  const baseRev = project.history[0]?.rev;

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChecked(next);
    setConfirming(false);
  };

  const commit = () => {
    if (!message.trim()) {
      setError('Enter a change message before committing.');
      return;
    }
    if (selected.length === 0) {
      setError('Select at least one change to commit.');
      return;
    }
    const first = message.trim().split('\n')[0];
    const done = new Set(selected);
    update((p) => ({
      ...p,
      changes: p.changes.filter((c) => !done.has(c.id)),
      history: [{ rev: nextRevision(p.history), message: first }, ...p.history],
      commitDraft: '',
    }));
    setNotice(`Committed ${selected.length} change${selected.length === 1 ? '' : 's'} as ${nextRevision(project.history)}.`);
    setError('');
    setMessage('');
    setChecked(null);
    setConfirming(false);
  };

  const discard = () => {
    const gone = new Set(selected);
    update((p) => ({ ...p, changes: p.changes.filter((c) => !gone.has(c.id)) }));
    setNotice(`Discarded ${gone.size} change${gone.size === 1 ? '' : 's'}.`);
    setChecked(null);
    setConfirming(false);
  };

  const n = changes.length;
  return (
    <Page>
      <PageHead
        title={n ? `Review ${n} change${n === 1 ? '' : 's'}` : 'No pending changes'}
        lede="Changes stay in your working copy until committed. Every commit needs a change message and is recorded against the items it touched."
      />
      <div role="status" aria-live="polite" className="muted" style={{ minHeight: notice ? undefined : 0 }}>{notice}</div>
      <Columns
        aside={
          <section className="panel" style={{ padding: 8 }}>
            {n === 0 && <div className="muted" style={{ padding: '10px 12px' }}>Nothing pending. Your working copy matches {project.baselineLabel}.</div>}
            {changes.map((c) => {
              const isCur = c === current;
              return (
                <div key={c.id} style={{ display: 'flex', gap: 8, padding: '10px 12px', borderRadius: 4, background: isCur ? 'var(--selected)' : undefined }}>
                  <input type="checkbox" checked={selected.includes(c.id)} onChange={() => toggle(c.id)} aria-label={`Include ${c.item} in commit`} />
                  <button type="button" onClick={() => setViewId(c.id)} aria-pressed={isCur} style={{ all: 'unset', cursor: 'pointer', flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 500 }}>{c.item}</span>
                      <span className="mono" style={{ color: c.kind === 'added' ? 'var(--ok)' : 'var(--warn)' }}>{c.kind}</span>
                    </span>
                    <span className="mono muted" style={{ display: 'block', marginTop: 2 }}>{c.id} · {c.summary}</span>
                  </button>
                </div>
              );
            })}
            <div style={{ borderTop: n ? '1px solid var(--line)' : undefined, margin: '8px 4px 0', padding: '14px 8px 8px' }}>
              <div style={{ ...heading, marginBottom: 10 }}>History</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
                {project.history.map((h) => (
                  <div key={h.rev}>
                    <div><span className="mono" style={{ color: 'var(--accent)' }}>{h.rev}</span> {h.message}</div>
                    <div className="muted">{h.author ?? '[AUTHOR]'} · {h.date ?? '[DATE]'}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        }
        main={
          <div className="stack" style={{ gap: 24 }}>
            {current ? (
              <>
                <Panel title={`${current.item} · what changed`} note={`${project.baselineLabel}${baseRev ? ` (${baseRev})` : ''} → working copy`}>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="t" style={{ minWidth: 620 }}>
                      <thead>
                        <tr>
                          <th scope="col" style={{ width: '26%' }}>Item</th>
                          <th scope="col" style={{ width: '22%' }}>Field</th>
                          <th scope="col" style={{ width: '26%' }}>{project.baselineLabel}</th>
                          <th scope="col" style={{ width: '26%' }}>Working copy</th>
                        </tr>
                      </thead>
                      <tbody>
                        {current.rows.map((r, i) => (
                          <tr key={i}>
                            <th scope="row">{r.item}<div className="mono muted" style={{ fontWeight: 400 }}>{r.ref}</div></th>
                            <td>{r.field}</td>
                            <td className="mono" style={{ color: '#f0a0a0', textDecoration: r.before ? 'line-through' : undefined }}>
                              {r.before || <span className="muted">(none)</span>}
                            </td>
                            <td className="mono" style={{ color: 'var(--ok)' }}>{r.after}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Panel>
                {current.impact && (
                  <Panel title="Impact">
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, fontSize: 13 }}>
                      <div>
                        <div style={heading}>Devices to update</div>
                        <div style={{ lineHeight: 1.6 }}>{current.impact.update.map((u) => <div key={u}>{u}</div>)}</div>
                      </div>
                      <div>
                        <div style={heading}>Not affected</div>
                        <div style={{ lineHeight: 1.6 }}>{current.impact.notAffected.map((u) => <div key={u}>{u}</div>)}</div>
                      </div>
                      <div>
                        <div style={heading}>Linked requirements</div>
                        {current.impact.requirements.length === 0 && <div className="muted">None</div>}
                        {current.impact.requirements.map((r) => <div key={r} className="mono" style={{ lineHeight: 1.7, color: 'var(--accent)' }}>{r}</div>)}
                        {current.impact.warning && <div className="warn" style={{ lineHeight: 1.5 }}>Warning: {current.impact.warning}</div>}
                      </div>
                    </div>
                  </Panel>
                )}
              </>
            ) : (
              <Panel title="Nothing to review">
                <div className="muted">There are no pending changes. Edits you make elsewhere appear here for review before they are committed.</div>
              </Panel>
            )}
            {current && (
              <Panel title="Commit">
                <div className="stack" style={{ gap: 14 }}>
                  <label className="field">
                    <span>Change message, required: what changed and why</span>
                    <textarea rows={3} value={message} aria-invalid={!!error} aria-describedby={error ? 'commit-error' : undefined}
                      onChange={(e) => { setMessage(e.target.value); if (error) setError(''); }} />
                  </label>
                  {error && <div id="commit-error" role="alert" style={{ color: 'var(--error)' }}>{error}</div>}
                  <div className="row" style={{ gap: 14, alignItems: 'flex-end' }}>
                    <label className="field" style={{ flex: '1 1 220px' }}>
                      <span>Change request</span>
                      <input className="mono" value={request} onChange={(e) => setRequest(e.target.value)} />
                    </label>
                    {confirming ? (
                      <>
                        <span role="alert">Discard {selected.length} selected change{selected.length === 1 ? '' : 's'}? This cannot be undone.</span>
                        <button type="button" className="btn danger" onClick={discard}>Confirm discard</button>
                        <button type="button" className="btn" onClick={() => setConfirming(false)}>Cancel</button>
                      </>
                    ) : (
                      <button type="button" className="btn" disabled={selected.length === 0} onClick={() => setConfirming(true)}>Discard selected</button>
                    )}
                    <button type="button" className="btn primary" disabled={selected.length === 0} onClick={commit}>
                      Commit {selected.length} change{selected.length === 1 ? '' : 's'}
                    </button>
                  </div>
                </div>
              </Panel>
            )}
          </div>
        }
      />
    </Page>
  );
}
