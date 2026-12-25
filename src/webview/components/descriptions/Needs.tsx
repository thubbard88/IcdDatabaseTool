import { useState, type FormEvent } from 'react';
import { portsFor, newInput } from '../../lib/instances/interfaceEdit';
import { editInterface } from '../../lib/instances/revisions';
import type { InterfaceInput, InterfaceRevision } from '../../lib/instances/types';
import { definitionRevision } from '../../lib/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { applied, leaving } from '../../lib/openEdits';
import { list, plural } from '../../lib/routing';
import { InputForm } from '../instances/InterfaceEditor';
import { Problems } from '../instances/Revisions';
import { SharedEdit } from '../instances/SharedEdit';
import { useChanged, useUnapplied } from '../Unapplied';
import { Panel } from '../ui';
import { Editing } from '../readOnly/Editing';

/** The key of the form of one need. */
export const NEED_EDIT = 'description/need';

type Edit = Parameters<InstanceView['run']>[0];
/** What is being done: the form of one need (`at` absent: a new one), or an edit that waits for its preview. */
type Doing = { what: 'form'; at?: string } | { what: 'preview'; edit: Edit; said: string };

/** What the unit must receive. A need stands before anything sends it: nothing here asks for a source. */
export function Needs({ view, revision: r }: { view: InstanceView; revision: InterfaceRevision }) {
  const { design: d } = view;
  const [doing, setDoing] = useState<Doing>();
  const [failed, setFailed] = useState<string[]>([]);
  const [said, setSaid] = useState('');
  const working = r.state === 'working';
  const installed = d.devices.filter((x) => x.interfaceRevision === r.id).length;
  const open = (next: Doing | undefined) => leaving(() => { setFailed([]); setSaid(''); setDoing(next); }, NEED_EDIT);
  const done = (text: string) => { applied(NEED_EDIT); setDoing(undefined); setSaid(text); };
  /** Where no LRU is installed from the revision, there is nothing to preview. */
  const apply = (change: (inputs: InterfaceInput[]) => InterfaceInput[], text: string) => {
    // A copy each time: the edit names a new part, and it runs once for the preview and once again.
    const edit: Edit = (design, newId) => editInterface(design, r.id, (c) => ({ ...c, inputs: structuredClone(change(c.inputs)) }), newId);
    if (installed) return setDoing({ what: 'preview', edit, said: text });
    const result = view.run(edit);
    setFailed(result.problems);
    if (!result.problems.length) done(text);
  };
  const adding = doing?.what === 'form' && doing.at === undefined;
  const named = (id: string) => { const x = definitionRevision(d, id); return x ? `${x.name} ${x.label}` : `${id} (does not exist)`; };
  return (
    <Panel
      title="Needs" note="What it must receive, and at which port. Who sends it comes with the aircraft."
      actions={<Editing><button type="button" className="btn primary" disabled={!working} aria-expanded={adding} aria-describedby={working ? undefined : 'desc-needs-released'} onClick={() => open(adding ? undefined : { what: 'form' })}>Add an input</button></Editing>}
    >
      <div className="stack">
        <p aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
        {!working && <p id="desc-needs-released" className="muted">Revision {r.label} is released, so its inputs are not changed. Make a new revision under Revisions.</p>}
        <div className="scroll-x">
          <table className="t" aria-label="Needs" style={{ minWidth: 640 }}>
            <thead><tr><th scope="col">Input</th><th scope="col">Required or optional</th><th scope="col">Port</th><th scope="col">Message it takes</th><th scope="col"><span className="sr-only">Change</span></th></tr></thead>
            <tbody>
              {r.inputs.length === 0 && <tr><td colSpan={5} className="muted">It needs nothing yet.</td></tr>}
              {r.inputs.map((i) => (
                <tr key={i.id}>
                  <th scope="row">{i.name}<div className="mono muted">{i.id}</div></th>
                  <td>{i.required ? 'Required' : 'Optional'}</td>
                  <td>{list(i.ports) || <span className="warn">No port chosen</span>}</td>
                  <td>{list(i.accepts.map(named)) || <span className="warn">No message chosen yet</span>}</td>
                  <td>{working && (
                    <Editing><div className="row">
                      <button type="button" className="btn" aria-label={`Edit input ${i.name}`} onClick={() => open({ what: 'form', at: i.id })}>Edit</button>
                      <button type="button" className="btn" aria-label={`Remove input ${i.name}`} onClick={() => leaving(() => { setSaid(''); apply((all) => all.filter((y) => y.id !== i.id), `Removed ${i.name}. Undo brings it back.`); }, NEED_EDIT)}>Remove</button>
                    </div></Editing>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {installed > 0 && working && <p className="muted">{plural(installed, 'LRU')} installed from this revision: a change is shown with what it reaches before it is applied.</p>}
        {doing?.what === 'form' && (
          <NeedForm
            key={doing.at ?? 'new'} view={view} revision={r} at={doing.at} onCancel={() => setDoing(undefined)}
            onSubmit={(value) => apply((all) => (doing.at ? all.map((y) => (y.id === doing.at ? value : y)) : [...all, value]), `${doing.at ? 'Changed' : 'Added'} ${value.name}.`)}
          />
        )}
        {doing?.what === 'preview' && <SharedEdit view={view} revisionId={r.id} edit={doing.edit} onCancel={() => setDoing(undefined)} onApplied={() => done(doing.said)} />}
        <Problems title="Nothing was changed" problems={failed} />
      </div>
    </Panel>
  );
}

function NeedForm({ view, revision: r, at, onSubmit, onCancel }: { view: InstanceView; revision: InterfaceRevision; at?: string; onSubmit: (x: InterfaceInput) => void; onCancel: () => void }) {
  const { design: d } = view;
  const [x, setX] = useState<InterfaceInput>(() => structuredClone(r.inputs.find((y) => y.id === at) ?? newInput()));
  const [tried, setTried] = useState(false);
  const title = at ? 'Edit an input' : 'New input';
  useUnapplied('description/need', title, useChanged(x));
  const name = x.name.trim();
  const problems = !name ? ['Give the input a name.'] : r.inputs.some((y) => y.id !== at && y.name.trim().toLowerCase() === name.toLowerCase()) ? [`There is an input ${name} already.`] : [];
  const submit = (e: FormEvent) => { e.preventDefault(); setTried(true); if (!problems.length) onSubmit({ ...x, name }); };
  return (
    <form className="callout stack" aria-label={title} noValidate onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onCancel(); }}>
      <h3>{title}</h3>
      <Editing><InputForm design={d} at={at ? r.inputs.findIndex((y) => y.id === at) + 1 : r.inputs.length + 1} value={x} ports={portsFor(d.deviceTypes ?? [], r.typeIds, 'receive')} onChange={setX} /></Editing>
      <p className="muted">The message can be chosen later, once it is described.</p>
      <Problems title="Nothing was changed" problems={tried ? problems : []} />
      <div className="row">
        <Editing><button type="submit" className="btn primary">{at ? 'Change the input' : 'Add the input'}</button></Editing>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
