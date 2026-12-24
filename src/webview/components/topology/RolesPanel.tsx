import type { ReactNode } from 'react';
import { receivedNote, sentNote, type Flow } from '../../lib/flows';
import { Go } from '../../lib/router';
import { busScreen, list, messageById, publishersOf, realizationsOn, roleOf } from '../../lib/routing';
import type { Bus, Device, Project, Role } from '../../model/types';
import { Panel } from '../ui';

const List = ({ items, none }: { items: { key: string; text: ReactNode; note?: string }[]; none: string }) =>
  (items.length ? <ul className="topo-roles">{items.map((x) => <li key={x.key}>{x.text}{x.note && <span className="error"> ({x.note})</span>}</li>)}</ul> : <span className="muted">{none}</span>);

/** What each device publishes and subscribes to on Routing, delivered or not, and what each bus carries. */
export function RolesPanel({ project: p, devices, buses, flows, selected }: { project: Project; devices: Device[]; buses: Bus[]; flows: Flow[]; selected?: string }) {
  const roles = (d: Device, role: Role) => p.messages.filter((m) => roleOf(p, m.id, d.id) === role).map((m) => {
    const own = flows.filter((f) => f.message.id === m.id && (role === 'P' ? f.publisher : f.receiver) === d.id);
    return {
      key: m.id, note: role === 'P' ? sentNote(own) : receivedNote(own),
      text: <Go to="routing" param={m.id} target={role === 'P' ? { publisher: d.id } : { receiver: d.id }} aria-label={`${m.name} at ${d.id} on Routing`}>{m.name}</Go>,
    };
  });
  const carried = (bus: Bus) => {
    const link = p.discreteLinks.find((l) => l.bus === bus.name);
    if (link) return link.discretes.map((d) => ({ key: d.id, text: <><Go to="discretes" param={d.id}>{d.name}</Go> from {link.from} to {link.to}</> }));
    return [...new Set(realizationsOn(p, bus.name).map((r) => r.messageId))].flatMap((id) => {
      const m = messageById(p, id);
      if (!m) return [];
      const here = flows.filter((f) => f.message.id === id && f.buses.includes(bus.name));
      const from = [...new Set(here.map((f) => f.publisher))];
      const to = [...new Set(here.map((f) => f.receiver))];
      const pubs = publishersOf(p, m);
      return [{
        key: id, text: <><Go to="topology" param={id}>{m.name}</Go>{here.length > 0 && ` from ${list(from)} to ${list(to)}`}</>,
        note: here.length ? undefined : `assigned here, but delivered from ${pubs.length ? list(pubs) : 'nobody'} to nobody`,
      }];
    });
  };
  return (
    <Panel title="Published and subscribed" note="Roles come from Routing" actions={<Go to="routing" style={{ fontSize: 13 }}>Open Routing</Go>}>
      <div className="scroll-x" role="region" aria-label="Published and subscribed by device" tabIndex={0}>
        <table className="t" style={{ minWidth: 560 }}>
          <thead><tr><th scope="col" style={{ width: '16%' }}>Device</th><th scope="col">Publishes</th><th scope="col">Subscribes to</th></tr></thead>
          <tbody>
            {devices.map((d) => (
              <tr key={d.id} className={selected === d.id ? 'selected' : undefined}>
                <th scope="row"><Go to="devices" param={d.id}>{d.id}</Go></th>
                <td><List items={roles(d, 'P')} none="Nothing" /></td>
                <td><List items={roles(d, 'S')} none="Nothing" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {buses.length > 0 && (
        <div className="scroll-x" role="region" aria-label="Carried by bus" tabIndex={0} style={{ marginTop: 18 }}>
          <table className="t" style={{ minWidth: 560 }}>
            <thead><tr><th scope="col" style={{ width: '16%' }}>Bus or link</th><th scope="col">Carries</th></tr></thead>
            <tbody>
              {buses.map((b) => (
                <tr key={b.name} className={selected === b.name ? 'selected' : undefined}>
                  <th scope="row"><Go to={busScreen(p, b.name)} param={b.name}>{b.name}</Go></th>
                  <td><List items={carried(b)} none="Nothing" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
