import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { deviceConnections, sides, type Partner, type PortLine } from '../../lib/deviceConnections';
import { Go } from '../../lib/router';
import { busScreen, list, plural } from '../../lib/routing';
import { shade } from '../../lib/shade';
import { calledWithSource } from '../../lib/sources';
import { useProject } from '../../model/store';
import type { Device, Message } from '../../model/types';
import { Level, Panel } from '../ui';
import './connections.css';

/** LRUs drawn on one port, messages listed as not delivered, and LRUs named in a sentence, until all are asked for. */
const SHOWN = 6;

/** One LRU in the middle, its ports along its edges, and on each the bus and the LRUs it exchanges messages with. All of it is text and links, so there is nothing to say again for a screen reader. */
export function Connections({ device }: { device: Device }) {
  const { project } = useProject();
  const c = useMemo(() => deviceConnections(project, device), [project, device]);
  const [left, right] = useMemo(() => sides(c.ports, SHOWN), [c]);
  const [all, setAll] = useState(false);
  const partners = new Set(c.ports.flatMap((x) => x.partners.map((y) => y.device.id)));
  const column = (ports: PortLine[], side: string) => ports.length > 0 && (
    <ul className={`cx-side ${side}`} aria-label={`Ports of ${device.id}${side === 'right' && left.length ? ', continued' : ''}`}>
      {ports.map((x) => <PortBranch key={`${x.end.name}/${x.end.bus}/${x.end.index}`} device={device} line={x} />)}
    </ul>
  );
  return (
    <Panel
      title="Connections" note={partners.size ? `Exchanges messages or discretes with ${plural(partners.size, 'LRU')}` : 'Exchanges nothing with another LRU yet'}
      actions={<Go to="topology" target={{ device: device.uid ?? device.id }} style={{ fontSize: 13 }}>Show on Topology</Go>}
    >
      {c.ports.length === 0 ? <p className="muted">{device.id} has no ports yet, so it is connected to nothing.</p> : (
        <div className="cx-room">
          <div className={`cx${left.length ? '' : ' one'}`}>
            <div className="cx-lru"><div><strong>{device.id}</strong>{device.title && <span>{device.title}</span>}</div></div>
            {column(left, 'left')}
            {column(right, 'right')}
          </div>
        </div>
      )}
      {c.open.length > 0 && (
        <div className="cx-open" role="group" aria-label="Not delivered">
          <h3>Not delivered: {plural(new Set(c.open.map((x) => x.message)).size, 'message')} to {plural(new Set(c.open.map((x) => x.to)).size, 'LRU')}</h3>
          <ul>
            {(all ? c.open : c.open.slice(0, SHOWN)).map((x) => (
              <li key={`${x.message.id}/${x.to}`}>
                <Level level="Error" /> <Go to="messages" param={x.message.id}>{calledWithSource(project, x.message)}</Go> {x.from.length ? `from ${list(x.from)} ` : ''}to {x.to}. {x.reason}{' '}
                <Go to="routing" param={x.message.id} target={{ receiver: x.to }} aria-label={`Show ${calledWithSource(project, x.message)} to ${x.to} on Routing`}>Show on Routing</Go>
              </li>
            ))}
          </ul>
          {c.open.length > SHOWN && <button type="button" className="btn" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${c.open.length} not delivered`}</button>}
        </div>
      )}
      {c.unread.length > 0 && <div className="cx-note"><Level level="Warning" /> No LRU is a receiver of <Named items={c.unread} name={(m) => m.name} link={(m) => <Go to="messages" param={m.id}>{calledWithSource(project, m)}</Go>} />, which {device.id} publishes.</div>}
      {c.loose.length > 0 && <div className="cx-note">{plural(c.loose.length, 'discrete link')} of {device.id} {c.loose.length === 1 ? 'is' : 'are'} on none of its ports: <Named items={c.loose} name={(x) => x} link={(x) => <Go to="discretes" param={x}>{x}</Go>} />.</div>}
    </Panel>
  );
}

/** "A, B and C" as links, the first few of them until the rest are asked for. */
function Named<T>({ items, name, link }: { items: T[]; name: (x: T) => string; link: (x: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all || items.length <= SHOWN ? items : items.slice(0, SHOWN);
  const rest = items.length - shown.length;
  return (
    <>
      {shown.map((x, i) => <span key={`${i} ${name(x)}`}>{i === 0 ? '' : i === items.length - 1 ? ' and ' : ', '}{link(x)}</span>)}
      {rest > 0 && <> and <button type="button" className="cx-more" onClick={() => setAll(true)}>{rest} more</button></>}
    </>
  );
}

function PortBranch({ device, line }: { device: Device; line: PortLine }) {
  const { project } = useProject();
  const [all, setAll] = useState(false);
  const { end, bus, partners, failing, silent, faults } = line;
  const shown = all ? partners : partners.slice(0, SHOWN);
  const lru = (x: string) => <Go to="devices" param={x}>{x}</Go>;
  return (
    <li className={`cx-port${bus ? '' : ' unwired'}`} style={bus ? { '--bus': shade(bus.color) } as CSSProperties : undefined}>
      <div className="cx-tab"><Go to="devices" param={device.uid ?? device.id} target={{ port: end.name }} title={`The port ${end.name} in the table below`}>{end.name}</Go></div>
      <div className="cx-wire" aria-hidden="true" />
      <div className="cx-body">
        <div className="cx-bus">{bus ? <><Go to={busScreen(project, bus.name)} param={bus.name}>{bus.name}</Go> <span>{bus.kind}</span></> : end.bus || 'Unconnected'}</div>
        {faults.length > 0 && <p className="cx-line error">Error: {faults.join(' ')}</p>}
        {partners.length > 0 && (
          <ul className={`cx-partners${all ? ' all' : ''}`} aria-label={`Exchanges with ${device.id} on ${end.bus}`} {...(all ? { tabIndex: 0 } : {})}>
            {shown.map((x) => <PartnerCard key={x.device.id} partner={x} bus={end.bus} />)}
          </ul>
        )}
        {partners.length > SHOWN && <button type="button" className="btn" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${partners.length} LRUs on ${end.bus}`}</button>}
        {failing.length > 0 && <p className="cx-line error">Error, listed below: a message is not delivered between {device.id} and <Named items={failing} name={(x) => x} link={lru} />.</p>}
        {silent.length > 0 && <p className="cx-line">Also on this bus, with no message to or from {device.id}: <Named items={silent} name={(x) => x} link={lru} />.</p>}
        {bus && !partners.length && !failing.length && !silent.length && <p className="cx-line">No other LRU is on {bus.name}.</p>}
      </div>
    </li>
  );
}

const Arrow = ({ out }: { out: boolean }) => <svg className={`cx-arrow ${out ? 'out' : 'in'}`} aria-hidden="true" width="18" height="10" viewBox="0 0 18 10"><path d="M1 5H15M11 1L16 5L11 9" /></svg>;

function PartnerCard({ partner: { device, to, from, discretesTo, discretesFrom }, bus }: { partner: Partner; bus: string }) {
  const { redundancy } = device;
  const discretes = (n: number, out: boolean) => n > 0 && <div className="cx-flow"><Arrow out={out} /><Go to="discretes" param={bus}>{plural(n, 'discrete')} {out ? 'sent' : 'received'}</Go></div>;
  return (
    <li>
      <div className="cx-name"><Go to="devices" param={device.id}>{device.id}</Go>{redundancy && <span>{redundancy.group}, channel {redundancy.channel}</span>}</div>
      <Messages messages={to} out />
      <Messages messages={from} out={false} />
      {discretes(discretesTo, true)}
      {discretes(discretesFrom, false)}
    </li>
  );
}

/** How many, and which: one is a link to it, several open a list of links. */
function Messages({ messages, out }: { messages: Message[]; out: boolean }) {
  const { project } = useProject();
  if (!messages.length) return null;
  const how = `${plural(messages.length, 'message')} ${out ? 'sent' : 'received'}`;
  const link = (m: Message) => <Go to="messages" param={m.id}>{calledWithSource(project, m)}</Go>;
  if (messages.length === 1) return <div className="cx-flow"><Arrow out={out} /><span>{how}: {link(messages[0])}</span></div>;
  return (
    <details className="cx-flow">
      <summary><Arrow out={out} /><span>{how}</span></summary>
      <ul>{messages.map((m) => <li key={m.id}>{link(m)}</li>)}</ul>
    </details>
  );
}
