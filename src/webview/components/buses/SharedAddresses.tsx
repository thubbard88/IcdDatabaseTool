import { useMemo, useState } from 'react';
import { giveAddresses, sharedAddresses } from '../../../core/instances/addresses';
import type { InstanceView } from '../../lib/instances/view';
import { addressWords } from '../../../core/protocols';
import { list, plural } from '../../../core/routing';
import type { Bus } from '../../../core/model/types';
import { Panel } from '../ui';
import { Editing } from '../readOnly/Editing';
import { useDone } from '../useDone';

/** LRUs of one kind on one bus send under the address of their definition, and a receiver cannot tell them apart. Offers each but the first one of its own. */
export function SharedAddresses({ bus, instances }: { bus: Bus; instances: InstanceView }) {
  const { design } = instances;
  const shared = useMemo(() => sharedAddresses(design, bus.id), [design, bus.id]);
  const [said, setSaid] = useDone();
  const [problems, setProblems] = useState<string[]>([]);
  const { title, noun } = addressWords(bus);
  const changes = shared.flatMap((x) => x.changes).filter((c) => c.to !== undefined);
  if (!shared.length) return said ? <p className="ok" role="status">{said}</p> : null;
  const apply = () => {
    const done = instances.run((d) => giveAddresses(d, changes));
    setProblems(done.problems);
    setSaid(done.problems.length ? '' : `${list(changes.map((c) => c.label))} ${changes.length === 1 ? 'has' : 'have'} a ${noun} of ${changes.length === 1 ? 'its' : 'their'} own now. Undo takes it back as one step.`);
  };
  return (
    <Panel title={`Several LRUs with one ${noun}`}>
      <p style={{ fontSize: 13, marginBottom: 10 }}>These messages share a definition and this bus. A receiver cannot tell their frames apart until each has a {noun} of its own.</p>
      <div className="scroll-x">
        <table className="t" aria-label={`Messages with one ${noun} on ${bus.name}`} style={{ minWidth: 460 }}>
          <thead><tr><th scope="col">Message</th><th scope="col">{title} now</th><th scope="col">Proposed</th></tr></thead>
          <tbody>
            {shared.flatMap((x) => [
              <tr key={`${x.address} ${x.keeps}`}><th scope="row">{x.keeps}</th><td className="mono">{x.address}</td><td className="muted">Stays</td></tr>,
              ...x.changes.map((c) => <tr key={c.frame}><th scope="row">{c.label}</th><td className="mono">{c.from}</td><td>{c.to === undefined ? <span className="warn">{c.why}</span> : <span className="mono">{c.to}</span>}</td></tr>),
            ])}
          </tbody>
        </table>
      </div>
      {problems.map((x) => <p key={x} className="error" role="alert" style={{ marginTop: 8, fontSize: 13 }}>{x}</p>)}
      {changes.length > 0 && <div className="row" style={{ marginTop: 12 }}><Editing><button type="button" className="btn primary" onClick={apply}>Set {plural(changes.length, noun)}</button></Editing><span className="muted" style={{ fontSize: 13 }}>Only for {changes.length === 1 ? 'this LRU' : 'these LRUs'}. The definition stays as it is.</span></div>}
    </Panel>
  );
}
