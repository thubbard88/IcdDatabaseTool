import { useEffect, useRef, useState } from 'react';
import { deliveriesOf, latencyRow, needsOf } from '../../../core/delivered';
import { fixedIn } from '../../../core/editSignal';
import type { SignalForm } from '../../../core/newSignal';
import { Go } from '../../lib/router';
import { pathsOf, untimedOf } from '../../../core/shared';
import { leaving } from '../../lib/openEdits';
import { useProject } from '../../model/store';
import type { Signal } from '../../../core/model/types';
import { SignalChange, wayText } from '../logical/SignalChange';
import { SentEditor } from './SentEditor';
import { ValueRows } from './ValueRows';
import { Editing } from '../readOnly/Editing';
import { useDone } from '../useDone';

type Changing = { what: 'need'; carried?: Partial<SignalForm> } | { what: 'sent'; key: string };

/** One signal of a message: what it needs on one side, what each bus delivers on the other, and a way to change either. */
export function SignalValues({ messageId, signal: s, note = '', onClose, onReplaced }: { messageId: string; signal: Signal; /** What has just happened to it. */ note?: string; onClose: () => void; /** The need moved to a new signal. */ onReplaced: (id: string) => void }) {
  const { project: p } = useProject();
  const [changing, setChanging] = useState<Changing>();
  const [said, setSaid] = useDone(note);
  const line = useRef<HTMLParagraphElement>(null);
  const box = useRef<HTMLElement>(null);
  const asker = useRef<HTMLElement | null>(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    box.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  const start = (what: Changing, from?: HTMLElement) => {
    asker.current = from ?? asker.current;
    setSaid('');
    setChanging(what);
  };
  const close = () => {
    setChanging(undefined);
    asker.current?.focus();
  };
  const toggle = (what: Changing, open: boolean, from: HTMLElement) => leaving(() => (open ? close() : start(what, from)), 'sent', 'signal');
  const tell = (text: string) => {
    setSaid(text);
    line.current?.focus();
  };
  const deliveries = deliveriesOf(p, messageId, s);
  const paths = pathsOf(p);
  const fixed = fixedIn(p, s.id);

  return (
    <section ref={box} tabIndex={-1} className="values" aria-label={`${s.name}: required and sent`}>
      <div className="values-head">
        <h3>{s.name} <span className="mono muted">{s.id}</span></h3>
        <button type="button" className="btn" onClick={() => leaving(onClose, 'sent', 'signal')}>Close</button>
      </div>
      <p ref={line} tabIndex={-1} role="status" className={said ? 'ok' : 'sr-only'}>{said}</p>
      <div className="values-sides">
        <div className={'values-side need' + (changing?.what === 'need' ? ' open' : '')} role="group" aria-label="Required, logical layer">
          <h4>Required <span className="muted">· logical layer</span></h4>
          <p className="secondary">What the signal has to achieve, wherever it is used.</p>
          <dl className="values-kv">
            {needsOf(s).map((n) => <div key={n.key} style={{ display: 'contents' }}><dt>{n.label}</dt><dd>{n.value ?? <span className="warn">Not stated</span>}</dd></div>)}
          </dl>
          <Editing>{!s.retiredBy && <div className="row"><button type="button" className="btn primary" aria-expanded={changing?.what === 'need'} onClick={(e) => toggle({ what: 'need' }, changing?.what === 'need', e.currentTarget)}>Change what is required</button></div>}</Editing>
          <p className="muted">{wayText(p, s)}{fixed && !s.retiredBy && ' You enter the new values first, then see what follows before anything changes.'}</p>
        </div>
        <div className="values-sent">
          {deliveries.length === 0 && <div className="values-side"><h4>Sent <span className="muted">· physical layer</span></h4><p className="secondary">No bus carries this signal in this message yet. Put the message on a bus under Physical layer below.</p></div>}
          {deliveries.map((d) => {
            const late = latencyRow(paths, s, d, untimedOf(p));
            const open = changing?.what === 'sent' && changing.key === d.key;
            return (
              <div key={d.key} className={'values-side' + (open ? ' open' : '')} role="group" aria-label={`Sent on ${d.at}`}>
                <h4>Sent on {d.at}{d.realization.example && ' (example)'} <span className="muted">· physical layer</span></h4>
                <ValueRows rows={[...d.rows, ...(late ? [late] : [])]} label={`${s.name} as sent on ${d.at}`} />
                <div className="row">
                  {d.frame ? <Editing><button type="button" className="btn primary" aria-expanded={open} aria-label={`Change what is sent on ${d.at}`} onClick={(e) => toggle({ what: 'sent', key: d.key }, open, e.currentTarget)}>Change what is sent</button></Editing>
                    : <Go to="analog" param={d.realization.bus} target={{ realization: d.realization.id, channel: d.channel!.id }} className="btn">Change the analog channel</Go>}
                </div>
                {open && d.frame && (
                  <SentEditor
                    signal={s} realization={d.realization} frame={d.frame} at={d.at} onClose={close}
                    onApplied={() => { setChanging(undefined); tell(`Applied on ${d.at}. What ${s.name} needs is unchanged.`); }}
                    onNeed={(carried) => start({ what: 'need', carried })}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
      {changing?.what === 'need' && !s.retiredBy && (
        <SignalChange
          key={JSON.stringify(changing.carried ?? {})} signal={s} carried={changing.carried} onClose={close}
          onDone={(id) => {
            setChanging(undefined);
            if (id === s.id) tell(`Changed what ${s.name} needs. What each bus sends is unchanged, and is compared with it here.`);
            else onReplaced(id);
          }}
        />
      )}
    </section>
  );
}
