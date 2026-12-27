import { useState, type FormEvent } from 'react';
import { suggestBusName } from '../../../core/busEdit';
import { connect, endpointFor, portsAgree, portToMake, unconnected, type PortChoice, type To } from '../../../core/connect';
import { alsoOnIt, aPort, portFacts } from '../../../core/newPort';
import { busProtocols, singleTransmitter } from '../../../core/protocols';
import { offersOn, withMessages } from '../../../core/unsent';
import { useProject } from '../../model/store';
import { Editing } from '../readOnly/Editing';
import { Panel } from '../ui';
import { useChanged, useUnapplied } from '../Unapplied';
import { AgreeList } from './AgreeList';
import { SendWith } from './SendWith';
import './connections.css';

interface End { device: string; port: string; /** The port is a new one of the hardware. */ added?: boolean }
const EMPTY: End = { device: '', port: '' };

/** A link from one port to another, or a port put on a bus that exists. It says whether they agree before anything is added. */
export function AddConnection({ start, onDone, onCancel }: { /** What a link came with: the bus, and the port that is to be put on it. */ start?: { onto: string; from: { device: string; port: string } }; onDone: (bus: string) => void; onCancel: () => void }) {
  const { project, update } = useProject();
  const [from, setFrom] = useState<End>(start?.from ?? EMPTY);
  const [to, setTo] = useState<End>(EMPTY);
  const [onto, setOnto] = useState(start?.onto ?? '');
  const [typed, setTyped] = useState<string>();
  const [picked, setPicked] = useState<string>();
  const [role, setRole] = useState<'Transmitter' | 'Receiver'>('Receiver');
  const [tried, setTried] = useState(false);
  useUnapplied('connection', 'Add connection', useChanged([from, to, onto, typed, picked, role]));

  const bus = project.buses.find((b) => b.name === onto);
  const stated = endpointFor(project, from)?.type?.protocol ?? (bus ? undefined : endpointFor(project, to)?.type?.protocol);
  const protocol = bus?.protocol ?? picked ?? (stated && busProtocols().includes(stated) ? stated : busProtocols()[0]);
  const single = singleTransmitter(protocol);
  const name = typed ?? suggestBusName(project, protocol);
  const target: To = bus ? { bus: bus.name } : { name, protocol };
  /** The port that the hardware can get for it, by the name in the box once it was asked for. */
  const newOne = (x: End, as: 'Transmitter' | 'Receiver'): PortChoice['make'] => {
    if (!x.device || (x.port && !x.added)) return undefined;
    const made = portToMake(project, x.device, target, single ? as : undefined);
    return made && x.added ? { ...made, port: { ...made.port, id: x.port.trim() } } : made;
  };
  const [newA, newB] = [newOne(from, bus ? role : 'Transmitter'), bus ? undefined : newOne(to, 'Receiver')];
  const choice = ({ device, port, added }: End, made: PortChoice['make']): PortChoice => ({ device, port, ...(added && made ? { make: made } : {}) });
  const endA = endpointFor(project, from);
  const fixed = !!endA?.type?.direction && endA.type.direction !== 'Bidirectional';
  // On a link that takes one transmitter, a port that states no direction sends when it is From.
  const ports: PortChoice[] = bus
    ? [{ ...choice(from, newA), role: single ? role : undefined }]
    : [{ ...choice(from, newA), role: single ? 'Transmitter' : undefined }, { ...choice(to, newB), role: single ? 'Receiver' : undefined }];
  const ready = ports.every((x) => x.device && x.port.trim());
  const agreement = ready ? portsAgree(project, ports, target) : undefined;
  // What the described ports would send once they are on it goes on it too, unless it is unticked.
  const [leftOff, setLeftOff] = useState<string[]>([]);
  const sentOn = bus?.name ?? name.trim();
  const offers = agreement?.project ? offersOn(agreement.project, sentOn, ports) : [];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!agreement || agreement.reason) return;
    update((p) => withMessages(connect(p, ports, target), sentOn, ports, leftOff));
    onDone(sentOn);
  };

  const side = (which: 'From' | 'To', value: End, set: (x: End) => void) => (
    <>
      <label className="field">
        <span>{which} LRU</span>
        <select value={value.device} autoFocus={which === 'From'} onChange={(e) => set({ device: e.target.value, port: '' })}>
          <option value="">Choose…</option>
          {project.devices.map((d) => <option key={d.id}>{d.id}</option>)}
        </select>
      </label>
      <label className="field">
        <span>{which} port</span>
        <input value={value.port} list={`connect-${which}`} placeholder="Choose or name it" onChange={(e) => set({ ...value, port: e.target.value })} />
      </label>
      <datalist id={`connect-${which}`}>
        {unconnected(project).filter((x) => x.device === value.device).map((x) => <option key={x.name} value={x.name}>{x.type?.protocol}</option>)}
      </datalist>
    </>
  );

  return (
    <Panel title="Add connection" note="two ports, or a port and a bus">
      <form onSubmit={submit} noValidate>
        <div className="connect-grid"><Editing>
          {side('From', from, setFrom)}
          <label className="field">
            <span>Connect to</span>
            <select value={onto} onChange={(e) => setOnto(e.target.value)}>
              <option value="">Another port, by a new link</option>
              {project.buses.filter((b) => busProtocols().includes(b.protocol)).map((b) => <option key={b.name} value={b.name}>{b.name} ({b.kind})</option>)}
            </select>
          </label>
          {!bus && side('To', to, setTo)}
          {!bus && (
            <>
              <label className="field">
                <span>Name of the link</span>
                <input value={name} onChange={(e) => setTyped(e.target.value)} />
              </label>
              <label className="field">
                <span>Protocol</span>
                <select value={protocol} onChange={(e) => setPicked(e.target.value)}>
                  {busProtocols().map((x) => <option key={x}>{x}</option>)}
                </select>
              </label>
            </>
          )}
          {bus && single && !fixed && (
            <label className="field">
              <span>Role of the port</span>
              <select value={role} onChange={(e) => setRole(e.target.value as 'Transmitter' | 'Receiver')}>
                <option>Receiver</option>
                <option>Transmitter</option>
              </select>
            </label>
          )}
        </Editing></div>
        {([[from, newA, setFrom], [to, newB, setTo]] as const).map(([x, made, set], i) => made && (x.added
          ? <p key={i} style={{ marginTop: 8 }}>New port <strong>{made.port.id}</strong> of {x.device}: {portFacts(made.port)}. {alsoOnIt(project, made.typeId, x.device)}</p>
          : <div key={i} className="row" style={{ marginTop: 8 }}><span className="muted">{x.device} has no free port for {bus?.name ?? protocol}.</span><Editing><button type="button" className="btn" aria-label={`Add ${aPort(protocol)} to ${x.device}`} onClick={() => set({ ...x, port: made.port.id, added: true })}>Add {aPort(protocol)}</button></Editing></div>
        ))}
        {agreement && <AgreeList agreement={agreement} />}
        {offers.length > 0 && <Editing><SendWith offers={offers} leftOff={leftOff} onChange={setLeftOff} /></Editing>}
        {tried && !agreement && <p className="error" role="alert" style={{ marginTop: 8, fontSize: 13 }}>Choose an LRU and a port at both ends.</p>}
        {tried && agreement?.reason && <p className="error" role="alert" style={{ marginTop: 8, fontSize: 13 }}>Not added. {agreement.reason}</p>}
        <div className="row" style={{ marginTop: 12 }}>
          <Editing><button type="submit" className="btn primary">Add connection</button></Editing>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        </div>
        <p className="muted" style={{ marginTop: 8, fontSize: 13 }}>Its settings are entered below, and its pins under Connectors and pins.</p>
      </form>
    </Panel>
  );
}
