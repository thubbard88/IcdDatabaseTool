import { useState, type ReactNode } from 'react';
import { allReceivers, freshId, publisherOf } from '../../lib/addSignal';
import type { Draft } from '../../lib/addSignalFrames';
import type { RouteCheck, SetupTarget } from '../../lib/addSignalRoutes';
import { editProblem, portKey, sameType, typeEvidence, wireProblem, withStaged, type StagedEdit } from '../../lib/guided/hardware';
import { addBus, isBusProtocol, suggestBusName } from '../../lib/busEdit';
import { busProtocols, defaultsOf, portFits, valueOf } from '../../lib/protocols';
import { fillFromWiring, rateSetting, typeFromDevice, typeImpact } from '../../lib/interfaces';
import { endpointsOf, portLabel, typeOf } from '../../lib/ports';
import { busByName, deviceById, list } from '../../lib/routing';
import { samplingMethods } from '../../lib/sampling';
import type { DeviceType, Project } from '../../model/types';
import { PortTable, readType, rowOf, type Row } from '../interfaces/PortTable';
import { RouteChanges } from '../interfaces/RouteChanges';
import { Panel } from '../ui';
import { Check, Pick, Text } from '../guided/fields';

/** One missing definition, completed inside the draft. Nothing is kept until it is staged. */

interface Props {
  base: Project;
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
  if (t.screen === 'lru') return <LruSetup {...props} device={t.device} hardware={hardware} />;
  if (t.screen === 'connect') return <ConnectSetup {...props} receiver={t.receiver} />;
  return t.bus ? <RateSetup {...props} bus={t.bus} hardware={hardware} /> : <BusSetup {...props} receiver={t.receiver} hardware={hardware} />;
}

function Form({ label, problems, tried, onSubmit, onBack, children }: { label: string; problems: string[]; tried: boolean; onSubmit: () => void; onBack: () => void; children: ReactNode }) {
  return (
    <form aria-label={label} className="stack" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      {children}
      {tried && problems.length > 0 && <div className="callout error" role="alert">{problems.map((x) => <p key={x}>{x}</p>)}</div>}
      <div className="row">
        <button type="submit" className="btn primary">Stage and return</button>
        <button type="button" className="btn" onClick={onBack}>Back without staging</button>
        <span className="as-hint">Staging changes this draft, not the project.</span>
      </div>
    </form>
  );
}

const problemsIn = (p: Project, edits: StagedEdit[]): string[] => withStaged(p, edits).problems.map((x) => x.text);

const NEW = '+';

function LruSetup({ base, draft, device, hardware, onStage, onBack }: Props & { device: string; hardware: Project }) {
  const d = deviceById(hardware, device);
  const current = d && typeOf(hardware, d);
  const types = hardware.deviceTypes ?? [];
  const newId = freshId(hardware, 'deviceTypes');
  // A new type for an LRU that is wired already starts from its ports, for someone to confirm.
  const started = (): DeviceType => (d ? { ...fillFromWiring(hardware, typeFromDevice(hardware, d).type, [d]), id: newId } : { id: newId, name: '', ports: [] });
  const start = current ?? started();
  const [title, setTitle] = useState('');
  const [typeId, setTypeId] = useState(current?.id ?? (d ? NEW : ''));
  const [head, setHead] = useState<DeviceType>(start);
  const [rows, setRows] = useState<Row[]>(() => start.ports.map((x) => rowOf(x, !!current)));
  const [editing, setEditing] = useState(!!current);
  const [accepted, setAccepted] = useState<string>();
  const [rate, setRate] = useState(d?.sampling?.rateHz === undefined ? '' : String(d.sampling.rateHz));
  const [method, setMethod] = useState(d?.sampling?.method ?? '');
  const [tried, setTried] = useState(false);

  const load = (t: DeviceType, stored: boolean) => { setHead(t); setRows(t.ports.map((x) => rowOf(x, stored))); setAccepted(undefined); };
  const pick = (id: string) => {
    setTypeId(id);
    setEditing(false);
    const t = types.find((x) => x.id === id);
    if (id === NEW) load(started(), false);
    else if (t) load(t, true);
  };
  const isNew = typeId === NEW;
  const shown = isNew || (editing && !!typeId);
  const { type, problems: typed } = readType(head, rows);
  const before = types.find((t) => t.id === type.id);
  const changed = shown && JSON.stringify(before) !== JSON.stringify(type);
  const evidence = changed && !typed.length ? typeEvidence(hardware, type) : undefined;
  const receives = allReceivers(base, draft).includes(device);
  const hz = rate.trim() ? Number(rate) : undefined;
  const sampled = receives && (hz !== d?.sampling?.rateHz || method !== (d?.sampling?.method ?? ''));
  const chosen = isNew ? type.id : typeId;

  const edits: StagedEdit[] = [
    ...(changed ? [{ kind: 'type' as const, type, ...(accepted ? { accepted } : {}) }] : []),
    ...(!d ? [{ kind: 'device' as const, id: device, title, typeId: chosen }] : current?.id !== chosen ? [{ kind: 'install' as const, device, typeId: chosen }] : []),
    ...(sampled ? [{ kind: 'sampling' as const, device, ...(hz === undefined ? {} : { rateHz: hz }), method }] : []),
  ];
  const own = [
    ...(typeId ? [] : ['Choose an LRU type, or define a new one.']),
    ...(shown ? typed : []),
    ...(receives && rate.trim() && !(hz! > 0) ? ['The read rate must be a number above zero.'] : []),
  ];
  const problems = own.length ? own : edits.length ? problemsIn(hardware, edits) : ['Nothing has been changed.'];
  const others = current && !isNew ? sameType(hardware, device) : [];
  const impact = evidence ? typeImpact(hardware, type) : undefined;
  const headField = (key: 'name' | 'manufacturer' | 'partNumber' | 'revision', label: string) => (
    <Text field={`type-${key}`} label={label} value={head[key] ?? ''} problems={[]} onChange={(v) => { setAccepted(undefined); setHead({ ...head, [key]: v }); }} />
  );
  return (
    <Panel title={d ? `Hardware of ${device}` : `Install ${device}`} note={d ? d.title : 'Not in the project yet'}>
      <Form label={`Set up ${device}`} problems={problems} tried={tried} onBack={onBack} onSubmit={() => (problems.length ? setTried(true) : onStage(edits))}>
        <div className="as-form">
          {!d && <Text field="lru-title" label="What it is" value={title} onChange={setTitle} problems={[]} hint="For example: flight control computer, channel B" />}
          <Pick field="lru-type" label="LRU type" value={typeId} onChange={pick} problems={[]} hint={d && isNew ? 'Started from the ports wired today. Confirm each one.' : undefined}>
            <option value="">Choose a type</option>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}{t.revision ? `, revision ${t.revision}` : ''}</option>)}
            <option value={NEW}>New type</option>
          </Pick>
          {receives && <Text numeric field="lru-rate" label="Reads its inputs at, Hz" value={rate} onChange={setRate} problems={[]} hint="Without it the delay cannot be completed" />}
          {receives && (
            <Pick field="lru-method" label="Sampling method" value={method} onChange={setMethod} problems={[]}>
              <option value="">Not chosen, the default is used</option>
              {samplingMethods(hardware).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </Pick>
          )}
        </div>
        {typeId && !shown && <div><button type="button" className="btn" onClick={() => setEditing(true)}>Change this type</button></div>}
        {shown && (
          <section aria-label="LRU type" className="stack">
            {others.length > 0 && <p className="callout warn">{list(others)} {others.length === 1 ? 'is' : 'are'} the same type. A change here applies to {others.length === 1 ? 'it' : 'them'} too. For hardware that really differs, choose New type and give it its own revision.</p>}
            <div className="as-form">{headField('name', 'Type name')}{headField('manufacturer', 'Manufacturer')}{headField('partNumber', 'Part number')}{headField('revision', 'Revision')}</div>
            <PortTable rows={rows} onRows={(next) => { setAccepted(undefined); setRows(next); }} />
            <div><button type="button" className="btn" onClick={() => { setAccepted(undefined); setRows([...rows, rowOf({ id: '', protocol: 'CAN' }, false)]); }}>Add port</button></div>
          </section>
        )}
        {impact && (
          <div className="callout" role="group" aria-label="Effect of the change" style={{ fontSize: 13 }}>
            {impact.removed.length > 0 && <p className="warn">Removes {list(impact.removed)}.</p>}
            <p>Installations of this type:</p>
            <ul className="as-list">{impact.installations.map((x) => <li key={x.device}><strong>{x.device}</strong>: {x.notes.length ? x.notes.join(' ') : 'its wiring still fits.'}</li>)}</ul>
            <RouteChanges changes={impact.routes} />
            <Check field="type-accepted" checked={accepted === evidence} onChange={(on) => setAccepted(on ? evidence : undefined)}>I have reviewed what this does to every installation</Check>
          </div>
        )}
      </Form>
    </Panel>
  );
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
