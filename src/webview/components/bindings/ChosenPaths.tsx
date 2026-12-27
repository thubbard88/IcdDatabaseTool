import { useMemo, useState } from 'react';
import { choosePaths, receiverPaths, type ReceiverPath } from '../../../core/bindings/choosePaths';
import { bindingEffect } from '../../../core/bindings/follow';
import { plural } from '../../../core/routing';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { useUnapplied } from '../Unapplied';

const textOf = (x: ReceiverPath) => [x.portName, x.bus, x.frames.join(', ')].filter(Boolean).join(' · ');

/**
 * On Routing, for a receiver that can get a message by more than one path: which of them count
 * (docs/design/signal-bindings.md, section 4, Redundant paths). Mount it with a key of the message and the receiver.
 */
export function ChosenPaths({ messageId, name, receiver, editing }: { messageId: string; name: string; receiver: string; editing: boolean }) {
  const { project, update } = useProject();
  const of = useMemo(() => receiverPaths(project, messageId, receiver), [project, messageId, receiver]);
  /** The keys of those that are ticked, while that is not what is stored. */
  const [draft, setDraft] = useState<string[]>();
  const [said, setSaid] = useState('');
  useUnapplied('chosenPaths', `Paths of ${name} to ${receiver}`, editing && draft !== undefined);
  const paths = of?.paths ?? [];
  const now = paths.filter((x) => x.chosen).map((x) => x.key);
  const ticked = (editing && draft) || now;
  const next = paths.filter((x) => ticked.includes(x.key));
  const changed = editing && draft !== undefined && (next.length !== now.length || next.some((x) => !x.chosen));
  const tried = useMemo(() => (changed && next.length ? choosePaths(project, messageId, receiver, next) : undefined), [changed, project, messageId, receiver, ticked.join()]);
  const effect = useMemo(() => (tried && tried.refused === undefined ? bindingEffect(project, tried.project) : []), [tried, project]);
  if (!of || (paths.length < 2 && !of.named)) return null;

  const apply = (chosen: ReceiverPath[], done: string) => {
    const { refused } = choosePaths(project, messageId, receiver, chosen);
    if (refused !== undefined) return setSaid(refused);
    update((p) => choosePaths(p, messageId, receiver, chosen).project);
    setDraft(undefined);
    setSaid(`${done} Undo takes it back.`);
  };
  return (
    <section className="panel stack" aria-labelledby="chosen-paths">
      <h2 id="chosen-paths">Paths</h2>
      <p style={{ fontSize: 13 }}>
        The ports and buses by which {receiver} can receive {name}. {of.named ? `${plural(now.length, 'path')} ${now.length === 1 ? 'is' : 'are'} chosen, and only ${now.length === 1 ? 'that one counts' : 'those count'}.` : 'None is chosen, so every path that the wiring gives counts.'}{' '}
        {editing ? 'Tick those that count.' : 'Switch to Edit to choose.'} The wiring itself is changed on <Go to="devices" param={receiver}>Installed LRUs</Go>.
      </p>
      <ul className="bd-aside">
        {paths.map((x) => (
          <li key={x.key}>
            {editing ? (
              <label className="row"><input type="checkbox" checked={ticked.includes(x.key)} onChange={(e) => { setSaid(''); setDraft(e.target.checked ? [...ticked, x.key] : ticked.filter((k) => k !== x.key)); }} /> {textOf(x)}</label>
            ) : <span>{textOf(x)} <span className="secondary">{x.chosen ? 'counts' : 'does not count'}</span></span>}
            {x.gone && <div className="warn">Chosen, but the wiring does not give this path any more.</div>}
          </li>
        ))}
      </ul>
      {changed && !next.length && <p className="warn" role="status">Tick at least one path. To receive the message by none, remove its subscription on its Receives page.</p>}
      {tried?.refused !== undefined && <p className="warn" role="alert">{tried.refused}</p>}
      {effect.map((x) => <p key={x} className="callout warn">{x}</p>)}
      {editing && (
        <div className="row">
          <button type="button" className="btn primary" disabled={!changed || !next.length || tried?.refused !== undefined} onClick={() => apply(next, `${plural(next.length, 'path')} chosen.`)}>Use {next.length ? plural(next.length, 'path') : 'these paths'}</button>
          {draft !== undefined && <button type="button" className="btn" onClick={() => setDraft(undefined)}>Cancel</button>}
          {of.named && <button type="button" className="btn" onClick={() => apply([], 'Every path that the wiring gives counts.')}>Let the wiring decide</button>}
        </div>
      )}
      <p role="status" className={said ? 'muted' : 'sr-only'}>{said}</p>
    </section>
  );
}
