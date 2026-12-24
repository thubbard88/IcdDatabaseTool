import { useEffect, useRef, useState } from 'react';
import { publishedBy } from '../../lib/combine';
import { separate } from '../../lib/instances/consolidate';
import { dropInterface } from '../../lib/instances/fromExisting';
import type { Edited, InstanceDesign, NewId } from '../../lib/instances/types';
import { definitionRevision, deviceName, deviceOf, interfaceRevision } from '../../lib/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { list } from '../../lib/routing';
import { Panel } from '../ui';
import './combine.css';

/** What an LRU shares with others, and the way out of it. Nothing for one that shares nothing. */
export function WayBack({ view: { design: d, run }, device }: { view: InstanceView; device: string }) {
  const [said, setSaid] = useState<{ ok: boolean; text: string }>();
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
  const same = pin ? names(d.devices.filter((x) => x.id !== device && x.interfaceRevision === pin.id).map((x) => x.id)) : '';
  const act = (edit: (x: InstanceDesign, newId: NewId) => Edited, done: string) => {
    const { problems } = run(edit);
    setSaid(problems.length ? { ok: false, text: problems.join(' ') } : { ok: true, text: done });
  };
  return (
    <Panel title="Shared interface" className="combine">
      {pin && (
        <>
          <p>{name} has the interface <strong>{pin.name} {pin.label}</strong>{same ? `, as ${same} ${same.includes(' and ') ? 'have' : 'has'}` : ''}.</p>
          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" className="btn" onClick={() => act((x) => dropInterface(x, device), `${name} has no interface any more. It sends and reads what it did.`)}>Take the interface off {name}</button>
            <span className="muted" style={{ fontSize: 12 }}>It keeps all it sends and reads.</span>
          </div>
        </>
      )}
      {shared.length > 0 && (
        <ul style={{ margin: '12px 0 0', paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>
          {shared.map((x) => (
            <li key={x.m.id}>
              {x.name} is defined once for {x.with}.{' '}
              {!pin && <button type="button" className="sig-link" aria-label={`Separate ${x.name}`} onClick={() => act((y, newId) => separate(y, x.m.id, newId), `${x.name} of ${name} has a definition of its own, with the values and names it had.`)}>Separate it</button>}
            </li>
          ))}
        </ul>
      )}
      {pin && shared.length > 0 && <p className="muted" style={{ marginTop: 8, fontSize: 12 }}>To give a message a definition of its own again, take the interface off first.</p>}
      {said && <p role="status" ref={status} tabIndex={-1} className={said.ok ? 'ok' : 'error'} style={{ marginTop: 8, fontSize: 13 }}>{said.text}</p>}
    </Panel>
  );
}
