import { memo, type ReactNode } from 'react';
import { flowsWith, receivedNote, sentNote, type Flow } from '../../../core/flows';
import { messagesAt } from '../../../core/lookup';
import { Go } from '../../lib/router';
import { sendersOf } from '../../../core/connections';
import { busScreen, list, messageById, publishersOf, realizationsOn, roleOf } from '../../../core/routing';
import type { Bus, Device, Project, Role } from '../../../core/model/types';
import { Panel } from '../ui';
import { calledWithSource } from '../../../core/sources';

const List = ({ items, none }: { items: { key: string; text: ReactNode; note?: string }[]; none: string }) =>
  (items.length ? <ul className="topo-roles">{items.map((x) => <li key={x.key}>{x.text}{x.note && <span className="error"> ({x.note})</span>}</li>)}</ul> : <span className="muted">{none}</span>);

interface RowProps { project: Project; flows: Flow[]; selected: boolean }

/** Memoized, as are the buses: a choice in the drawing draws only the two rows it changes. */
const DeviceRow = memo(function DeviceRow({ project: p, device: d, flows, selected }: RowProps & { device: Device }) {
  const at = messagesAt(p, d.id);
  const roles = (role: Role) => at.filter((m) => roleOf(p, m.id, d.id) === role).map((m) => {
    const own = flowsWith(flows).get(m.id)?.filter((f) => (role === 'P' ? f.publisher : f.receiver) === d.id) ?? [];
    return {
      key: m.id, note: role === 'P' ? sentNote(own) : receivedNote(own),
      text: <Go to="routing" param={m.id} target={role === 'P' ? { publisher: d.id } : { receiver: d.id }} aria-label={`${calledWithSource(p, m)} at ${d.id} on Routing`}>{calledWithSource(p, m)}</Go>,
    };
  });
  return (
    <tr className={selected ? 'selected' : undefined}>
      <th scope="row"><Go to="devices" param={d.id}>{d.id}</Go></th>
      <td><List items={roles('P')} none="Nothing" /></td>
      <td><List items={roles('S')} none="Nothing" /></td>
    </tr>
  );
});

const BusRow = memo(function BusRow({ project: p, bus, flows, selected }: RowProps & { bus: Bus }) {
  const carried = () => {
    const link = p.discreteLinks.find((l) => l.bus === bus.name);
    if (link) return link.discretes.map((d) => ({ key: d.id, text: <><Go to="discretes" param={d.id}>{d.name}</Go> from {link.from} to {link.to}</> }));
    return [...new Set(realizationsOn(p, bus.name).map((r) => r.messageId))].flatMap((id) => {
      const m = messageById(p, id);
      if (!m) return [];
      const here = flowsWith(flows).get(id)?.filter((f) => f.buses.includes(bus.name)) ?? [];
      const from = [...new Set(here.map((f) => f.publisher))];
      const to = [...new Set(here.map((f) => f.receiver))];
      const pubs = publishersOf(p, m);
      const senders = [...new Set(realizationsOn(p, bus.name).filter((r) => r.messageId === id).flatMap((r) => sendersOf(p, r)))];
      return [{
        key: id, text: <><Go to="topology" param={id}>{m.name}</Go>{here.length ? ` from ${list(from)} to ${list(to)}` : senders.length ? ` from ${list(senders)}` : pubs.length ? `, which ${list(pubs)} cannot send here` : ''}</>,
        note: here.length ? undefined : 'assigned here, but reaches no receiver',
      }];
    });
  };
  return (
    <tr className={selected ? 'selected' : undefined}>
      <th scope="row"><Go to={busScreen(p, bus.name)} param={bus.name}>{bus.name}</Go></th>
      <td><List items={carried()} none="Nothing" /></td>
    </tr>
  );
});

/** What each device publishes and subscribes to on Routing, delivered or not, and what each bus carries. */
export function RolesPanel({ project: p, devices, buses, flows, selected }: { project: Project; devices: Device[]; buses: Bus[]; flows: Flow[]; selected?: string }) {
  return (
    <Panel title="Publishers and receivers" note="Routing shows them all" actions={<Go to="routing" style={{ fontSize: 13 }}>Open Routing</Go>}>
      <div className="scroll-x" role="region" aria-label="Publishers and receivers by LRU" tabIndex={0}>
        <table className="t" style={{ minWidth: 560 }}>
          <thead><tr><th scope="col" style={{ width: '16%' }}>LRU</th><th scope="col">Publishes</th><th scope="col">Receiver of</th></tr></thead>
          <tbody>
            {devices.map((d) => <DeviceRow key={d.id} project={p} device={d} flows={flows} selected={selected === d.id} />)}
          </tbody>
        </table>
      </div>
      {buses.length > 0 && (
        <div className="scroll-x" role="region" aria-label="Carried by bus" tabIndex={0} style={{ marginTop: 18 }}>
          <table className="t" style={{ minWidth: 560 }}>
            <thead><tr><th scope="col" style={{ width: '16%' }}>Bus</th><th scope="col">Carries</th></tr></thead>
            <tbody>
              {buses.map((b) => <BusRow key={b.name} project={p} bus={b} flows={flows} selected={selected === b.name} />)}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
