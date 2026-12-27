import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { meaningRows, packedToday, resembling, usedText, type Resembling, type Wire } from '../../lib/descriptions/resembles';
import type { SignalPick } from '../../lib/descriptions/entry';
import type { InstanceView } from '../../lib/instances/view';
import { bracketed } from '../../../core/newSignal';
import { list, plural } from '../../../core/routing';
import type { Signal } from '../../../core/model/types';
import './resembles.css';
import { Editing } from '../readOnly/Editing';

/** How many are listed. The rest are counted, and can be chosen in the box above. */
const MOST = 4;

interface Props {
  view: InstanceView;
  value: SignalPick;
  /** What the word or frame says of this signal, as typed. */
  wire: Wire;
  /** Makes the signal the one in these bits. */
  onReuse: (id: string) => void;
  /** Goes back to a new signal, which is still as typed. */
  onNew: () => void;
  /** Focuses the box with the name of the new signal. */
  onName: () => void;
}

/** Signals that resemble the typed one, under the boxes of a signal. Nothing is chosen here without a button. */
export function Resembles({ view: { design: d, project }, value, wire, onReuse, onNew, onName }: Props) {
  const { id, form } = value;
  const chosen = id ? project.signals.find((s) => s.id === id) : undefined;
  const all = useMemo(() => (id ? [] : resembling(project, form.name)), [project, id, form.name]);
  const [open, setOpen] = useState<string>();
  const [alone, setAlone] = useState<string>();
  const opener = useRef<HTMLElement | null>(null);
  const heading = useId();
  const compared: Signal | undefined = open ? (chosen?.id === open ? chosen : all.find((x) => x.signal.id === open && !x.signal.retiredBy)?.signal) : undefined;
  const close = () => { setOpen(undefined); opener.current?.focus(); };
  const compare = (s: Signal, button: HTMLElement) => { opener.current = button; setOpen(open === s.id ? undefined : s.id); };
  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing || !compared) return;
    // The comparison only, not the form around it.
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const comparer = (s: Signal) => <button type="button" className="btn" aria-expanded={compared?.id === s.id} aria-label={`Compare with ${s.name}`} onClick={(e) => compare(s, e.currentTarget)}>Compare</button>;
  const same = all.find((x) => x.same && !x.signal.retiredBy) ?? all.find((x) => x.same);
  const name = bracketed(form.name);
  return (
    <div className="resembles" onKeyDown={escape}>
      <p className="sr-only" role="status">{all.length ? `${plural(all.length, 'signal resembles', 'signals resemble')} ${name}. ${same ? 'That name is taken.' : ''}` : ''}</p>
      {chosen && (
        <div className="row">
          <p>Reusing {chosen.name} <span className="mono muted">{chosen.id}</span>. The {wire.at.split(/[ ,]/)[0]} typed here is a packing of its own. {usedText(d, chosen.id)}</p>
          {comparer(chosen)}
          <Editing><button type="button" className="sig-link" onClick={() => { setOpen(undefined); onNew(); }}>Define a new signal instead</button></Editing>
        </div>
      )}
      {all.length > 0 && <>
        <h4>{same ? `The name ${same.signal.name} is taken` : 'Signals that resemble it'}</h4>
        <ul>
          {all.slice(0, MOST).map((x: Resembling) => (
            <li key={x.signal.id}>
              <div><strong>{x.signal.name}</strong> <span className="mono muted">{x.signal.id}</span> <span className="muted">{[x.signal.type, x.signal.unit, x.signal.range].filter(Boolean).join(' · ')}</span></div>
              <div>{x.why}</div>
              {x.signal.retiredBy
                ? <div className="warn">Retired and replaced by {x.signal.retiredBy}, so it is not offered. Its name is still taken.</div>
                : <>
                  <div className="muted">{usedText(d, x.signal.id)}</div>
                  <div className="row">
                    {comparer(x.signal)}
                    <Editing><button type="button" className="btn" aria-label={`Reuse existing definition ${x.signal.name}`} onClick={() => { setOpen(undefined); onReuse(x.signal.id); }}>Reuse existing definition</button></Editing>
                  </div>
                </>}
            </li>
          ))}
        </ul>
        {all.length > MOST && <p className="muted">{plural(all.length - MOST, 'more signal resembles', 'more signals resemble')} it. Type more of the name, or choose from the box above.</p>}
        <div className="row">
          <Editing><button type="button" className="btn" onClick={() => { setOpen(undefined); setAlone(form.name); if (same) onName(); }}>Create independent definition</button></Editing>
        </div>
        <p role="status" className={alone === form.name ? (same ? 'warn' : 'ok') : 'sr-only'}>
          {alone !== form.name ? '' : same ? `${same.signal.name} is taken. An independent definition needs a name of its own: type one in “Name of the new signal”.` : `${name} will be a new signal of its own. It shares nothing with those listed.`}
        </p>
      </>}
      {compared && <Comparison key={compared.id} d={d} project={project} signal={compared} value={value} wire={wire} heading={heading} onClose={close} />}
    </div>
  );
}

function Comparison({ d, project, signal: s, value, wire, heading, onClose }: { d: InstanceView['design']; project: InstanceView['project']; signal: Signal; value: SignalPick; wire: Wire; heading: string; onClose: () => void }) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus(); head.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const rows = meaningRows(s, value.form, value.values, wire.rate, wire.scale);
  const differs = rows.filter((x) => x.verdict === 'differs').map((x) => x.label.toLowerCase());
  const packed = useMemo(() => packedToday(project, d, s.id), [project, d, s.id]);
  const wires = [{ ...wire, at: `Typed here: ${wire.at}`, rate: wire.rate && `${wire.rate} Hz` }, ...packed];
  const cell = (label: string, text: string) => <td data-label={label}>{text || <span className="muted">Not stated</span>}</td>;
  return (
    <section className="resembles-compare" aria-labelledby={heading}>
      <h4 id={heading} ref={head} tabIndex={-1}>Compare with {s.name}</h4>
      <p className="muted">{usedText(d, s.id, 12)}</p>
      <h5>Meaning</h5>
      <p className={differs.length ? 'warn' : undefined}>
        {differs.length ? `The meaning differs in ${list(differs)}. That is a reason against reusing it.` : 'Nothing that can be compared differs in meaning. Read its description and requirements before you reuse it.'}
      </p>
      <table className="t resembles-table" aria-label={`Meaning, compared with ${s.name}`}>
        <thead><tr><th scope="col">Property</th><th scope="col">Typed here</th><th scope="col">{s.name}</th><th scope="col">Result</th></tr></thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.label}>
              <th scope="row">{x.label}</th>{cell('Typed here', x.typed)}{cell(s.name, x.existing)}
              <td data-label="Result" className={x.verdict === 'differs' ? 'warn' : x.verdict === 'none' ? 'muted' : undefined}>{x.said}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h5>Encoding on the wire</h5>
      <p>A difference here is no reason against reuse: one signal can be packed one way in one message and another way in the next.</p>
      {!packed.length && <p className="muted">It has no place in a word or frame yet.</p>}
      <table className="t resembles-table" aria-label={`Encoding on the wire, compared with ${s.name}`}>
        <thead><tr><th scope="col">Where</th><th scope="col">Bits</th><th scope="col">Scale, per count</th><th scope="col">Offset</th><th scope="col">Rate</th><th scope="col">Raw, byte order, SDI, SSM</th></tr></thead>
        <tbody>
          {wires.map((x, i) => (
            <tr key={i}>
              <th scope="row">{x.at}</th>{cell('Bits', x.bits)}{cell('Scale, per count', x.scale)}{cell('Offset', x.offset)}{cell('Rate', x.rate)}{cell('Raw, byte order, SDI, SSM', x.other)}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row"><button type="button" className="btn" onClick={onClose}>Close the comparison</button></div>
    </section>
  );
}
