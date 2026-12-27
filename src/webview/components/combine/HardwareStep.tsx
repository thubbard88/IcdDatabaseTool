import { NEW_TYPE } from '../../lib/addLru';
import { at, busName, portField, typeOfAll, typePorts, unknownPorts, untyped, withPorts } from '../../lib/combine';
import { deviceName, deviceOf } from '../../../core/instances/values';
import { protocolNames } from '../../../core/protocols';
import { Pick, Text } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './Combine';

export function HardwareStep({ d, draft, edit, problems }: StepProps) {
  const type = typeOfAll(d, draft);
  const model = deviceName(d, draft.model);
  const given = [draft.model, ...draft.others].find((id) => deviceOf(d, id)?.typeId !== undefined);
  const name = d.deviceTypes?.find((t) => t.id === type)?.name;
  const ports = typePorts(d, draft);
  const waiting = untyped(d, draft);
  return (
    <div className="as-body">
      <Panel title="LRU type">
        {given ? <p>{deviceName(d, given)} is <strong>{name}</strong> already, so all of them are.</p> : (
          <div className="as-form">
            <Pick field="typeId" label="Hardware of all of them" value={type} onChange={(typeId) => edit((x) => withPorts(d, { ...x, typeId, ports: {} }))} problems={problems}>
              <option value={NEW_TYPE}>New type, made from {model}</option>
              {(d.deviceTypes ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}{t.revision ? `, revision ${t.revision}` : ''}</option>)}
            </Pick>
            {type === NEW_TYPE && <Text field="typeName" label="Name of the type" value={draft.typeName} placeholder="ADC-500" onChange={(typeName) => edit((x) => ({ ...x, typeName }))} problems={problems} />}
            {unknownPorts(d, draft).map((p) => (
              <Pick key={p.id} field={`protocol-${p.id}`} label={`Protocol of ${p.name}, which is not wired`} value={draft.protocols[p.id] ?? ''} onChange={(to) => edit((x) => ({ ...x, protocols: { ...x.protocols, [p.id]: to } }))} problems={problems}>
                <option value="">Choose a protocol</option>
                {protocolNames().map((x) => <option key={x}>{x}</option>)}
              </Pick>
            ))}
          </div>
        )}
        {type === NEW_TYPE && <p className="as-hint as-gap">It gets the ports of {model}. Direction and rates are not known from the wiring, and stay open until you enter them under Descriptions.</p>}
      </Panel>
      {waiting.map((device) => (
        <Panel key={device.id} title={`Ports of ${deviceName(d, device.id)}`}>
          <div className="as-form">
            {device.ports.map((p) => (
              <Pick key={p.id} field={portField(device.id, p.id)} label={`${p.name}${p.bus ? ` on ${busName(d, p.bus)}` : ', not wired'}`} value={draft.ports[at(device.id, p.id)] ?? ''} onChange={(to) => edit((x) => ({ ...x, ports: { ...x.ports, [at(device.id, p.id)]: to } }))} problems={problems}>
                <option value="">Choose a port of the type</option>
                {ports.map((t) => <option key={t.id} value={t.id}>{t.id}{t.protocol ? `, ${t.protocol}` : ''}</option>)}
              </Pick>
            ))}
          </div>
          {!device.ports.length && <p className="muted">It has no ports.</p>}
          {device.ports.length > ports.length && <p className="callout warn as-gap">It has more ports than the type. Start from {deviceName(d, device.id)} in step 1, or give it other hardware.</p>}
        </Panel>
      ))}
      {!waiting.length && <p className="muted">Nothing to match: all of them have this type.</p>}
    </div>
  );
}
