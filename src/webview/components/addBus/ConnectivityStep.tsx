import { useMemo } from 'react';
import { connected, freePorts, looseEnds, unavailable, type BusDraft, type Connected } from '../../lib/addBus';
import { busVariant, directionOf, gaps } from '../../../core/ports';
import { list, plural } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import { SendWith } from '../connections/SendWith';
import { Panel } from '../ui';
import { Preview } from './Preview';

/** Ports named in a list. The rest are counted. */
const NAMED = 12;

export function Connections({ of: { bus, ends } }: { of: Connected }) {
  if (!ends.length) return <p style={{ fontSize: 13 }}>No port is wired to it yet.</p>;
  return (
    <div className="scroll-x">
      <table className="t" aria-label="Connections" style={{ minWidth: 460 }}>
        <thead><tr><th scope="col">LRU</th><th scope="col">Port</th><th scope="col">Direction</th><th scope="col">Not defined</th></tr></thead>
        <tbody>
          {ends.map((e) => {
            const open = gaps(e, busVariant(bus));
            return <tr key={`${e.device} ${e.name}`}><th scope="row">{e.device}</th><td>{e.name}</td><td>{directionOf(e) ?? <span className="warn">Not defined</span>}</td><td>{open.length ? <span className="warn">{list(open)}</span> : <span className="muted">Nothing</span>}</td></tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}

/** What cannot be worked out yet. A new bus is never shown as having enough capacity. */
export function Unavailable({ of }: { of: Connected }) {
  return (
    <Panel title="Not worked out yet">
      <dl className="stack" style={{ margin: 0, fontSize: 13 }}>{unavailable(of).map((x) => <div key={x.what}><dt className="warn" style={{ fontWeight: 600 }}>{x.what}</dt><dd style={{ margin: 0 }}>{x.why}</dd></div>)}</dl>
    </Panel>
  );
}

export function ConnectivityStep({ base, draft, send, edit }: { base: Project; draft: BusDraft; send: boolean; edit: (change: (d: BusDraft) => BusDraft) => void }) {
  const got = useMemo(() => connected(base, draft, send), [base, draft, send]);
  const free = useMemo(() => freePorts(base, draft), [base, draft]);
  const loose = looseEnds(got);
  if (!got.bus) return <p className="callout warn">Mend the settings in step 1 first.</p>;
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title={`What ${got.bus.name} connects`} note={got.bus.kind}>
          {got.ends.length > 0 && <Preview project={got.project} bus={got.bus.name} />}
          <div className={got.ends.length ? 'as-gap' : undefined}><Connections of={got} /></div>
        </Panel>
        {got.offers.length > 0 && (
          <Panel title={`Messages on ${got.bus.name}`}>
            <SendWith offers={got.offers} leftOff={draft.leftOff ?? []} onChange={(leftOff) => edit((d) => ({ ...d, leftOff }))} />
          </Panel>
        )}
        <Panel title="Unconnected">
          {loose.length > 0 && <ul className="as-list" style={{ marginBottom: 10 }}>{loose.map((x) => <li key={x} className="warn">{x}</li>)}</ul>}
          <p style={{ fontSize: 13 }}>{free.length ? `${plural(free.length, 'port')} for ${draft.protocol} ${free.length === 1 ? 'stays' : 'stay'} free: ${free.length > NAMED ? `${free.slice(0, NAMED).join(', ')} and ${free.length - NAMED} more` : list(free)}.` : `No ${got.ends.length ? 'other ' : ''}port for ${draft.protocol} is free.`}</p>
        </Panel>
      </div>
      <aside className="as-side" aria-label="What is still open"><Unavailable of={got} /></aside>
    </div>
  );
}
