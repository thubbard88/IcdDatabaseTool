import { useRef, useState } from 'react';
import { beginDraft } from '../../lib/addSignalSession';
import { deliveriesOf, summaryOf } from '../../../core/delivered';
import { perSecond } from '../../../core/sampling';
import { leaving } from '../../lib/openEdits';
import { useProject } from '../../model/store';
import { rowProps, useRows } from '../inspector/rows';
import type { Message, Signal } from '../../../core/model/types';
import { ChangeMany } from './ChangeMany';
import './values.css';
import { Editing } from '../readOnly/Editing';
import { useDone } from '../useDone';

const TONE = { meets: 'ok', fails: 'error', unknown: 'muted' } as const;

/** The signals of a message, each with a way to change what it needs and how it is sent. `open` is held by the caller, so the frame inspector can open one too. */
export function SignalTable({ message, signals, open, onOpen, selected, onSelect }: { message: Message; signals: Signal[]; open?: string; onOpen: (id?: string) => void; /** The one whose properties are shown. */ selected?: string; onSelect: (id?: string) => void }) {
  const { project, opening, source } = useProject();
  const [many, setMany] = useState(false);
  const [said, setSaid] = useDone();
  const { list, tab } = useRows({ screen: 'messages', selected, places: signals.map((s) => [s.id, s.id] as const), onSelect });
  const line = useRef<HTMLParagraphElement>(null);
  const several = useRef<HTMLButtonElement>(null);
  // What few signals have takes a column only where one of these has it.
  const has = { endToEnd: signals.some((s) => s.endToEndMs !== undefined), bandwidth: signals.some((s) => s.bandwidthHz !== undefined), fastest: signals.some((s) => s.maxRate !== undefined) };
  const pick = (id?: string) => {
    setSaid('');
    setMany(false);
    onOpen(id);
  };
  const tell = (text: string) => {
    setSaid(text);
    line.current?.focus();
  };
  return (
    <section className="panel">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 8 }}>
        <h2>Logical layer · signal requirements</h2>
        <div className="row">
          <Editing>{signals.length > 1 && <button ref={several} type="button" className="msg-btn plain" aria-expanded={many} onClick={() => leaving(() => { pick(); setMany(!many); }, 'many', 'sent', 'signal')}>Set rate or delay of several signals</button>}
          <button type="button" className="msg-btn plain" onClick={() => beginDraft(project, { opening, folder: source.folder }, { screen: 'messages', param: message.id }, { messageId: message.id })}>Add signal from catalogue</button></Editing>
        </div>
      </div>
      <p style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.5, marginBottom: 10, maxWidth: 760 }}>
        The table shows what each signal needs, and under As sent whether every bus meets it. The end-to-end delay is judged on Timing. Select a row to see everything about a signal beside the page. <strong>Edit</strong> opens it with what it needs beside what each bus sends, and either can be changed there. A signal is shared by every message that holds it. Once it is committed its specification is fixed, and a change makes a new signal with a new ID.
      </p>
      <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'} style={{ fontSize: 13 }}>{said}</p>
      <div className="scroll-x" data-scroll="signals">
        <table className="t msg-signals" {...list}>
          <thead>
            <tr>
              <th scope="col" style={{ width: '16%' }}>Signal</th>
              <th scope="col" style={{ width: '8%' }}>Change</th>
              <th scope="col" style={{ width: '6%' }}>Type</th>
              <th scope="col" style={{ width: '6%' }}>Unit</th>
              <th scope="col" style={{ width: '11%' }}>Required range</th>
              <th scope="col" style={{ width: '9%' }}>Required resolution</th>
              <th scope="col" style={{ width: '6%' }}>Required rate</th>
              <th scope="col" style={{ width: '12%' }}>As sent</th>
              <th scope="col" style={{ width: '7%' }}>Specified delay</th>
              {has.endToEnd && <th scope="col" style={{ width: '7%' }}>End-to-end limit</th>}
              {has.bandwidth && <th scope="col" style={{ width: '7%' }}>Bandwidth</th>}
              {has.fastest && <th scope="col" style={{ width: '7%' }}>Fastest change</th>}
            </tr>
          </thead>
          <tbody>
            {signals.length === 0 && <tr><td colSpan={12} className="muted">No signals in this message yet.</td></tr>}
            {signals.map((s) => {
              const sum = summaryOf(deliveriesOf(project, message.id, s));
              return (
                <tr key={s.id} {...rowProps(s.id, s.id, s.id === selected, s.id === tab)} data-open={s.id === open || undefined}>
                  <th scope="row">
                    <div>{s.name}</div>
                    <div className="mono muted" style={{ fontWeight: 400 }}>{s.id}</div>
                  </th>
                  <td><Editing><button type="button" className="msg-btn accent" data-edit={s.id} aria-label={`Edit ${s.name}`} aria-expanded={s.id === open} onClick={() => leaving(() => pick(s.id === open ? undefined : s.id), 'many', 'sent', 'signal')}>Edit</button></Editing></td>
                  <td>{s.type}</td>
                  <td>{s.unit}</td>
                  <td>{s.range}</td>
                  <td>{s.resolution}</td>
                  <td>{s.onChange ? 'On change' : s.rateHz !== undefined ? `${s.rateHz} Hz` : ''}</td>
                  <td className={TONE[sum.verdict]}>{sum.text}</td>
                  <td>{s.latencyMs !== undefined ? `${s.latencyMs} ms` : ''}</td>
                  {has.endToEnd && <td>{s.endToEndMs !== undefined ? `${s.endToEndMs} ms` : ''}</td>}
                  {has.bandwidth && <td>{s.bandwidthHz !== undefined ? `${s.bandwidthHz} Hz` : ''}</td>}
                  {has.fastest && <td>{s.maxRate !== undefined ? `${s.maxRate} ${perSecond(s.unit)}` : ''}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {many && <ChangeMany message={message} signals={signals} onClose={() => { setMany(false); several.current?.focus(); }} onDone={(text) => { setMany(false); tell(text); }} />}
    </section>
  );
}
