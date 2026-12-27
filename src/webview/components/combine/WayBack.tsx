import { useEffect, useRef, useState } from 'react';
import { publishedBy } from '../../lib/combine';
import { separate } from '../../../core/instances/consolidate';
import { dropInterface } from '../../../core/instances/fromExisting';
import type { Edited, InstanceDesign, NewId } from '../../../core/instances/types';
import { definitionRevision, deviceName, deviceOf, interfaceRevision } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { list } from '../../../core/routing';
import { Panel } from '../ui';
import './combine.css';
import { Editing } from '../readOnly/Editing';

export interface WayBackSaid { ok: boolean; text: string }

/** What an LRU shares with others, and the way out of it. Nothing for one that shares nothing. */
export function WayBack({ view: { design: d, run }, device, bare = false, said: held, onSaid }: {
  view: InstanceView; device: string;
  /** Inside the panel of an installation, which says what it is pinned to and who shares that. */ bare?: boolean;
  said?: WayBackSaid; onSaid?: (s: WayBackSaid) => void;
}) {
  const [own, setOwn] = useState<WayBackSaid>();
  const said = onSaid ? held : own;
  const setSaid = onSaid ?? setOwn;
  const status = useRef<HTMLParagraphElement>(null);
  // The button goes away with what it took apart.
  useEffect(() => { if (said) status.current?.focus(); }, [said]);
  const pin = interfaceRevision(d, deviceOf(d, device)?.interfaceRevision);
  const name = deviceName(d, device);
  const names = (ids: (string | undefined)[]) => list([...new Set(ids)].flatMap((id) => (id ? [deviceName(d, id)] : [])));
  const shared = publishedBy(d, device).flatMap((m) => {
    const others = d.messages.filter((x) => x !== m && x.definition === m.definition);
    return others.length ? [{ m, name: definitionRevision(d, m.definition)?.name ?? m.id, with: names([device, ...others.map((x) => x.publisher)]) }] : [];
  });
  if (!pin && !shared.length && !said) return null;
  const act = (edit: (x: InstanceDesign, newId: NewId) => Edited, done: string) => {
    const { problems } = run(edit);
    setSaid(problems.length ? { ok: false, text: problems.join(' ') } : { ok: true, text: done });
  };
  const body = (
    <>
      {pin && (
        <div className="row">
          <Editing><button type="button" className="btn" onClick={() => act((x) => dropInterface(x, device), `${name} has no description any more. It sends and reads what it did.`)}>Take the description off {name}</button></Editing>
          <span className="muted" style={{ fontSize: 12 }}>It keeps all it sends and reads.</span>
        </div>
      )}
      {shared.length > 0 && (
        <ul style={{ margin: '12px 0 0', paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>
          {shared.map((x) => (
            <li key={x.m.id}>
              {x.name} is defined once for {x.with}.{' '}
              {!pin && <Editing><button type="button" className="sig-link" aria-label={`Separate ${x.name}`} onClick={() => act((y, newId) => separate(y, x.m.id, newId), `${x.name} of ${name} has a definition of its own, with the values and names it had.`)}>Separate it</button></Editing>}
            </li>
          ))}
        </ul>
      )}
      {pin && shared.length > 0 && <p className="muted" style={{ marginTop: 8, fontSize: 12 }}>To give a message a definition of its own again, take the description off first.</p>}
      {said && <p role="status" ref={status} tabIndex={-1} className={said.ok ? 'ok' : 'error'} style={{ marginTop: 8, fontSize: 13 }}>{said.text}</p>}
    </>
  );
  return bare ? body : <Panel title="Shared description" className="combine">{body}</Panel>;
}
