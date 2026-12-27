import { useEffect, useId, useRef, useState } from 'react';
import { renameProblem, type Renamable } from '../../core/rename';
import { useProject } from '../model/store';
import { useUnapplied } from './Unapplied';
import { applied } from '../lib/openEdits';
import { Editing } from './readOnly/Editing';

/** Asks for another name for a device or a bus, and says what the rename does not reach. Whoever shows it makes the change. */
export function Rename({ kind, name, onRename, onCancel }: { kind: Renamable; name: string; onRename: (to: string) => void; onCancel: () => void }) {
  const { project } = useProject();
  const [text, setText] = useState(name);
  const [tried, setTried] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const uid = useId();
  useEffect(() => { box.current?.focus(); box.current?.select(); }, []);
  const to = text.trim();
  useUnapplied('rename', `Rename ${name}`, to !== name);
  const problem = renameProblem(project, kind, name, text);
  const shown = tried || to !== name ? problem : undefined;
  return (
    <form
      className="callout stack" aria-label={`Rename ${name}`} noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (problem) {
          setTried(true);
          box.current?.focus();
          return;
        }
        if (to === name) return onCancel();
        applied('rename');
        onRename(to);
      }}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onCancel(); }}
    >
      <Editing><label className="field" style={{ maxWidth: 320 }}>
        <span>New name for {name}</span>
        <input ref={box} type="text" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!!shown} aria-describedby={uid} />
      </label></Editing>
      <p id={uid} className={shown ? 'error' : 'secondary'} role={shown ? 'alert' : undefined} style={{ fontSize: 13, lineHeight: 1.5 }}>
        {shown ?? `Every screen, report and export shows the new name, and names in generated code change with it. IDs of requirements stay the same. Descriptions and notes that mention ${name} are not changed.`}
      </p>
      <div className="row">
        <Editing><button type="submit" className="btn primary">Rename</button></Editing>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
