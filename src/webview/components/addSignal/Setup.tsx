import { useState } from 'react';
import { allReceivers, publisherOf } from '../../lib/addSignal';
import type { Draft } from '../../lib/addSignalFrames';
import type { RouteCheck, SetupTarget } from '../../lib/addSignalRoutes';
import { editProblem, portKey, sameType, wireProblem, withStaged, type PortUse, type StagedEdit } from '../../../core/hardware';
import { addBus, isBusProtocol, suggestBusName } from '../../../core/busEdit';
import { busProtocols, carriesFrames, defaultsOf, portFits, valueOf } from '../../../core/protocols';
import { rateSetting } from '../../../core/interfaces';
import { endpointsOf, portLabel, protocolOf, receives as canReceive, sends as canSend } from '../../../core/ports';
import { busByName, deviceById, list } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import { Panel } from '../ui';
import { Pick, Text } from '../guided/fields';
import { Form, LruSetup, problemsIn } from '../guided/LruSetup';

/** One missing definition, completed inside the draft. Nothing is kept until it is staged. */

interface Props {
  base: Project;
  /** The project as it is, where `base` already holds what the draft has staged. */
  stored?: Project;
  draft: Draft;
  check: RouteCheck;
  target: SetupTarget;
  /** Adds to the draft and returns to the check. */
  onStage: (edits: StagedEdit[]) => void;
  onBack: () => void;
}

export function Setup(props: Props) {
  // Judged in the hardware as staged so far, which is what the new edits will be applied to.
  const hardware = withStaged(props.base, props.draft.staged).project;
  const t = props.target;
  if (t.screen === 'lru') return <LruSetup device={t.device} stored={props.stored ?? props.base} hardware={hardware} use={portUse(hardware, props.base, props.draft, t.device)} onStage={props.onStage} onBack={props.onBack} />;
  if (t.screen === 'connect') return <ConnectSetup {...props} receiver={t.receiver} />;
  return t.bus ? <RateSetup {...props} bus={t.bus} hardware={hardware} /> : <BusSetup {...props} receiver={t.receiver} hardware={hardware} />;
}

/** What the route asks of this LRU: the protocols are those of the ports at the other end. */
function portUse(hardware: Project, base: Project, draft: Draft, device: string): PortUse {
  const [publisher, receivers] = [publisherOf(base, draft), allReceivers(base, draft)];
  const receives = receivers.includes(device);
  const others = receives ? [publisher] : receivers;
  const ends = others.flatMap((id) => { const d = deviceById(hardware, id); return d ? endpointsOf(hardware, d) : []; }).filter((e) => (receives ? canSend(e) : canReceive(e)));
  return { sends: device === publisher, receives, protocols: [...new Set(ends.flatMap((e) => protocolOf(hardware, e) ?? []))].filter((protocol) => carriesFrames({ protocol })) };
}

function ConnectSetup({ check, receiver, onStage, onBack }: Props & { receiver: string }) {
  const ways = check.routes.find((r) => r.receiver === receiver)?.connections ?? [];
  const [chosen, setChosen] = useState(ways.length === 1 ? 0 : -1);
  const [tried, setTried] = useState(false);
  const c = ways[chosen];
  const edits = c ? [c.from, c.to].filter((e) => !e.bus).map((e): StagedEdit => ({ kind: 'wire', device: e.device, port: portKey(e), bus: c.bus })) : [];
  const problems = c ? problemsIn(check.project, edits) : ['Choose a connection.'];
  const twins = c ? sameType(check.project, receiver) : [];
  return (
    <Panel title={`Connect ${receiver}`} note="Only free ports are offered. No port in use is moved">
      <Form label={`Connect ${receiver}`} problems={problems} tried={tried} onBack={onBack} onSubmit={() => (problems.length ? setTried(true) : onStage(edits))}>
        <fieldset>
          <legend>Connection</legend>
          {ways.map((w, i) => (
            <label key={i} className="as-check">
              <input type="radio" name="as-connection" checked={chosen === i} onChange={() => setChosen(i)} />
              <span><strong>{w.bus}</strong>: {[w.from, w.to].map((e) => `${portLabel(e)}${e.bus ? ', wired already' : ', to be wired'}`).join('; ')}</span>
            </label>
          ))}
          {!ways.length && <p className="muted">There is nothing left to connect. Go back to the check.</p>}
        </fieldset>
        {twins.length > 0 && <p className="secondary" style={{ fontSize: 13 }}>{list(twins)} {twins.length === 1 ? 'is the same type and keeps its' : 'are the same type and keep their'} own wiring. The type is not changed.</p>}
      </Form>
    </Panel>
  );
}

function RateSetup({ hardware, bus: name, onStage, onBack }: Props & { hardware: Project; bus: string }) {
  const bus = busByName(hardware, name);
  const label = valueOf(defaultsOf(bus?.protocol ?? ''))?.rateLabel ?? 'Bit rate';
  const [value, setValue] = useState('');
  const [tried, setTried] = useState(false);
  const edit: StagedEdit = { kind: 'busSetting', bus: name, label, value };
  const why = editProblem(hardware, edit);
  return (
    <Panel title={`Speed of ${name}`}>
      <Form label={`Set up ${name}`} problems={why ? [why] : []} tried={tried} onBack={onBack} onSubmit={() => (why ? setTried(true) : onStage([edit]))}>
        <div className="as-form"><Text field="bus-rate" label={label} value={value} onChange={setValue} problems={[]} hint="For example 250 kbit/s" /></div>
      </Form>
    </Panel>
  );
}

function BusSetup({ base, draft, check, hardware, receiver, onStage, onBack }: Props & { hardware: Project; receiver: string }) {
  const wanted = check.routes.find((r) => r.receiver === receiver)?.connections.find((c) => c.newBus)?.newBus;
  const first = wanted && isBusProtocol(wanted.protocol) ? wanted.protocol : 'CAN';
  /** The usual settings, except where the ports at both ends ask for something else. */
  const usual = (protocol: string) => valueOf(defaultsOf(protocol));
  const defaults = (protocol: string) => Object.fromEntries((usual(protocol)?.settings ?? []).map(({ label: l, initial }) => {
    if (protocol === first && l === usual(protocol)!.rateLabel && wanted?.bitRate) return [l, rateSetting(protocol, wanted.bitRate)];
    return [l, protocol === first && l === 'Variant' && wanted?.variant ? wanted.variant : initial];
  }));
  const [protocol, setProtocol] = useState(first);
  const [name, setName] = useState(() => suggestBusName(hardware, first));
  const [settings, setSettings] = useState<Record<string, string>>(() => defaults(first));
  const [ports, setPorts] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);

  const bus: StagedEdit = { kind: 'bus', name, protocol, settings };
  const wrong = editProblem(hardware, bus);
  const made = wrong ? addBus(hardware, name, protocol) : withStaged(hardware, [bus]).project;
  const publisher = publisherOf(base, draft);
  const lrus = [publisher, ...allReceivers(base, draft)].filter((id) => deviceById(made, id));
  const rows = lrus.map((id) => {
    const ends = endpointsOf(made, deviceById(made, id)!).filter((e) => !e.type || portFits(protocol, e.type));
    const free = ends.filter((e) => !e.bus && !wireProblem(made, e, name.trim()));
    const needed = id === publisher || check.routes.some((r) => r.receiver === id && r.result !== 'Compatible');
    return { id, free, used: ends.filter((e) => e.bus), port: ports[id] ?? (needed && free[0] ? portKey(free[0]) : '') };
  });
  const edits: StagedEdit[] = [bus, ...rows.filter((r) => r.free.some((e) => portKey(e) === r.port)).map((r): StagedEdit => ({ kind: 'wire', device: r.id, port: r.port, bus: name.trim() }))];
  const problems = wrong ? [wrong] : problemsIn(hardware, edits);
  return (
    <Panel title="Define a bus" note={hardware.buses.length ? `In the project: ${list(hardware.buses.map((b) => b.name))}` : undefined}>
      <Form label="Define a bus" problems={problems} tried={tried} onBack={onBack} onSubmit={() => (problems.length ? setTried(true) : onStage(edits))}>
        <div className="as-form">
          <Text field="bus-name" label="Bus name" value={name} onChange={setName} problems={[]} />
          <Pick field="bus-protocol" label="Protocol" value={protocol} problems={[]} onChange={(v) => { setProtocol(v); setName(suggestBusName(hardware, v)); setSettings(defaults(v)); setPorts({}); }}>
            {busProtocols().map((x) => <option key={x}>{x}</option>)}
          </Pick>
          {(usual(protocol)?.settings ?? []).map(({ label: l }) => <Text key={l} field={`bus-${l}`} label={l} value={settings[l] ?? ''} problems={[]} onChange={(v) => setSettings({ ...settings, [l]: v })} />)}
        </div>
        <div className="scroll-x">
          <table className="t" aria-label="Proposed connections" style={{ minWidth: 460 }}>
            <thead><tr><th scope="col">LRU</th><th scope="col">Port to wire to {name.trim() || 'the bus'}</th><th scope="col">Already in use</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.id}</th>
                  <td>
                    {r.free.length ? (
                      <select aria-label={`Port of ${r.id}`} value={r.port} onChange={(e) => setPorts({ ...ports, [r.id]: e.target.value })}>
                        <option value="">Do not connect</option>{r.free.map((e) => <option key={portKey(e)} value={portKey(e)}>{e.name}</option>)}
                      </select>
                    ) : <span className="muted">No free port fits</span>}
                  </td>
                  <td>{r.used.length ? r.used.map((e) => `${e.name} on ${e.bus}`).join(', ') : <span className="muted">None</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="as-hint">Ports in use stay where they are.</p>
      </Form>
    </Panel>
  );
}
