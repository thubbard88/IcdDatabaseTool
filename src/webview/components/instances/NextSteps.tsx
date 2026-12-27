import type { ReactNode } from 'react';
import { adoptionOf, type Behind } from '../../../core/instances/adoption';
import type { DefinitionRevision, InstanceDesign, InterfaceRevision } from '../../../core/instances/types';
import { Go } from '../../lib/router';
import { list } from '../../../core/routing';
import './instances.css';
import { Editing } from '../readOnly/Editing';

const Open = ({ of, revision: r }: { of: Behind; revision: InterfaceRevision }) => <Go to="descriptions" target={{ interface: of.owner.id, revision: r.id }}>{r.name} {r.label}</Go>;

/** What a new revision of a message still needs before LRUs send it, receivers first. Each step goes once it is done. */
export function NextSteps({ design, revision: r, onGuide }: { design: InstanceDesign; revision: DefinitionRevision; /** Starts the workflow that does them all. */ onGuide?: () => void }) {
  const left = adoptionOf(design, r.id);
  if (!left) return null;
  const step = (x: Behind, can: string, does: string) => {
    const last = x.owner.revisions.at(-1)!;
    return x.ready ? <>Upgrade {list(x.lrus)} to <Open of={x} revision={x.ready} />, which {does} it.</>
      : <>Let the description of {list(x.lrus)} {can}. {last.state === 'working' ? <>Edit <Open of={x} revision={last} />.</> : <>Make a new revision of <Open of={x} revision={last} />, and edit it.</>}</>;
  };
  const steps: [string, ReactNode][] = [
    ...(r.state === 'working' ? [['edit', <>Edit {r.name} {r.label} until it says what is new.</>] as [string, ReactNode]] : []),
    ...left.receivers.map((x): [string, ReactNode] => [`in ${x.owner.id}`, <>Receivers: {step(x, `accept ${r.label} besides what it accepts now`, 'accepts')}</>]),
    ...left.senders.map((x): [string, ReactNode] => [`out ${x.owner.id}`, <>Senders: {step(x, `send ${r.label}`, 'sends')}</>]),
    ...(left.free.length ? [['free', <>Senders: move {list(left.free)} with <strong>Move to another revision</strong>, under Sent by.</>] as [string, ReactNode]] : []),
  ];
  return (
    <section className="callout" aria-label="Next steps">
      <h3>Next steps: nobody sends {r.name} {r.label} yet</h3>
      <ol className="edit-list">{steps.map(([key, text]) => <li key={key}>{text}</li>)}</ol>
      {left.receivers.length > 0 && <p className="secondary">In this order every receiver can read what it gets at every step.</p>}
      {onGuide && left.senders.length > 0 && <div className="row" style={{ marginTop: 8 }}><Editing><button type="button" className="btn primary" onClick={onGuide}>Change message step by step</button></Editing><span className="secondary">All of this as one edit.</span></div>}
    </section>
  );
}

/** Before senders move: the receivers that could not read them. It is a warning, and the move can be made all the same. */
export function ReceiversFirst({ behind }: { behind: Behind[] }) {
  if (!behind.length) return null;
  return (
    <div className="callout warn" role="status">
      <strong>{list(behind.flatMap((x) => x.lrus))} would get a revision that {behind.length === 1 && behind[0].lrus.length === 1 ? 'it does' : 'they do'} not accept. Upgrade the receivers first.</strong>
      <ul className="edit-list">
        {behind.map((x) => (
          <li key={x.owner.id}>{x.ready ? <>{list(x.lrus)}: <Open of={x} revision={x.ready} /> accepts it.</> : <>{list(x.lrus)}: no revision of this description accepts it yet. Make one from <Open of={x} revision={x.owner.revisions.at(-1)!} />.</>}</li>
        ))}
      </ul>
    </div>
  );
}
