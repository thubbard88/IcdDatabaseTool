import { useId, useState, type ReactNode } from 'react';
import type { AnalogField } from '../../../core/analogEdit';
import { EXAMPLES } from '../../../core/discreteEdit';
import type { ShareGroup, ShareRow, Sharing, ValueSaid } from '../../../core/instances/shareHardware';
import type { SharedPin } from '../../../core/instances/types';
import { deviceOf } from '../../../core/instances/values';
import { list } from '../../../core/routing';
import { analogGroups, EMPTY } from '../../lib/hardware/part';
import { isChosen, needsReason, offeredOf, rowTitle, saidOf, sayOf, sayValue, typedProblem } from '../../lib/hardware/share';
import type { InstanceView } from '../../lib/instances/view';
import { FieldForm } from '../analog/FieldGroups';
import { PinBoxes, TypeOptions } from './PartEditor';

/** One of several answers. Until one is given, none is marked. */
export function Choose({ legend, value, options, onChange, children }: { legend: ReactNode; value: string | undefined; options: { value: string; label: ReactNode }[]; onChange: (value: string) => void; children?: ReactNode }) {
  const name = useId();
  return (
    <fieldset className="hw-set">
      <legend>{legend}</legend>
      <div>
        {options.map((o) => <label key={o.value} className="hw-choice"><input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} /><span>{o.label}</span></label>)}
      </div>
      {children}
    </fieldset>
  );
}

const OTHER = 'other';
const EACH = 'each';

/** One value that needs an answer: which one is shared, and what becomes of each LRU that has another. */
export function ShareRowCard({ view, group: g, row, x, onChange }: { view: InstanceView; group: ShareGroup; row: ShareRow; x: Sharing; onChange: (x: Sharing) => void }) {
  const said = saidOf(x, g.key, row.key);
  const joined = g.into !== undefined;
  const { choices, silent } = offeredOf(g, row);
  const chosen = said ? choices.findIndex((c) => isChosen(said, c.value)) : row.shared && !joined ? choices.findIndex((c) => isChosen({ value: row.shared!.value }, c.value)) : -1;
  const typed = !!said && Object.hasOwn(said, 'value') && chosen < 0;
  const [other, setOther] = useState(typed);
  const say = (v: ValueSaid | undefined) => onChange(sayValue(x, g.key, row.key, v));
  const title = rowTitle(g, row);
  const how = otherOf(g, row);
  const value = said?.each ? EACH : other || typed ? OTHER : chosen >= 0 ? String(chosen) : undefined;
  const pick = (v: string) => {
    setOther(v === OTHER);
    if (v === EACH) say({ each: {} });
    else if (v !== OTHER) say({ value: choices[Number(v)].value });
    // A figure with several boxes is given with its own button. Until then nothing is said.
    else say(how === 'analog' ? undefined : { value: how === 'pin' ? { ...EMPTY } : '' });
  };
  const waits = row.cells.filter((c) => c.differs && !c.differs.says);
  const wrong = typedProblem(x, g, row);
  // The question itself is said by what is on screen.
  const open = row.open && (said || !/ differs\. /.test(row.open)) ? row.open : undefined;
  return (
    <div className="hw-row">
      {joined ? <h5>{title}: the description says {row.shared?.text ?? 'nothing'}</h5> : (
        <Choose
          legend={title} value={value} onChange={pick}
          options={[
            ...choices.map((c, i) => ({ value: String(i), label: <><strong>{c.text}</strong> <span className="muted">{list(c.names)}{c.measured && '. Measured on one unit, so it may not hold for the others'}</span></> })),
            ...(how ? [{ value: OTHER, label: 'Another value' }] : []),
            ...(row.canStay ? [{ value: EACH, label: 'Leave it with each LRU' }] : []),
          ]}
        >
          {silent.length > 0 && <p className="muted">Not stated on {list(silent)}.</p>}
          {row.sameAmount && <p className="muted">These are the same amount, written in different ways. Choose the text.</p>}
          {row.ofWiring && <p className="muted">This is more of the wire in this aircraft than of the unit, so it may rather stay with each LRU.</p>}
          {value === OTHER && how && <Other view={view} group={g} row={row} title={title} how={how} said={said} onSay={(v) => say({ ...said, value: v })} onCancel={() => setOther(false)} />}
          {wrong && <p className="error" role="alert">{wrong}</p>}
          {said?.each && needsReason(g, row) && <Why label={`Why each LRU has its own ${title}`} value={said.each.reason ?? ''} onChange={(reason) => say({ each: { reason } })} />}
        </Choose>
      )}
      {row.shared && row.cells.filter((c) => c.differs).map((c) => (
        <LruAnswer key={c.device} name={c.name} text={c.text} shared={row.shared!.text} title={title} says={c.differs!.says} reason={said?.keep?.[c.device] ?? ''} onTake={() => say(sayOf(said, [c.device], 'take'))} onKeep={(keep) => say(sayOf(said, [c.device], { keep }))} />
      ))}
      {row.shared && waits.length > 1 && <div><button type="button" className="btn" onClick={() => say(sayOf(said, waits.map((c) => c.device), 'take'))}>{list(waits.map((c) => c.name))} take {row.shared.text}</button></div>}
      {open && <p className="warn">{open}</p>}
    </div>
  );
}

const Why = ({ label, value, onChange }: { label: string; value: string; onChange: (x: string) => void }) => (
  <label className="field"><span>{label}</span><input type="text" autoComplete="off" placeholder="Older part" value={value} onChange={(e) => onChange(e.target.value)} /></label>
);

function LruAnswer({ name, text, shared, title, says, reason, onTake, onKeep }: { name: string; text: string; shared: string; title: string; says?: 'takes' | 'keeps'; reason: string; onTake: () => void; onKeep: (reason: string) => void }) {
  const group = useId();
  return (
    <div className="hw-lru" role="group" aria-label={`${name}, ${title}`}>
      <strong>{name}</strong>
      <label className="hw-choice"><input type="radio" name={group} checked={says === 'takes'} onChange={onTake} /><span>takes {shared}</span></label>
      <label className="hw-choice"><input type="radio" name={group} checked={says === 'keeps'} onChange={() => onKeep(reason)} /><span>keeps {text}</span></label>
      {says === 'keeps' && <input type="text" autoComplete="off" aria-label={`Why ${name} keeps its own ${title}`} placeholder="Why, such as: older part" value={reason} onChange={(e) => onKeep(e.target.value)} />}
    </div>
  );
}

type How = 'text' | 'level' | 'type' | 'gender' | 'pin' | 'analog';
/** How another value than those of the LRUs is entered. The pins of an analog end follow its connector, so they are only chosen. */
function otherOf(g: ShareGroup, row: ShareRow): How | undefined {
  if (g.kind === 'discrete') return row.mode === undefined ? 'level' : 'text';
  if (g.kind === 'connector') return row.field === 'type' ? 'type' : row.field === 'gender' ? 'gender' : 'pin';
  return fieldOf(g, row) ? 'analog' : undefined;
}
function fieldOf(g: ShareGroup, row: ShareRow): AnalogField | undefined {
  if (row.field === 'pins') return undefined;
  const first = (field: string) => { const r = g.rows.find((y) => y.field === field && y.mode === row.mode); return (r?.shared?.value ?? r?.cells.find((c) => c.value !== undefined)?.value) as never; };
  // The filter is one field of the form and several here.
  const [key, part] = row.field === 'filter.response' || row.field === 'filter.order' ? ['filter', row.field.slice('filter.'.length)] : [row.field, undefined];
  const mode = { quantity: first('quantity'), end: { kind: first('kind'), wiring: first('wiring'), filter: { response: 'other' } } as never };
  const field = analogGroups(g.side!, mode, []).flatMap((y) => y.fields).find((f) => f.key === key);
  return part && field ? { key: row.field, label: row.label, parts: field.parts.filter((p) => p.name === part).map((p) => ({ ...p, name: '', optional: false })) } : field;
}

function Other({ view, group: g, row, title, how, said, onSay, onCancel }: { view: InstanceView; group: ShareGroup; row: ShareRow; title: string; how: How; said?: ValueSaid; onSay: (v: unknown) => void; onCancel: () => void }) {
  const { value } = said ?? {};
  const label = `Shared ${title}`;
  const [again, setAgain] = useState(false);
  const text = typeof value === 'string' ? value : '';
  if (how === 'text') return <label className="field"><span>{label}</span><input type="text" autoComplete="off" autoFocus placeholder={EXAMPLES[row.field] && `e.g. ${EXAMPLES[row.field]}`} value={text} onChange={(e) => onSay(e.target.value)} /></label>;
  if (how === 'pin') {
    const type = view.design.deviceTypes?.find((t) => t.id === deviceOf(view.design, row.cells[0].device)?.typeId);
    return <div className="hw-grid"><PinBoxes label={title} pin={(value as SharedPin | undefined) ?? EMPTY} ports={type?.ports.map((p) => p.id) ?? []} onChange={onSay} wrap={(box, k) => <label key={k} className="field"><span>{k}</span>{box}</label>} /></div>;
  }
  if (how !== 'analog') {
    return (
      <label className="field"><span>{label}</span>
        <select value={text} onChange={(e) => onSay(e.target.value)}>
          <option value="">{how === 'level' ? 'Not stated' : 'Choose'}</option>
          {how === 'type' ? <TypeOptions view={view} /> : how === 'gender' ? <><option value="pin">Pins</option><option value="socket">Sockets</option></> : <><option value="Ground">Ground</option><option value="Open">Open</option></>}
        </select>
      </label>
    );
  }
  if (value !== undefined && value !== null && !again) return <p>{row.shared?.text} <button type="button" className="sig-link" onClick={() => setAgain(true)}>Change it</button></p>;
  return <FieldForm field={fieldOf(g, row)!} name={g.name} value={value ?? undefined} onApply={(v) => { setAgain(false); onSay(v ?? null); }} onCancel={() => { if (again) setAgain(false); else onCancel(); }} />;
}
