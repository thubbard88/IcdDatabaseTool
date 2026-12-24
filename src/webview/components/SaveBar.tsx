import { useEffect } from 'react';
import { plural } from '../lib/routing';
import { useProject } from '../model/store';

/** Undo, Cancel and Save for the whole project. Shown on every screen. */
export function SaveBar() {
  const { dirty, edits, undo, cancel, save, notice, source } = useProject();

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
    <div className={'savebar' + (dirty ? ' dirty' : '')} role="region" aria-label="Unsaved changes">
      <span role="status" className={dirty ? 'warn' : 'muted'}>
        {dirty ? `Unsaved changes${edits ? ` · ${plural(edits, 'edit')}` : ''}` : 'No unsaved changes'}
      </span>
      {notice && <span className="warn" role="alert">{notice}</span>}
      <span className="spacer" />
      <button type="button" className="btn" onClick={undo} disabled={edits === 0} title="Undo the last edit (Ctrl/Cmd+Z)">Undo</button>
      <button type="button" className="btn" onClick={cancel} disabled={!dirty} title="Discard every unsaved edit">Cancel</button>
      <button type="button" className="btn primary" onClick={save} disabled={!dirty} title={`Save${where} (Ctrl/Cmd+S)`}>Save</button>
    </div>
  );
}
