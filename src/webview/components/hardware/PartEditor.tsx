import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { contactIds, totalContacts } from '../../../core/connectorFace';
import { connectorLibrary, FAMILIES, FAMILY_GROUP, findType } from '../../../core/connectorTypes';
import { EXAMPLES } from '../../../core/discreteEdit';
import { partsOf, type Part, type Side } from '../../../core/instances/hardware';
import { fieldText, hardwareUsers } from '../../../core/instances/hardwareUse';
import { compareRevisions } from '../../../core/instances/revisionCompare';
import { editInterface } from '../../../core/instances/revisions';
import { trialIds } from '../../../core/instances/sharedEdit';
import type { Edited, InstanceDesign, InterfaceRevision, NewId, SharedPin } from '../../../core/instances/types';
import type { ConnectorType, DeviceType } from '../../../core/model/types';
import { list } from '../../../core/routing';
import { cleaned, EMPTY, limitProblem, openable, partProblems, PROTOCOL, putPart, rowLabels, withMode, withRow, type EndPart } from '../../lib/hardware/part';
import type { InstanceView } from '../../lib/instances/view';
import { applied, leaving } from '../../lib/openEdits';
import { Field } from '../descriptions/Field';
import { Problems } from '../instances/Revisions';
import { changeAll, SharedEdit } from '../instances/SharedEdit';
import { Editing } from '../readOnly/Editing';
import { ChipGroup } from '../ui';
import { useUnapplied } from '../Unapplied';
import { AnalogMode } from './AnalogMode';
import './hardware.css';

/** The key of the forms for the hardware of a description. One of them is open at a time. */
export const HARDWARE_EDIT = 'description/hardware';
const DIRECTIONS = ['In', 'Out', 'In / out', 'Return', 'Shield'];
const USES = ['Power', 'Shield'];

/** Enter in a box applies the form. It is no <form>, as the figures of an analog end are forms of their own in it. */
export const onEnter = (submit: () => void, cancel: () => void) => (e: KeyboardEvent) => {
  if (e.nativeEvent.isComposing || e.defaultPrevented) return;
  if (e.key === 'Escape') { e.stopPropagation(); cancel(); }
  const box = e.target as HTMLElement;
  if (e.key === 'Enter' && box instanceof HTMLInputElement && box.type === 'text' && !box.closest('form')) { e.preventDefault(); submit(); }
};

/** Enters a connector, a discrete end or an analog end of a draft revision, or changes one. Where LRUs use it, what the edit does to them is shown first. */
export function PartEditor({ view, revision: r, type, part: first, allow, onDone, onCancel }: { view: InstanceView; revision: InterfaceRevision; type: DeviceType; part: Part; /** What the reader came to let each LRU set. It is on the list already, and is stored with Apply. */ allow?: string[]; onDone: (said: string) => void; onCancel: () => void }) {
  const { design: d } = view;
  const connectors = useMemo(() => partsOf(r.hardware).flatMap((x) => (x.kind === 'connector' ? [x] : [])), [r.hardware]);
  const [asked] = useState(() => { const can = openable(first, connectors.map((c) => c.ref)); return (allow ?? []).filter((f) => can.includes(f) && !first.configurable.includes(f)); });
  const [p, setP] = useState<Part>(asked.length ? { ...first, configurable: [...first.configurable, ...asked] } : first);
  const [at, setAt] = useState(0);
  const [tried, setTried] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  const [review, setReview] = useState<{ edit: (d: InstanceDesign, newId: NewId) => Edited; lines: string[]; own: string[] }>();
  const box = useRef<HTMLDivElement>(null);
  const isNew = !first.id;
  const title = isNew ? `Add ${first.kind === 'connector' ? 'a connector' : first.kind === 'discrete' ? 'a discrete end' : 'an analog end'}` : `Edit ${first.name}`;
  // What came with the link is not stored either, so it is compared with the part as it is stored.
  const [stored] = useState(() => JSON.stringify(first));
  useUnapplied('description/hardware', title, JSON.stringify(p) !== stored, onCancel);
  useEffect(() => {
    const to = box.current?.querySelector<HTMLElement>(allow ? '[data-allow]' : 'input, select');
    if (allow) to?.scrollIntoView?.({ block: 'center' });
    to?.focus(allow && { preventScroll: true });
  }, []);
  const problems = tried ? partProblems(r.hardware, p) : {};
  // The first box that is wrong takes the focus, once it is marked.
  useEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);
  const change = (next: Part) => { setP(next); setReview(undefined); setFailed([]); };

  const submit = () => leaving(() => {
    setTried((n) => n + 1);
    const wrong = partProblems(r.hardware, p);
    if (Object.keys(wrong).length) {
      // A box of another mode has to be drawn before it can be mended.
      const other = p.kind === 'connector' ? undefined : Object.keys(wrong).map((k) => /^(?:row|field|mode)\.(\d+)/.exec(k)?.[1]).find((x) => x !== undefined);
      if (other !== undefined && !Object.keys(wrong).some((k) => k.includes(`.${at}`))) setAt(Number(other));
      return;
    }
    const part = cleaned(p, isNew ? undefined : first);
    const edit = (x: InstanceDesign, newId: NewId) => editInterface(x, r.id, (c) => ({ ...c, hardware: putPart(c.hardware, structuredClone(part)) }), newId);
    const trial = edit(d, trialIds());
    if (trial.problems.length) return setFailed(trial.problems);
    const users = hardwareUsers(d, r.id).parts.find((x) => x.part.id === part.id)?.users ?? [];
    if (users.length) {
      const now = trial.design.interfaces.flatMap((x) => x.revisions).find((x) => x.id === r.id)!;
      return setReview({ edit, lines: compareRevisions(trial.design, r, now).hardware, own: users.flatMap((u) => u.own.map((o) => `${u.name} keeps its own ${o.label}: ${o.text}.`)) });
    }
    const done = view.run(edit);
    if (done.problems.length) return setFailed(done.problems);
    finish(part.name);
  }, 'field');
  const finish = (name: string) => { applied(HARDWARE_EDIT); onDone(`${isNew ? 'Added' : 'Changed'} ${name}. Undo takes it back.`); };

  const mode = p.kind === 'connector' ? undefined : p.modes[Math.min(at, p.modes.length - 1)];
  const now = mode && p.kind !== 'connector' ? p.modes.indexOf(mode as never) : 0;
  return (
    <div className="stack">
      <div ref={box} role="form" aria-label={title} className="hw-form" onKeyDown={onEnter(submit, () => leaving(onCancel, HARDWARE_EDIT, 'field'))}>
        <h3>{title}</h3>
        <Editing>
          {p.kind === 'connector' ? <ConnectorHead view={view} part={p} problems={problems} onChange={change} /> : <EndHead part={p} type={type} fixed={!isNew} problems={problems} onChange={change} />}
          {p.kind === 'connector' && <Pins view={view} part={p} type={type} onChange={change} />}
          {p.kind !== 'connector' && mode && (
            <fieldset className="hw-set">
              <legend>Modes</legend>
              <div className="row">
                {p.modes.length > 1 && <ChipGroup label="Mode" value={String(now)} onChange={(x) => leaving(() => setAt(Number(x)), 'field')} options={p.modes.map((m, i) => ({ value: String(i), label: m.name || `Mode ${i + 1}` }))} />}
                <button type="button" className="btn" title="It begins with the values of the mode on screen" onClick={() => leaving(() => { change(withMode(p, now)); setAt(p.modes.length); }, 'field')}>Add a mode</button>
                {p.modes.length > 1 && <button type="button" className="btn" onClick={() => { change({ ...p, modes: p.modes.filter((_, i) => i !== now) } as Part); setAt(0); }}>Remove {mode.name || 'this mode'}</button>}
              </div>
              <div className="hw-grid">
                <Field label="Name of the mode" problem={problems[`mode.${now}`]}>{(about) => <input {...about} type="text" autoComplete="off" value={mode.name} onChange={(e) => change({ ...p, modes: p.modes.map((m, i) => (i === now ? { ...m, name: e.target.value } : m)) } as Part)} />}</Field>
              </div>
              {p.kind === 'discrete' ? <Rows part={p} at={now} problems={problems} onChange={change} />
                : <AnalogMode key={now} view={view} part={p} at={now} revision={r} connectors={connectors} problems={problems} onChange={change} />}
            </fieldset>
          )}
          {p.kind === 'discrete' && <Wires view={view} part={p} connectors={connectors} problems={problems} onChange={change} />}
          <Open part={p} asked={asked} arrived={!!allow} then={hardwareUsers(d, r.id).parts.some((x) => x.part.id === p.id && x.users.length) ? `, then ${changeAll(d, [r.id])}. Then` : ', then'} connectors={connectors.map((c) => c.ref)} onChange={change} />
        </Editing>
        <Problems title="Nothing was changed" problems={failed} />
        {Object.keys(problems).length > 0 && <p role="status" className="error">Not applied yet. Mend what is marked: {[...new Set(Object.values(problems))].join(' ')}</p>}
        <div className="row">
          <Editing><button type="button" className="btn primary" onClick={submit}>{isNew ? 'Add it' : 'Apply'}</button></Editing>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </div>
      {review && (
        <SharedEdit view={view} revisionId={r.id} edit={review.edit} onApplied={() => finish(p.name.trim() || first.name)} onCancel={() => setReview(undefined)}>
          <div>
            <h4>What changes in {first.name}</h4>
            {review.lines.length ? <ul className="edit-list">{review.lines.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="muted">Nothing.</p>}
            {review.own.length > 0 && <ul className="edit-list" aria-label="Own values that stay">{review.own.map((x) => <li key={x}>{x}</li>)}</ul>}
          </div>
        </SharedEdit>
      )}
    </div>
  );
}

type Of<K extends Part['kind']> = Extract<Part, { kind: K }>;
interface Props<K extends Part['kind']> { part: Of<K>; problems: Record<string, string>; onChange: (p: Part) => void }

export function TypeOptions({ view }: { view: InstanceView }) {
  const lib = connectorLibrary(view.project);
  return FAMILIES.map((f) => {
    const of = lib.filter((t: ConnectorType) => t.family === f);
    return of.length > 0 && <optgroup key={f} label={FAMILY_GROUP[f]}>{of.map((t) => <option key={t.id} value={t.id}>{t.label}, {totalContacts(t)} contacts</option>)}</optgroup>;
  });
}
/** Said at a box that may stay empty, so that nobody is surprised by the name. */
const takes = (value: string, port: string) => (!value.trim() && port ? `Left empty, it is called ${port}, as the port.` : undefined);
const Name = ({ part: p, like, onChange }: { part: Part; like: string; onChange: (p: Part) => void }) => (
  <Field label="Name" hint={p.kind === 'connector' ? undefined : takes(p.name, p.port)}>{(about) => <input {...about} type="text" autoComplete="off" placeholder={like} value={p.name} onChange={(e) => onChange({ ...p, name: e.target.value })} />}</Field>
);

function ConnectorHead({ view, part: p, problems, onChange }: Props<'connector'> & { view: InstanceView }) {
  return (
    <div className="hw-grid">
      <Field label="Connector" problem={problems.ref} hint="What it is called on the unit">{(about) => <input {...about} type="text" autoComplete="off" placeholder="J1" value={p.ref} onChange={(e) => onChange({ ...p, ref: e.target.value })} />}</Field>
      <Name part={p} like={p.ref || 'Main connector'} onChange={onChange} />
      <Field label="Type" problem={problems.type}>{(about) => <select {...about} value={p.type} onChange={(e) => onChange({ ...p, type: e.target.value })}><option value="">Choose</option>{p.type && !findType(connectorLibrary(view.project), p.type) && <option value={p.type}>{p.type} (not in the library)</option>}<TypeOptions view={view} /></select>}</Field>
      <Field label="Contacts" problem={problems.gender}>{(about) => <select {...about} value={p.gender} onChange={(e) => onChange({ ...p, gender: e.target.value as 'pin' })}><option value="">Choose</option><option value="pin">Pins</option><option value="socket">Sockets</option></select>}</Field>
    </div>
  );
}

/** Name, port or use, and direction of one contact. */
export function PinBoxes({ label, pin, ports, onChange, wrap }: { label: string; pin: SharedPin; ports: string[]; onChange: (x: SharedPin) => void; wrap: (box: ReactNode, title: string) => ReactNode }) {
  const { port, use, ...rest } = pin;
  const of = port !== undefined ? `port ${port}` : use ? `use ${use}` : '';
  const uses = [...new Set([...USES, ...(use ? [use] : [])])];
  const set = (v: string) => onChange({ ...rest, ...(v.startsWith('port ') ? { port: v.slice(5) } : v ? { use: v.slice(4) } : {}) });
  return (
    <>
      {wrap(<input type="text" autoComplete="off" aria-label={`Signal name of ${label}`} value={pin.name} onChange={(e) => onChange({ ...pin, name: e.target.value })} />, 'Signal name')}
      {wrap(
        <select aria-label={`Port or use of ${label}`} value={of} onChange={(e) => set(e.target.value)}>
          <option value="">Not stated</option>
          <optgroup label="Port">{[...new Set([...ports, ...(port ? [port] : [])])].map((x) => <option key={x} value={`port ${x}`}>{x}</option>)}</optgroup>
          <optgroup label="Use">{uses.map((x) => <option key={x} value={`use ${x}`}>{x}</option>)}</optgroup>
        </select>, 'Port or use')}
      {wrap(
        <select aria-label={`Direction of ${label}`} value={pin.direction} onChange={(e) => onChange({ ...pin, direction: e.target.value })}>
          <option value="">Not stated</option>
          {[...new Set([...DIRECTIONS, ...(pin.direction ? [pin.direction] : [])])].map((x) => <option key={x} value={x}>{x}</option>)}
        </select>, 'Direction')}
    </>
  );
}

function Pins({ view, part: p, type, onChange }: { view: InstanceView; part: Of<'connector'>; type: DeviceType; onChange: (p: Part) => void }) {
  const known = findType(connectorLibrary(view.project), p.type);
  const ids = known ? contactIds(known) : [];
  const lost = Object.keys(p.pins).filter((c) => !ids.includes(c));
  const ports = type.ports.map((x) => x.id);
  if (!known) return <p className="muted">Choose the type to enter its pins.</p>;
  return (
    <div>
      <p className="muted">The wire of a pin, and where it goes, are entered on each installed LRU. An empty row says nothing.</p>
      {lost.length > 0 && <p className="warn">{known.label} does not have {lost.length === 1 ? 'pin' : 'pins'} {lost.join(', ')}. Empty {lost.length === 1 ? 'that row' : 'those rows'}, or choose another type.</p>}
      <div className="scroll-x hw-pins" tabIndex={0} role="region" aria-label="Pins of the connector">
        <table className="t" aria-label="Pins">
          <thead><tr><th scope="col">Pin</th><th scope="col">Signal name</th><th scope="col">Port or use</th><th scope="col">Direction</th></tr></thead>
          <tbody>
            {[...lost, ...ids].map((c) => (
              <tr key={c}>
                <th scope="row">{c}</th>
                <PinBoxes label={`pin ${c}`} pin={p.pins[c] ?? EMPTY} ports={ports} onChange={(x) => onChange({ ...p, pins: { ...p.pins, [c]: x } })} wrap={(b, k) => <td key={k}>{b}</td>} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The port and what the end is. What an end is follows from a port that works one way, and stays once the end is there. */
function EndHead({ part: p, type, fixed, problems, onChange }: { part: EndPart; type: DeviceType; fixed: boolean; problems: Record<string, string>; onChange: (p: Part) => void }) {
  const protocol = PROTOCOL[p.kind];
  const ports = type.ports.filter((x) => x.protocol === protocol || x.id === p.port);
  const wayOf = (id: string) => type.ports.find((x) => x.id === id)?.direction;
  const sideOf = (id: string): Side | undefined => ({ Transmit: 'source', Receive: 'receiver' } as Record<string, Side>)[wayOf(id) ?? ''];
  const turned = (side: Side | '', port = p.port): Part => (side === p.side ? { ...p, port } : p.kind === 'discrete'
    ? { ...p, port, side: side as Side, modes: p.modes.map((m) => ({ ...m, rows: [] })), wires: p.wires.map(({ unpowered: _u, ...w }) => w) } : { ...p, port, side: side as Side });
  return (
    <div className="hw-grid">
      <Field label="Port" problem={problems.port} hint={ports.length ? undefined : `${type.name} has no port for ${protocol}. Add it with Edit ports.`}>
        {(about) => <select {...about} value={p.port} onChange={(e) => onChange(fixed ? { ...p, port: e.target.value } : turned(sideOf(e.target.value) ?? p.side, e.target.value))}><option value="">Choose</option>{ports.map((x) => <option key={x.id} value={x.id}>{x.id}{x.direction ? `, ${x.direction.toLowerCase()}` : ''}</option>)}</select>}
      </Field>
      {fixed || sideOf(p.port) === p.side && p.side ? <div className="field"><span>It is</span><div className="readonly">{p.side === 'source' ? 'An output' : 'A receiver'}</div></div>
        : <Field label="It is" problem={problems.side}>{(about) => <select {...about} value={p.side} onChange={(e) => onChange(turned(e.target.value as Side))}><option value="">Choose</option><option value="source">An output</option><option value="receiver">A receiver</option></select>}</Field>}
      <Name part={p} like="e.g. Enable" onChange={onChange} />
    </div>
  );
}

function Rows({ part: p, at, problems, onChange }: Props<'discrete'> & { at: number }) {
  const m = p.modes[at];
  const set = (label: string, v: string) => onChange({ ...p, modes: p.modes.map((x, i) => (i === at ? { ...x, rows: withRow(x.rows, label, v) } : x)) });
  return (
    <fieldset className="hw-set">
      <legend>Electrical properties</legend>
      {!p.side && <p className="muted">Choose the port and what it is first.</p>}
      <div className="hw-grid">
        {rowLabels(p.side, m.rows).map((label) => {
          const value = m.rows.find(([k]) => k === label)?.[1] ?? '';
          return <Field key={label} label={label} problem={problems[`row.${at}.${label}`] ?? limitLater(label, value, problems)}>{(about) => <input {...about} type="text" autoComplete="off" placeholder={EXAMPLES[label] && `e.g. ${EXAMPLES[label]}`} value={value} onChange={(e) => set(label, e.target.value)} />}</Field>;
        })}
      </div>
    </fieldset>
  );
}
/** After the first attempt each box says at once whether it can be read. */
const limitLater = (label: string, value: string, problems: Record<string, string>) => (Object.keys(problems).length ? limitProblem(label, value) : undefined);

const LEVELS = <><option value="">Not stated</option><option value="Ground">Ground</option><option value="Open">Open</option></>;
function Wires({ view, part: p, connectors, problems, onChange }: Props<'discrete'> & { view: InstanceView; connectors: Of<'connector'>[] }) {
  const lib = connectorLibrary(view.project);
  type Wire = (typeof p.wires)[number];
  const put = (i: number, w: Wire) => onChange({ ...p, wires: p.wires.map((x, j) => (j === i ? w : x)) });
  const state = (i: number, w: Wire, field: 'activeState' | 'unpowered', v: string) => { const { [field]: _old, ...rest } = w; put(i, v ? { ...rest, [field]: v } as Wire : rest); };
  return (
    <fieldset className="hw-set">
      <legend>Wires</legend>
      {p.wires.map((w, i) => {
        const of = p.wires.length > 1 ? ` of wire ${i + 1}` : '';
        const c = connectors.find((x) => x.id === w.contact?.connector);
        const known = c && findType(lib, c.type);
        const pins = [...new Set([...(known ? contactIds(known) : []), ...(w.contact?.pin ? [w.contact.pin] : [])])];
        return (
          <div key={i} className="hw-grid" role="group" aria-label={`Wire ${i + 1}`}>
            <Field label={`Name of wire ${i + 1}`} hint={takes(w.name, p.port)}>{(about) => <input {...about} type="text" autoComplete="off" placeholder="e.g. Enable" value={w.name} onChange={(e) => put(i, { ...w, name: e.target.value })} />}</Field>
            <Field label="Active when the wire is">{(about) => <select {...about} aria-label={`Active when the wire is${of}`} value={w.activeState ?? ''} onChange={(e) => state(i, w, 'activeState', e.target.value)}>{LEVELS}</select>}</Field>
            {p.side === 'source' && <Field label="Without power it is">{(about) => <select {...about} aria-label={`Without power it is${of}`} value={w.unpowered ?? ''} onChange={(e) => state(i, w, 'unpowered', e.target.value)}>{LEVELS}</select>}</Field>}
            <Field label="Connector" hint={connectors.length ? undefined : 'Add the connector to the description first.'}>
              {(about) => <select {...about} aria-label={`Connector${of}`} value={w.contact?.connector ?? ''} onChange={(e) => { const { contact: _c, ...rest } = w; put(i, e.target.value ? { ...rest, contact: { connector: e.target.value, pin: '' } } : rest); }}><option value="">Not stated</option>{connectors.map((x) => <option key={x.id} value={x.id}>{x.ref}</option>)}</select>}
            </Field>
            {w.contact && <Field label="Pin" problem={problems[`wire.${i}.pin`]}>{(about) => <select {...about} aria-label={`Pin${of}`} value={w.contact!.pin} onChange={(e) => put(i, { ...w, contact: { ...w.contact!, pin: e.target.value } })}><option value="">Choose</option>{pins.map((x) => <option key={x} value={x}>{x}</option>)}</select>}</Field>}
            {p.wires.length > 1 && <button type="button" className="btn" onClick={() => onChange({ ...p, wires: p.wires.filter((_, j) => j !== i) })}>Remove wire {i + 1}</button>}
          </div>
        );
      })}
      <div><button type="button" className="btn" onClick={() => onChange({ ...p, wires: [...p.wires, { id: '', name: '' }] })}>Add a wire</button></div>
    </fieldset>
  );
}

/** Which fields an LRU may set for itself. Few are chosen of many, so those that are not chosen are in a list to choose from. */
function Open({ part: p, asked, arrived, then, connectors, onChange }: { part: Part; asked: string[]; /** A link led to this list. */ arrived: boolean; /** What follows Apply before the way back. */ then: string; connectors: string[]; onChange: (p: Part) => void }) {
  const chooser = useRef<HTMLSelectElement>(null);
  const more = openable(p, connectors).filter((f) => !p.configurable.includes(f));
  const added = asked.filter((f) => p.configurable.includes(f)).map((f) => fieldText(p, f));
  return (
    <fieldset className="hw-set">
      <legend>Each LRU may set its own</legend>
      <p className="muted">An LRU can have another value only of a field that is here, and has to say why.</p>
      {arrived && <p data-allow tabIndex={-1} className={added.length ? 'warn' : 'muted'}>{added.length ? `${list(added)} ${added.length === 1 ? 'is' : 'are'} added here and not stored yet. Choose Apply${then} go back.` : 'Choose here what each LRU may set.'}</p>}
      <div className="row">
        {p.configurable.map((f) => (
          <span key={f} className="row inst-accepts">{fieldText(p, f)}<button type="button" className="btn inst-small" aria-label={`No LRU may set ${fieldText(p, f)}`} onClick={() => { onChange({ ...p, configurable: p.configurable.filter((x) => x !== f) }); chooser.current?.focus(); }}>Remove</button></span>
        ))}
        <label className="field"><span>Let each LRU set</span><select ref={chooser} value="" onChange={(e) => e.target.value && onChange({ ...p, configurable: [...p.configurable, e.target.value] })}><option value="">{p.configurable.length ? 'Add another field' : 'Choose a field'}</option>{more.map((f) => <option key={f} value={f}>{fieldText(p, f)}</option>)}</select></label>
      </div>
    </fieldset>
  );
}
