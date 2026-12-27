import { useMemo, useState } from 'react';
import { descriptionsOf, typeName } from '../../lib/deviceCatalogue';
import { coverage, deviceMessages } from '../../../core/coverage';
import { endpointsOf, portLabel, typeOf } from '../../../core/ports';
import { onTopology } from '../../lib/lanes';
import { findingsOf } from '../../lib/recordFindings';
import { Go, select } from '../../lib/router';
import { busScreen, carrierBuses, list, plural } from '../../../core/routing';
import { methodChoice } from '../../../core/sampling';
import { deviceOf } from '../../../core/lookup';
import { useProject } from '../../model/store';
import type { Device, Message } from '../../../core/model/types';
import { IdentityPanel, PowerPanel } from '../devices/DeviceFields';
import { calledWithSource } from '../../../core/sources';
import { Findings } from './Findings';
import type { InspectorProps } from './Inspector';
import { Facts, Gone, Mark, More, Section } from './parts';

const about = findingsOf('device');

/** An LRU, looked at without leaving the list or the drawing. Its ports and wiring are edited on its own page. */
export function DeviceInspector({ id }: InspectorProps) {
  const { project: p } = useProject();
  const [editing, setEditing] = useState(false);
  const d = deviceOf(p, id);
  const messages = useMemo(() => (d ? deviceMessages(p, d.id) : []), [p, d]);
  const software = useMemo(() => (d ? coverage(p, d.id) : undefined), [p, d]);
  if (!d) return <Gone id={id} what="device" onClear={() => select(undefined)} />;
  const type = typeOf(p, d);
  const of = (role: 'P' | 'S') => messages.filter((x) => x.role === role).map((x) => x.message);
  const receives = of('S');
  const choice = methodChoice(p, d);
  const fromType = type && <Mark kind="inherited" from="the LRU type" title={`Set for ${type.name}, and so for every LRU of that type`} />;
  const part = (own: string | undefined, given: string | undefined) => (given?.trim() ? { value: given, mark: fromType } : { value: own });

  return (
    <>
      <div>
        <h2 tabIndex={-1}>{d.id}</h2>
        {d.title && <p>{d.title}</p>}
        <p><Go to="devices" param={d.id}>Open the LRU page</Go></p>
      </div>
      <Section title="Identity">
        <Facts of={[
          { label: 'Permanent ID', value: d.uid && <span className="mono">{d.uid}</span> },
          { label: 'Description', value: descriptionsOf(p).get(d.interfaceRevision ?? ''), absent: 'None', optional: true },
          { label: 'LRU type', value: type ? typeName(type) : d.typeId && <span className="warn">{d.typeId}, not in the project</span>, absent: 'None', optional: true },
          { label: 'Supplier', ...part(d.supplier, type?.manufacturer) },
          { label: 'Hardware part', ...part(d.hardwarePart, type?.partNumber) },
          { label: 'Software part', value: d.softwarePart },
          { label: 'Assurance level', value: d.assuranceLevel },
        ]} />
        <div><button type="button" className="btn" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? 'Close identity and power' : 'Edit identity and power'}</button></div>
        {editing && <><IdentityPanel device={d} /><PowerPanel device={d} /></>}
      </Section>

      <Ports device={d} />

      <Section title="Messages">
        <h4>Publishes {of('P').length}</h4>
        <Messages of={of('P')} device={d.id} role="P" />
        <h4>Receiver of {receives.length}</h4>
        <Messages of={receives} device={d.id} role="S" />
      </Section>

      <Section title="Sampling and software">
        <Facts of={[
          { label: 'Sample rate', value: d.sampling?.rateHz && `${d.sampling.rateHz} Hz`, optional: !receives.length, below: <Go to="devices" param={d.id} target={{ receiver: d.id }}>{d.sampling?.rateHz ? 'Change it' : 'Set it'}</Go> },
          { label: 'Sampling method', value: choice.method?.label ?? <span className="error">{choice.id}, not in the project</span>, mark: choice.source === 'default' && <Mark kind="inherited" from="the default" title="No method is chosen for this LRU" /> },
          { label: 'Paths with a variable', value: software!.total ? <span className={software!.mapped < software!.total ? 'warn' : 'ok'}>{software!.mapped} of {software!.total}</span> : undefined, absent: 'It has no signals', optional: true, below: <Go to="software" param={d.id}>Signal bindings</Go> },
        ]} />
      </Section>

      <Findings id={d.id} what="device" of={about} />
      <div className="row">
        <Go to="topology" target={onTopology(p, d)}>Show {d.id} on Topology</Go>
        <Go to="routing" param={d.id}>Roles of {d.id} on Routing</Go>
        <Go to="connectors" param={d.id}>Connectors of {d.id}</Go>
      </div>
    </>
  );
}

function Ports({ device: d }: { device: Device }) {
  const { project: p } = useProject();
  const ports = useMemo(() => endpointsOf(p, d), [p, d]);
  return (
    <Section title="Ports" note={ports.length ? plural(ports.length, 'port') : undefined}>
      {!ports.length && <p className="warn">No port, so it is on no bus.</p>}
      <More label={`Ports of ${d.id}`} of={ports.map((e, i) => (
        <li key={i}>
          <Go to="devices" param={e.index === undefined ? d.id : portLabel(e)} aria-label={`Port ${portLabel(e)}`}>{e.name}</Go>{' '}
          {e.bus ? <>on <Go to={busScreen(p, e.bus)} param={e.bus}>{e.bus}</Go></> : <span className="muted">Unconnected</span>}
        </li>
      ))} />
    </Section>
  );
}

function Messages({ of, device, role }: { of: Message[]; device: string; role: 'P' | 'S' }) {
  const { project: p } = useProject();
  if (!of.length) return <p className="muted">None.</p>;
  return (
    <More label={role === 'P' ? 'Published' : 'Receiver of'} of={of.map((m) => {
      const buses = carrierBuses(p, m.id, device);
      return (
        <li key={m.id}>
          <Go to="routing" param={m.id} target={role === 'P' ? { publisher: device } : { receiver: device }} aria-label={`${calledWithSource(p, m)} at ${device} on Routing`}>{calledWithSource(p, m)}</Go>{' '}
          {buses.length ? `on ${list(buses)}` : <span className="warn">pending, no wiring carries it</span>}
        </li>
      );
    })} />
  );
}
