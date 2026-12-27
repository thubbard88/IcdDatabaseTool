import { blankPort, hasRates, NEW_TYPE, portField, portLike, typeOfDraft, withCopy, type PortForm, type StepId } from '../../lib/addLru';
import { lruGuide } from '../../lib/addLruSession';
import { ratesProblem } from '../../../core/interfaces';
import { isKnownProtocol, protocolNames } from '../../../core/protocols';
import { navigate } from '../../lib/router';
import { useProject } from '../../model/store';
import type { PortType } from '../../../core/model/types';
import { controlId, Pick, Text } from '../guided/fields';
import { Panel } from '../ui';
import { portFacts, type StepProps } from './AddLru';
import { someOf } from './DeviceStep';

const DIRECTIONS = ['Transmit', 'Receive', 'Bidirectional'] as const;
const none = <span className="warn">Not defined</span>;

export function PortsStep({ go, ...props }: StepProps & { go: (step: StepId) => void }) {
  return props.draft.typeId === NEW_TYPE ? <NewPorts {...props} /> : <KnownPorts {...props} go={go} />;
}

/** The ports of a type that exists, to read. */
function KnownPorts({ base, draft, edit, go }: StepProps & { go: (step: StepId) => void }) {
  const { project } = useProject();
  const type = typeOfDraft(base, draft);
  if (!type) return <p className="callout warn">Choose an LRU type in step 1 first.</p>;
  const others = base.devices.filter((d) => d.typeId === type.id).map((d) => d.id);
  const stored = project.deviceTypes?.some((t) => t.id === type.id);
  return (
    <div className="as-body">
      <Panel title={`Ports of ${type.name}`} note="As the type defines them">
        <PortList ports={type.ports} />
      </Panel>
      <Panel title="If this hardware differs">
        <div className="stack" style={{ fontSize: 13 }}>
          <p>A port that is missing or wrong here is part of the type{others.length ? <>, which <strong>{someOf(others)}</strong> {others.length === 1 ? 'uses' : 'use'} too</> : ''}. Adding this LRU does not change the type.</p>
          <div className="row">
            <button type="button" className="btn" onClick={() => { edit((d) => withCopy(d, type)); go(1); }}>Define a new type from this one</button>
            {stored && <button type="button" className="btn" onClick={() => navigate('descriptions', undefined, { type: type.id })}>Change the type itself</button>}
          </div>
          <p className="as-hint">A new type starts with these ports and needs its own revision or part number. {stored && 'Changing the type is an edit of its own under Descriptions, which shows first what it does to every LRU that uses it. This draft is kept meanwhile.'}</p>
          {lruGuide.current()?.caller && stored && <p className="as-hint">Edits under Descriptions are made to the project at once, also when the draft is given up later.</p>}
        </div>
      </Panel>
    </div>
  );
}

export function PortList({ ports }: { ports: PortType[] }) {
  if (!ports.length) return <p className="muted">It lists no ports, so nothing can be wired.</p>;
  return (
    <div className="scroll-x">
      <table className="t" aria-label="Ports" style={{ minWidth: 640 }}>
        <thead><tr><th scope="col">Port</th><th scope="col">Protocol</th><th scope="col">Direction</th><th scope="col">Supported rates, bit/s</th><th scope="col">Connector</th><th scope="col">Most messages</th></tr></thead>
        <tbody>
          {ports.map((x) => {
            const f = portFacts(x, hasRates(x.protocol));
            return <tr key={x.id}><th scope="row">{x.id}</th><td>{f.protocol}</td><td>{f.direction ?? none}</td><td>{f.rates ?? none}</td><td>{x.connectorPins ?? <span className="muted">Not set</span>}</td><td>{x.capacity ?? <span className="muted">No limit given</span>}</td></tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}

function NewPorts({ draft, edit, problems }: StepProps) {
  return (
    <div className="as-body">
      <PortCards
        name={draft.type.name} ports={draft.ports} problems={problems}
        // A port that is taken out leaves no wire behind.
        onChange={(change) => edit((d) => { const ports = change(d.ports); return { ...d, ports, wires: Object.fromEntries(Object.entries(d.wires).filter(([key]) => ports.some((x) => x.key === key))) }; })}
      />
    </div>
  );
}

/** The ports of a new type, to fill in. */
export function PortCards({ name, ports, problems, onChange }: { name: string; ports: PortForm[]; problems: StepProps['problems']; onChange: (change: (ports: PortForm[]) => PortForm[]) => void }) {
  const focus = (key: string) => setTimeout(() => document.getElementById(controlId(portField(key, 'id')))?.focus());
  const add = (port: PortForm) => { onChange((all) => [...all, port]); focus(port.key); };
  const remove = (key: string) => {
    onChange((all) => all.filter((x) => x.key !== key));
    setTimeout(() => document.getElementById(controlId('add-port'))?.focus());
  };
  return (
    <Panel title={`Ports of ${name.trim() || 'the new type'}`} note="What the hardware can do, not what it is wired to">
      <p style={{ fontSize: 13 }}>List every port, also those that stay free. Leave blank what is not known: it is then shown as not defined, never as impossible.</p>
      {ports.map((x, i) => <PortCard key={x.key} port={x} index={i} problems={problems} onChange={(part) => onChange((all) => all.map((y) => (y.key === x.key ? { ...y, ...part } : y)))} onRepeat={() => add(portLike(ports, x))} onRemove={() => remove(x.key)} />)}
      <div className="as-gap"><button type="button" className="btn" id={controlId('add-port')} onClick={() => add(blankPort(ports))}>Add port</button></div>
    </Panel>
  );
}

function PortCard({ port: x, index, problems, onChange, onRepeat, onRemove }: { port: PortForm; index: number; problems: StepProps['problems']; onChange: (part: Partial<PortForm>) => void; onRepeat: () => void; onRemove: () => void }) {
  const name = x.id.trim() || `port ${index + 1}`;
  const text = (field: Exclude<keyof PortForm, 'key' | 'protocol' | 'direction'>, label: string, hint?: string) =>
    <Text field={portField(x.key, field)} label={label} value={x[field]} onChange={(v) => onChange({ [field]: v })} problems={problems} hint={hint} numeric={field === 'capacity'} />;
  return (
    <section className="as-route as-gap" aria-label={name[0].toUpperCase() + name.slice(1)}>
      <div className="as-route-head">
        <h3>{name[0].toUpperCase() + name.slice(1)}</h3>
        <span style={{ flex: '1 1 0' }} />
        <button type="button" className="btn" aria-label={`Add another port like ${name}`} onClick={onRepeat}>Add one like it</button>
        <button type="button" className="btn" aria-label={`Remove ${name}`} onClick={onRemove}>Remove</button>
      </div>
      <div className="as-form">
        {text('id', 'Port ID', 'For example CAN1 or A429-TX2')}
        <Pick field={portField(x.key, 'protocol')} label="Protocol" value={x.protocol} onChange={(protocol) => onChange({ protocol })} problems={problems}>
          {!x.protocol && <option value="">Choose</option>}{protocolNames().map((y) => <option key={y}>{y}</option>)}{!!x.protocol && !isKnownProtocol(x.protocol) && <option value={x.protocol}>{x.protocol} (unknown type)</option>}
        </Pick>
        <Pick field={portField(x.key, 'direction')} label="Direction" value={x.direction} onChange={(v) => onChange({ direction: v as PortForm['direction'] })} problems={problems}>
          <option value="">Not defined</option>{DIRECTIONS.map((y) => <option key={y}>{y}</option>)}
        </Pick>
        {hasRates(x.protocol) && <Text field={portField(x.key, 'rates')} label="Supported rates, bit/s" value={x.rates} onChange={(rates) => onChange({ rates })} hint="For example 250, 500 kbit/s"
          problems={ratesProblem(x.rates) ? [{ field: portField(x.key, 'rates'), text: ratesProblem(x.rates)! }] : problems} />}
        {text('variant', 'Variants', 'For example CAN 2.0B')}
        {text('connectorPins', 'Connector and pins', 'For example J1 / 3-4')}
      </div>
      <details open={!!(x.capacity || x.resource || x.electrical) || undefined}>
        <summary>Limits and electrical</summary>
        <div className="as-form as-gap">
          {text('capacity', 'Most messages it can handle', 'Blank when no limit is given')}
          {text('resource', 'Shared resource', 'Ports naming the same one cannot be used together')}
          {text('electrical', 'Electrical')}
        </div>
      </details>
    </section>
  );
}
