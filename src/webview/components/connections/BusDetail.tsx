import { calledInIds, tag } from '../../../core/stored/requirementCodes';
import { useNamesAfterEdit } from '../bindings/BindingEffect';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { busInUse, removeBus, setBusDraft, detachDevice } from '../../../core/busEdit';
import { connect, endpointFor, portsAgree, type Agreement } from '../../../core/connect';
import { AddWord } from '../buses/AddWord';
import { ScheduleHead, WordSchedule } from '../buses/WordSchedule';
import { SharedAddresses } from '../buses/SharedAddresses';
import { ExportDbc } from '../dbc/ExportDbc';
import { Hint } from '../Hint';
import { UnsentOn } from '../installed/Unsent';
import { Rename } from '../Rename';
import { Panel } from '../ui';
import { focusHere } from '../useArrival';
import { beginMessage } from '../../lib/addMessageSession';
import { LoadFigure } from '../LoadFigure';
import { busLoad } from '../../../core/busLoad';
import { busTypeOf, draftForUnknown, draftOfType } from '../../../core/busTypes';
import { isDbcBus } from '../../../core/dbc/export';
import { HINTS, settingHint } from '../../lib/hints';
import { membersOf } from '../../../core/instances/families';
import { carriesChannels, isKnownProtocol, singleTransmitter } from '../../../core/protocols';
import { rename } from '../../../core/rename';
import { cameBack, Go, select, showRecord } from '../../lib/router';
import type { Target } from '../../../core/places';
import { scheduleOf } from '../../../core/schedule';
import { devicesOn, plural, trafficOn } from '../../../core/routing';
import { useInstances } from '../../model/instances';
import { useProject } from '../../model/store';
import type { Bus, Device, Project } from '../../../core/model/types';
import { calledWithSource } from '../../../core/sources';
import { useChanged, useUnapplied } from '../Unapplied';
import { leaving } from '../../lib/openEdits';
import { AgreeList } from './AgreeList';
import type { TypeForm } from '../buses/BusTypes';
import { Editing } from '../readOnly/Editing';
import { typedProblem, typeBusSetting } from '../../../core/typedSetting';

const ONE_DEVICE = 'Only one LRU is attached. A link needs at least two.';

/** What a device does on this bus: its port role when the link sets one, otherwise its traffic. */
export function deviceRoleText(p: Project, d: Device, bus: Bus): string {
  const port = d.ports.find((x) => x.bus === bus.name);
  if (port?.role) return port.role;
  const { published, subscribed } = trafficOn(p, d.id, bus);
  const pub = published.length;
  const sub = subscribed.length;
  if (pub && sub) return `Publishes ${pub}, receiver of ${sub}`;
  if (pub) return `Publishes ${plural(pub, 'message')}`;
  if (sub) return `Receiver of ${sub}`;
  return 'No messages yet';
}

/** One bus: its settings, its load and the ports on it. */
export function BusDetail({ project, bus, target, onType, onDeleted, onRenamed }: { project: Project; bus: Bus; target?: Target; onType: (form: TypeForm) => void; onDeleted: () => void; onRenamed: () => void }) {
  const [renaming, setRenaming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const renameButton = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const [said, setSaid] = useState<{ was: string; name: string }>();
  const known = isKnownProtocol(bus.protocol);
  const own = busTypeOf(project, bus.protocol);
  const { update, opening, source } = useProject();
  const [names, watchNames] = useNamesAfterEdit(project);
  const uid = useId();
  const inUse = busInUse(project, bus.name);
  const [attaching, setAttaching] = useState(false);
  const free = project.devices.filter((d) => !d.ports.some((x) => x.bus === bus.name));
  const [device, setDevice] = useState('');
  const [port, setPort] = useState('');
  const [role, setRole] = useState<'Transmitter' | 'Receiver'>('Receiver');
  const [tried, setTried] = useState(false);
  const attachTo = useRef<HTMLInputElement>(null);
  // A link that asks for a device to be attached fills the form in. The user presses Attach.
  useEffect(() => {
    if (!target?.device || !target.port || cameBack() || !free.some((d) => d.id === target.device)) return;
    setDevice(target.device);
    setPort(target.port);
    setAttaching(true);
  }, [target]);
  useEffect(() => {
    if (!attaching || !target?.port) return;
    attachTo.current?.scrollIntoView?.({ block: 'center' });
    return focusHere(attachTo.current);
  }, [attaching, target]);
  useUnapplied('attach', `Attach LRU to ${bus.name}`, useChanged(attaching ? [device, port, role] : undefined));
  // Given up by either button that closes the form, so the next opening is blank.
  const closeAttach = () => { setAttaching(false); setDevice(''); setPort(''); setRole('Receiver'); setTried(false); };
  const chosen = free.some((d) => d.id === device) ? device : free[0]?.id ?? '';
  const single = singleTransmitter(bus.protocol);
  const end = endpointFor(project, { device: chosen, port });
  // Where the description says which way the port goes, there is no role to choose.
  const fixed = !!end?.type?.direction && end.type.direction !== 'Bidirectional';
  const given = single && !fixed ? role : undefined;
  const agreement: Agreement = attaching ? portsAgree(project, [{ device: chosen, port, role: given }], { bus: bus.name }) : { lines: [] };
  const attach = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (agreement.reason) return;
    update((p) => connect(p, [{ device: chosen, port, role: given }], { bus: bus.name }));
    closeAttach();
  };
  const load = busLoad(project, bus);
  const schedule = scheduleOf(project, bus);
  const [adding, setAdding] = useState(false);
  const newMessage = () => beginMessage(project, { opening, folder: source.folder }, { screen: 'buses', param: bus.name }, { bus: bus.name });
  const instances = useInstances();
  const members = membersOf(instances.design);
  const devices = devicesOn(project, bus.name);
  const byMessage = (
    <div className="scroll-x">
      <table className="t" style={{ minWidth: 560 }}>
        <thead>
          <tr>
            <th scope="col" style={{ width: '30%' }}>Message</th>
            <th scope="col" style={{ width: '20%' }}>Publisher</th>
            <th scope="col" style={{ width: '15%' }}>Rate</th>
            <th scope="col" style={{ width: '20%' }}>On the wire</th>
            <th scope="col" style={{ width: '15%' }}>Load</th>
          </tr>
        </thead>
        <tbody>
          {load.rows.map((r) => (
            <tr key={r.message.id}>
              <th scope="row"><Go to="messages" param={r.message.id}>{calledWithSource(project, r.message)}</Go>{members.has(r.message.id) && <div className="mono muted" style={{ fontWeight: 400 }}>{r.message.id}</div>}</th>
              <td>{r.publisher}</td>
              <td>{r.rate}</td>
              <td className="mono">{r.wire}</td>
              <td className="mono">{load.unassessed ? 'Unassessed' : `${r.pct.toFixed(2)}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <>
      <Panel
        title={`${bus.name} · settings`}
        actions={
          <span className="row">
            <span className="mono muted">{bus.id} · {bus.protocol}</span>
            <span className="with-hint">
              <Editing><label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                <input type="checkbox" checked={!!bus.draft} onChange={(e) => update((p) => setBusDraft(p, bus.name, e.target.checked))} />
                <span>Provisional</span>
              </label></Editing>
              <Hint of={HINTS.draft} />
            </span>
            <Editing>{!carriesChannels(bus) && (schedule
              ? <button ref={addButton} type="button" className="btn" style={{ minHeight: 32, padding: '6px 12px' }} aria-expanded={adding} onClick={() => setAdding(!adding)}>{schedule.rule.add}</button>
              : <button type="button" className="btn" style={{ minHeight: 32, padding: '6px 12px' }} title={`A new message that goes on ${bus.name}, step by step`} onClick={newMessage}>Add message on this bus</button>)}</Editing>
            {isDbcBus(bus) && <button type="button" className="btn" style={{ minHeight: 32, padding: '6px 12px' }} aria-expanded={exporting} onClick={() => setExporting(!exporting)}>Export DBC</button>}
            <Editing><button ref={renameButton} type="button" className="btn" style={{ minHeight: 32, padding: '6px 12px' }} aria-expanded={renaming} onClick={() => leaving(() => { setSaid(undefined); setRenaming(!renaming); }, 'rename')}>Rename bus</button>
            <button
              type="button" className="btn danger" style={{ minHeight: 32, padding: '6px 12px' }}
              disabled={inUse.length > 0} title={inUse.length ? `Cannot delete: ${inUse.join(', ')}.` : 'Delete this bus'}
              onClick={() => { update((p) => removeBus(p, bus.name)); onDeleted(); }}
            >
              Delete bus
            </button></Editing>
          </span>
        }
      >
        {adding && schedule && <AddWord bus={bus} rule={schedule.rule} onNew={newMessage} onClose={() => { setAdding(false); addButton.current?.focus(); }} onAdded={(at) => { setAdding(false); addButton.current?.focus(); showRecord(bus.name); select(at); }} />}
        <p role="status" className={said?.name === bus.name ? 'ok' : 'sr-only'}>{said?.name === bus.name ? `Renamed ${said.was} to ${said.name}.` : ''}</p>
        {renaming && <Rename kind="buses" name={bus.name} onCancel={() => { setRenaming(false); renameButton.current?.focus(); }} onRename={(name) => { update((p) => rename(p, 'buses', bus.name, name)); setRenaming(false); renameButton.current?.focus(); setSaid({ was: bus.name, name }); onRenamed(); }} />}
        {bus.code && (project.requirementIds ? calledInIds(project, bus) !== tag(bus.name) : bus.code !== bus.name) && <p className="muted" style={{ fontSize: 13 }}>IDs of requirements call it {project.requirementIds ? `${calledInIds(project, bus)}. That stays, whatever its name is.` : `${bus.code}, its first name.`}</p>}
        {!known && (
          <div className="callout warn row" style={{ marginBottom: 12 }}>
            <span style={{ flex: '1 1 260px' }}>{bus.protocol} is an unknown bus type. It may come from a newer version. Everything about this bus is kept, and its settings can be changed once the type is defined.</span>
            <Editing><button type="button" className="btn" onClick={() => onType({ draft: draftForUnknown(project, bus.protocol) })}>Define {bus.protocol}</button></Editing>
          </div>
        )}
        <Editing><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '14px 16px', marginTop: 2 }}>
          {bus.settings.map(([label, value], i) => {
            const problem = typedProblem(bus, label, value);
            return (
              <div key={label} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, minWidth: 0 }}>
                <span className="with-hint"><label htmlFor={`${uid}${i}`} className="muted">{label}</label><Hint of={settingHint(bus.protocol, label)} /></span>
                <input
                  id={`${uid}${i}`} value={value} disabled={!known} aria-invalid={!!problem} style={{ width: '100%', padding: '8px 10px', fontSize: 14, borderColor: problem ? 'var(--error)' : undefined }}
                  onChange={(e) => update((p) => typeBusSetting(p, bus.name, label, e.target.value))}
                />
                {problem && <span className="error" role="alert">{problem}</span>}
              </div>
            );
          })}
        </div></Editing>
        {own && <p style={{ marginTop: 12, fontSize: 13 }}>{own.description ? `${own.description.replace(/\.$/, '')}. ` : ''}These fields come from the bus type {own.name}. <Editing><button type="button" className="btn" style={{ minHeight: 28, padding: '2px 10px' }} onClick={() => onType({ draft: draftOfType(own), was: own.name })}>Edit bus type</button></Editing></p>}
        {known && !own && <p className="muted" style={{ marginTop: 12, fontSize: 12 }}>
          These fields come from the {bus.protocol} protocol plugin. Other interface types show their own.
        </p>}
      </Panel>

      {exporting && isDbcBus(bus) && <ExportDbc bus={bus} onClose={() => setExporting(false)} />}

      <UnsentOn bus={bus.name} />

      <Panel title="Bus loading" hint={HINTS.load} actions={<span className="secondary" style={{ fontSize: 13 }}>{load.basis}</span>}>
        <LoadFigure bus={bus} load={load} unverified={!!schedule?.problems.length} />
        {schedule && <ScheduleHead bus={bus} schedule={schedule} />}
        {schedule ? <WordSchedule bus={bus} load={load} schedule={schedule} target={target} byMessage={byMessage} /> : byMessage}
        {load.rows.length === 0 && (
          <div className="secondary" style={{ fontSize: 13, padding: '8px 10px' }}><p>No messages are assigned to this bus yet.</p><p>Whether its capacity is enough is not known until there are.</p></div>
        )}
      </Panel>

      <SharedAddresses key={bus.id} bus={bus} instances={instances} />

      <Panel
        title="Attached LRUs"
        actions={
          <Editing><button
            type="button" className="btn" style={{ minHeight: 32, padding: '6px 12px' }} aria-expanded={attaching}
            disabled={free.length === 0} title={project.devices.length === 0 ? 'There are no LRUs yet' : free.length === 0 ? 'Every LRU is already attached' : undefined}
            onClick={() => leaving(() => (attaching ? closeAttach() : setAttaching(true)), 'attach')}
          >
            Attach LRU
          </button></Editing>
        }
      >
        {attaching && (
          <form onSubmit={attach} noValidate style={{ marginBottom: 14, paddingBottom: 14, borderBottom: '1px solid var(--line)' }}>
            <div className="row" style={{ alignItems: 'flex-end', gap: '12px 16px' }}>
              <Editing><label className="field">
                <span>LRU</span>
                <select value={chosen} onChange={(e) => setDevice(e.target.value)}>
                  {free.map((d) => <option key={d.id} value={d.id}>{d.id}</option>)}
                </select>
              </label>
              <label className="field" style={{ flex: '0 1 180px' }}>
                <span>Port on the LRU</span>
                <input ref={attachTo} value={port} placeholder="e.g. CAN2" onChange={(e) => setPort(e.target.value)} aria-invalid={tried && !!agreement.reason} autoFocus />
              </label>
              {single && !fixed && (
                <label className="field">
                  <span>Role</span>
                  <select value={role} onChange={(e) => setRole(e.target.value as 'Transmitter' | 'Receiver')}>
                    <option>Receiver</option>
                    <option>Transmitter</option>
                  </select>
                </label>
              )}
              <button type="submit" className="btn primary">Attach</button></Editing>
              <button type="button" className="btn" onClick={closeAttach}>Cancel</button>
            </div>
            {port.trim() && <AgreeList agreement={agreement} />}
            {tried && agreement.reason && <p className="error" role="alert" style={{ marginTop: 8, fontSize: 13 }}>Not added. {agreement.reason}</p>}
          </form>
        )}
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
          {devices.map((d) => (
            <li key={d.id} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', alignItems: 'baseline' }}>
              <span style={{ flex: '0 0 90px', fontWeight: 500 }}>{d.id}</span>
              <span className="mono secondary" style={{ flex: '0 0 110px' }}>
                {d.ports.filter((x) => x.bus === bus.name).map((x) => x.name).join(', ')}
              </span>
              <span className="secondary" style={{ flex: '1 1 160px' }}>{deviceRoleText(project, d, bus)}</span>
              <Editing><button type="button" className="btn" style={{ minHeight: 28, padding: '2px 10px' }} aria-label={`Detach ${d.id} from ${bus.name}`} onClick={() => { watchNames(); update((p) => detachDevice(p, bus.name, d.id)); }}>
                Detach
              </button></Editing>
            </li>
          ))}
        </ul>
        {devices.length < 2 && (
          <p className="warn" style={{ marginTop: 12, fontSize: 13 }}>
            {devices.length === 0 ? 'No LRUs are attached. A link needs at least two.' : ONE_DEVICE}
          </p>
        )}
        <p style={{ marginTop: 14, fontSize: 13 }}>
          <Go to="topology" param={bus.name}>See on Topology</Go>
        </p>
        {names}
      </Panel>
    </>
  );
}
