import { useId, useMemo, useState } from 'react';
import { takeBack } from '../../core/bindings/edit';
import { unsavedIntegration, unsavedWords, type Unsaved } from '../../core/bindings/words';
import { useProject } from '../model/store';
import { useReadOnly } from './readOnly/Editing';

/**
 * What of the integration data is not saved, in the save bar: a sentence, and behind it each record with what it was and
 * what it is, to take back one at a time. It is never counted with the pending changes of the design.
 */
export function useIntegrationUnsaved() {
  const { project, saved } = useProject();
  const [open, setOpen] = useState(false);
  const id = useId();
  const unsaved = useMemo(() => unsavedIntegration(saved, project), [saved, project]);
  return {
    button: unsaved.length > 0 && (
      <button type="button" className="btn savebar-integration" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{unsavedWords(unsaved)}</button>
    ),
    list: <div id={id} hidden={!open || !unsaved.length}>{open && unsaved.length > 0 && <List unsaved={unsaved} />}</div>,
  };
}

function List({ unsaved }: { unsaved: Unsaved[] }) {
  const readOnly = useReadOnly();
  const { saved, take, saving } = useProject();
  const [refused, setRefused] = useState<string>();
  const back = ({ key, id }: Unsaved) => {
    setRefused(undefined);
    take((p) => {
      const made = takeBack(p, saved, key, id);
      if (made.project) return made.project;
      setRefused(made.refused);
      return p;
    });
  };
  const cell = (v: string | undefined) => (v === undefined ? <span className="muted">(none)</span> : v);
  return (
    <div className="savebar-unsaved">
      {refused && <p className="error" role="alert">{refused}</p>}
      <table className="t">
        <thead><tr><th scope="col">Not saved</th><th scope="col">Before</th><th scope="col">After</th><th scope="col"><span className="sr-only">Take back</span></th></tr></thead>
        <tbody>
          {unsaved.map((x) => (
            <tr key={x.id}>
              <th scope="row">{x.kind} · {x.name}</th>
              <td>{cell(x.before)}</td>
              <td>{cell(x.after)}</td>
              <td><button type="button" className="btn" disabled={saving || !!readOnly} title={readOnly} aria-label={`Take back: ${x.kind} ${x.name}`} onClick={() => back(x)}>Take back</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
