import { useEffect, useState } from 'react';
import { conflictId } from '../lib/diff';
import { shownConflict, showValue } from '../lib/changes';
import { plural } from '../lib/routing';
import { useProject } from '../model/store';

/** Undo, Cancel and Save for the whole project. Shown on every screen. */
export function SaveBar() {
  const { dirty, edits, undo, cancel, save, setName, notice, source, saving, failed, blocked } = useProject();

  // Ctrl/Cmd+S saves. Ctrl/Cmd+Z undoes, except inside a text box, where it undoes typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        save();
      } else if (key === 'z' && !e.shiftKey) {
        const el = document.activeElement;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save, undo]);

  const where = source.folder ? ` to ${source.folder}` : '';
  return (
    <>
    <div className={'savebar' + (dirty ? ' dirty' : '')} role="region" aria-label="Unsaved changes">
      <span role="status" className={dirty ? 'warn' : 'muted'}>
        {saving ? 'Saving…' : dirty ? `Unsaved changes${edits ? ` · ${plural(edits, 'edit')}` : ''}` : 'No unsaved changes'}
      </span>
      {failed && <span className="error" role="alert">Not saved. {failed}</span>}
      {notice && <span className="warn" role="alert">{notice}</span>}
      <span className="spacer" />
      {!source.preview && (
        <button type="button" className="btn name" onClick={() => setName()} title="Recorded with every change you save. Press to change it. It is a recorded name, not proof of identity.">
          {source.user === undefined ? 'Your name: not set' : `Your name: ${source.user}`}
        </button>
      )}
      <button type="button" className="btn" onClick={undo} disabled={edits === 0} title="Undo the last edit (Ctrl/Cmd+Z)">Undo</button>
      <button type="button" className="btn" onClick={cancel} disabled={!dirty || saving} title="Discard every unsaved edit">Cancel</button>
      <button type="button" className="btn primary" onClick={save} disabled={!dirty || saving || blocked} title={blocked ? 'Settle the conflicts first' : `Save${where} (Ctrl/Cmd+S)`}>Save</button>
    </div>
    {blocked && <Conflicts />}
    </>
  );
}

/** Values changed both here and in the stored files. Each needs an answer before anything can be saved. */
function Conflicts() {
  const { conflicts, resolve, project } = useProject();
  const [choice, setChoice] = useState<Record<string, 'local' | 'disk'>>({});
  const open = conflicts.filter((c) => !choice[conflictId(c)]).length;
  return (
    <section className="panel" role="alertdialog" aria-labelledby="conflict-title" style={{ margin: '12px 28px 0', borderColor: 'var(--warn)' }}>
      <h2 id="conflict-title">Someone else changed the same {conflicts.length === 1 ? 'value' : 'values'}</h2>
      <p className="secondary" style={{ margin: '6px 0 12px', fontSize: 13 }}>
        Choose which to keep. Everything else, yours and theirs, is kept. Nothing has been overwritten. Cancel, above, drops all your unsaved edits instead.
      </p>
      <div className="scroll-x" style={{ maxHeight: 360, overflowY: 'auto' }}>
        <table className="t" style={{ minWidth: 760 }}>
          <thead><tr><th scope="col">Value</th><th scope="col">When you loaded it</th><th scope="col">Yours</th><th scope="col">Stored now</th><th scope="col">Keep</th></tr></thead>
          <tbody>
            {conflicts.map((c) => {
              const id = conflictId(c);
              const said = shownConflict(project, c);
              const cell = (v: unknown) => (v === undefined ? <span className="muted">(none)</span> : <pre className="mono" style={{ margin: 0, whiteSpace: 'pre-wrap', maxHeight: 160, overflow: 'auto' }}>{showValue(v)}</pre>);
              return (
                <tr key={id}>
                  <th scope="row" className="mono">{said.path.join(' › ')}</th>
                  <td>{cell(said.base)}</td><td>{cell(said.local)}</td><td>{cell(said.disk)}</td>
                  <td>
                    <div role="radiogroup" aria-label={`Keep for ${said.path.join(' ')}`}>
                      <label style={{ display: 'block' }}><input type="radio" name={id} checked={choice[id] === 'local'} onChange={() => setChoice({ ...choice, [id]: 'local' })} /> Mine</label>
                      <label style={{ display: 'block' }}><input type="radio" name={id} checked={choice[id] === 'disk'} onChange={() => setChoice({ ...choice, [id]: 'disk' })} /> Stored</label>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button type="button" className="btn primary" disabled={open > 0} onClick={() => resolve(choice)}>Combine</button>
        <span className="muted" role="status">{open ? `${plural(open, 'choice')} left` : 'Ready to combine'}</span>
      </div>
    </section>
  );
}
