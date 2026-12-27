import { useEffect, useRef, useState, type FormEvent } from 'react';
import { isOnlyExpected, senderText } from '../../../core/expected/carriers';
import { limitProblems, limitsText } from '../../../core/expected/limits';
import { portsFor, newInput } from '../../../core/instances/interfaceEdit';
import { addInterface, editInterface } from '../../../core/instances/revisions';
import { inTurn } from '../../../core/instances/sharedEdit';
import type { InstanceDesign, InterfaceInput, InterfaceRevision, NewId } from '../../../core/instances/types';
import { definitionRevision } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { applied, leaving } from '../../lib/openEdits';
import { fromLink } from '../../lib/router';
import { list, plural } from '../../../core/routing';
import type { DeviceType } from '../../../core/model/types';
import { InputForm, NoPort } from '../instances/InterfaceEditor';
import { ENTRY_EDIT } from './EntryForm';
import { canExpect, ExpectForm } from './ExpectForm';
import { Problems } from '../instances/Revisions';
import { SharedEdit } from '../instances/SharedEdit';
import { useChanged, useUnapplied } from '../Unapplied';
import { Panel } from '../ui';
import { Editing } from '../readOnly/Editing';
import { useDone } from '../useDone';

/** The key of the form of one need. */
export const NEED_EDIT = 'description/need';

type Edit = Parameters<InstanceView['run']>[0];
/** What is being done: what the unit expects is entered, or the form of one need (`at` absent: a new one), or an edit that waits for its preview. */
type Doing = { what: 'form'; at?: string; port?: string } | { what: 'expect'; port: string; message?: string; n: number } | { what: 'preview'; edit: Edit; said: string };

/** What the unit must receive. A need stands before anything sends it: nothing here asks for a source. */
export function Needs({ view, revision: r, type, asked }: { view: InstanceView; /** Absent while only the part and its ports are described. */ revision?: InterfaceRevision; type?: DeviceType; /** A link asks for the form of a new need. */ asked?: boolean }) {
  const { design: d } = view;
  const [doing, setDoing] = useState<Doing>();
  const [failed, setFailed] = useState<string[]>([]);
  const [said, setSaid] = useDone();
  const working = r?.state !== 'released';
  const inputs = r?.inputs ?? [];
  const typeIds = r?.typeIds ?? (type ? [type.id] : []);
  const receiving = portsFor(d.deviceTypes ?? [], typeIds, 'receive');
  const enterable = type && typeIds.includes(type.id) ? portsFor(d.deviceTypes ?? [], [type.id], 'receive').filter(canExpect) : [];
  const installed = r ? d.devices.filter((x) => x.interfaceRevision === r.id).length : 0;
  const open = (next: Doing | undefined) => leaving(() => { setFailed([]); setSaid(''); if (next?.what === 'form') arriving.current = true; setDoing(next); }, NEED_EDIT, ENTRY_EDIT);
  // The button that was pressed goes with the form, so the line that says what was done takes the focus.
  const line = useRef<HTMLParagraphElement>(null);
  const tell = useRef(false);
  useEffect(() => { if (tell.current && said) { tell.current = false; line.current?.focus(); } }, [said]);
  const done = (text: string) => { applied(NEED_EDIT); setDoing(undefined); tell.current = true; setSaid(text); };
  /** Where no LRU is installed from the revision, there is nothing to preview. */
  const apply = (change: (inputs: InterfaceInput[]) => InterfaceInput[], text: string) => {
    // A copy each time: the edit names a new part, and it runs once for the preview and once again.
    const set = (id: string) => (design: InstanceDesign, newId: NewId) => editInterface(design, id, (c) => ({ ...c, inputs: structuredClone(change(c.inputs)) }), newId);
    const edit: Edit = r ? set(r.id) : inTurn([
      (design, newId) => addInterface(design, { name: type!.name, typeIds, outputs: [], inputs: [] }, '1.0', newId),
      (design, newId) => set(design.interfaces.at(-1)!.revisions[0].id)(design, newId),
    ]);
    if (installed) return setDoing({ what: 'preview', edit, said: text });
    const result = view.run(edit);
    setFailed(result.problems);
    if (!result.problems.length) done(text);
  };
  const adding = doing?.what === 'expect' || (doing?.what === 'form' && doing.at === undefined);
  // The only port that fits, or the first that nothing is expected at yet.
  const free = enterable.find((p) => !inputs.some((i) => i.ports.includes(p.id))) ?? enterable[0];
  const start = (): Doing => (free ? { what: 'expect', port: free.id, n: 0 } : { what: 'form' });
  const disabled = !working || (typeIds.length > 0 && !receiving.length);
  // "Add a need" on the page of an LRU leads here. The form opens at once, and takes the focus when it is drawn.
  const box = useRef<HTMLDivElement>(null);
  const arriving = useRef(false);
  useEffect(() => {
    if (!asked || disabled || !fromLink()) return;
    arriving.current = true;
    setDoing(start());
  }, [asked]);
  useEffect(() => {
    if (!arriving.current || !doing) return;
    arriving.current = false;
    const form = box.current?.querySelector('form');
    form?.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
    form?.scrollIntoView?.({ block: 'center' });
  }, [doing]);
  const named = (id: string) => { const x = definitionRevision(d, id); return x ? [`${x.name} ${x.label}`, isOnlyExpected(d, id) && senderText(d, id)].filter(Boolean).join(', ') : `${id} (does not exist)`; };
  return (
    <Panel
      title="Needs" note="What it must receive, and at which port. Who sends it comes with the aircraft."
      actions={<Editing><button type="button" className="btn primary" disabled={disabled} aria-expanded={adding} aria-describedby={working ? undefined : 'desc-needs-released'} onClick={() => open(adding ? undefined : start())}>Add a need</button></Editing>}
    >
      <div ref={box} className="stack">
        <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
        {typeIds.length > 0 && !receiving.length && <NoPort design={d} typeIds={typeIds} />}
        {r && !working && <p id="desc-needs-released" className="muted">Revision {r.label} is released, so its needs are not changed. Make a new revision under Revisions.</p>}
        <div className="scroll-x">
          <table className="t" aria-label="Needs" style={{ minWidth: 640 }}>
            <thead><tr><th scope="col">Need</th><th scope="col">Required or optional</th><th scope="col">Port</th><th scope="col">Message it takes</th><th scope="col"><span className="sr-only">Change</span></th></tr></thead>
            <tbody>
              {inputs.length === 0 && <tr><td colSpan={5} className="muted">It needs nothing yet.</td></tr>}
              {inputs.map((i) => (
                <tr key={i.id}>
                  <th scope="row">{i.name}<div className="mono muted">{i.id}</div></th>
                  <td>{i.required ? 'Required' : 'Optional'}</td>
                  <td>{list(i.ports) || <span className="warn">No port chosen</span>}</td>
                  <td>{list(i.accepts.map(named)) || <span className="warn">No message chosen yet</span>}{limitsText(d.signals, i) && <div className="muted">{limitsText(d.signals, i)}</div>}</td>
                  <td>{working && (
                    <Editing><div className="row">
                      <button type="button" className="btn" aria-label={`Edit need ${i.name}`} onClick={() => open({ what: 'form', at: i.id })}>Edit</button>
                      <button type="button" className="btn" aria-label={`Remove need ${i.name}`} onClick={() => leaving(() => { setSaid(''); apply((all) => all.filter((y) => y.id !== i.id), `Removed ${i.name}. Undo brings it back.`); }, NEED_EDIT)}>Remove</button>
                    </div></Editing>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {installed > 0 && working && <p className="muted">{plural(installed, 'LRU')} installed from this revision: a change is shown with what it reaches before it is applied.</p>}
        {doing?.what === 'expect' && type && (
          <ExpectForm
            key={doing.n} view={view} type={type} revisionId={r?.id} ports={enterable} start={doing.port} message={doing.message}
            onPort={(port) => setDoing({ ...doing, port })} onDescribed={() => open({ what: 'form', port: doing.port })} onClose={() => setDoing(undefined)}
            onAdded={({ output, another, said: text }) => { tell.current = !another; setSaid(text); setDoing(another ? { ...doing, message: output, n: doing.n + 1 } : undefined); }}
          />
        )}
        {doing?.what === 'form' && (
          <NeedForm
            key={doing.at ?? 'new'} view={view} inputs={inputs} typeIds={typeIds} at={doing.at} port={doing.port} onCancel={() => setDoing(undefined)}
            onSubmit={(value) => apply((all) => (doing.at ? all.map((y) => (y.id === doing.at ? value : y)) : [...all, value]), `${doing.at ? 'Changed' : 'Added'} ${value.name}.`)}
          />
        )}
        {r && doing?.what === 'preview' && <SharedEdit view={view} revisionId={r.id} edit={doing.edit} onCancel={() => setDoing(undefined)} onApplied={() => done(doing.said)} />}
        <Problems title="Nothing was changed" problems={failed} />
      </div>
    </Panel>
  );
}

function NeedForm({ view, inputs, typeIds, at, port, onSubmit, onCancel }: { view: InstanceView; inputs: InterfaceInput[]; typeIds: string[]; at?: string; /** Chosen in the form that led here, so it stays ticked. */ port?: string; onSubmit: (x: InterfaceInput) => void; onCancel: () => void }) {
  const { design: d } = view;
  const [x, setX] = useState<InterfaceInput>(() => structuredClone(inputs.find((y) => y.id === at) ?? { ...newInput(), ports: port ? [port] : [] }));
  const [tried, setTried] = useState(false);
  const title = at ? 'Edit a need' : 'New need';
  useUnapplied('description/need', title, useChanged(x));
  const name = x.name.trim();
  const problems = !name ? ['Give the need a name.'] : limitProblems(x).length ? limitProblems(x) : inputs.some((y) => y.id !== at && y.name.trim().toLowerCase() === name.toLowerCase()) ? [`There is a need ${name} already.`] : [];
  const submit = (e: FormEvent) => { e.preventDefault(); setTried(true); if (!problems.length) onSubmit({ ...x, name }); };
  return (
    <form className="callout stack" aria-label={title} noValidate onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onCancel(); }}>
      <h3>{title}</h3>
      <Editing><InputForm design={d} at={at ? inputs.findIndex((y) => y.id === at) + 1 : inputs.length + 1} value={x} ports={portsFor(d.deviceTypes ?? [], typeIds, 'receive')} typeIds={typeIds} onChange={setX} /></Editing>
      {!x.accepts.length && <p className="muted">The message can be chosen later, once it is described.</p>}
      <Problems title="Nothing was changed" problems={tried ? problems : []} />
      <div className="row">
        <Editing><button type="submit" className="btn primary">{at ? 'Change the need' : 'Add the need'}</button></Editing>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
