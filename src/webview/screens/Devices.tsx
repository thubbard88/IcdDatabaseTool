import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AddButtons } from '../components/AddButtons';
import type { ScreenProps } from '../App';
import { AddLru } from '../components/addLru/AddLru';
import { Combine } from '../components/combine/Combine';
import { WayBack, type WayBackSaid } from '../components/combine/WayBack';
import { InstallLru } from '../components/installLru/InstallLru';
import { DeviceCatalogue } from '../components/devices/DeviceCatalogue';
import { Connections } from '../components/devices/Connections';
import { DeleteDevice, Lines } from '../components/devices/DeleteDevice';
import { IdentityPanel, PowerPanel } from '../components/devices/DeviceFields';
import { NewDevice } from '../components/devices/NewDevice';
import { Rename } from '../components/Rename';
import { useArrival } from '../components/useArrival';
import { Installation } from '../components/instances/Installation';
import { Receives } from '../components/installed/Receives';
import { Owner } from '../components/installed/Owner';
import { Pinned } from '../components/installed/Pinned';
import { StepOf } from '../components/workflow/StepOf';
import { Interfaces } from '../components/instances/Interfaces';
import { InterfacePanel } from '../components/interfaces/InterfacePanel';
import { OneTypePanel, type TypeDraft } from '../components/interfaces/TypePanel';
import { Columns, Id, KeyValue, Page, PageHead, Panel } from '../components/ui';
import { ReplaceLru } from '../components/replaceLru/ReplaceLru';
import { FILES } from '../lib/files';
import { ADD_LRU, beginLru } from '../lib/addLruSession';
import { beginCombine, COMBINE_LRUS } from '../lib/combineSession';
import { INSTALL_LRU } from '../lib/installLruSession';
import { beginReplace, REPLACE_LRU } from '../lib/replaceLruSession';
import { errorCount, warningCount } from '../lib/checks';
import { currentName } from '../lib/currentName';
import { coverage, deviceMessages } from '../lib/coverage';
import { DEFAULT_DEVICE_VIEW } from '../lib/deviceCatalogue';
import { typeFromDevice } from '../lib/interfaces';
import type { InstanceView } from '../lib/instances/view';
import { rateOn } from '../lib/rateOn';
import { rename } from '../lib/rename';
import { INTERFACE_EDIT, Go, navigate, select, type Target } from '../lib/router';
import { busScreen, deviceById, list, plural, publishersOf, receiversOn } from '../lib/routing';
import { delayFaults, faultSentence, samplingFaults } from '../lib/inputFaults';
import { DEFAULT_METHOD, methodChoice, samplingMethods, setDeviceSampling } from '../lib/sampling';
import { calledWithSource } from '../lib/sources';
import { useView } from '../lib/useView';
import { AnalysisNote, useAnalysis } from '../model/analysis';
import { useInstances } from '../model/instances';
import { useProject } from '../model/store';
import type { Device } from '../model/types';
import { leaving } from '../lib/openEdits';
import { NEW_INTERFACE } from '../components/instances/InterfaceEditor';
import type { Line } from '../lib/deleteLru';

/** What was just done to a device, said until it is undone or another page is opened. */
interface Done { id: string; made: boolean; was?: string; /** What a deletion leaves to be done, with the way there. */ left?: Line[] }

/** The catalogue, or one device in detail when the address names it. */
export function Devices({ param, target }: ScreenProps) {
  const { project, opening, source } = useProject();
  const instances = useInstances();
  const [view, setView] = useView('devices', DEFAULT_DEVICE_VIEW);
  const [adding, setAdding] = useState(false);
  const [showTypes, setShowTypes] = useState(false);
  const typesOpen = showTypes || !!target?.type || target?.show === 'types';
  // Open from the start where there are any, as they are half of the page then.
  const [showInterfaces, setShowInterfaces] = useState<boolean>();
  const interfacesOpen = !!target?.interface || target?.show === 'interfaces' || (showInterfaces ?? instances.design.interfaces.length > 0);
  const interfaces = useArrival<HTMLDivElement>(target, target?.show === 'interfaces');
  const [last, setLast] = useState<Done>();
  const [lastParam, setLastParam] = useState(param);
  // A finding about one port names it as "FCC-A CAN-1".
  const device = param === undefined ? undefined
    : deviceById(project, currentName(project, 'devices', param)) ?? project.devices.find((d) => d.ports.some((port) => `${d.id} ${port.name}` === param));
  if (param !== lastParam) {
    setLastParam(param);
    setAdding(false);
    if (last && (last.made ? last.id !== device?.id : param !== undefined)) setLast(undefined);
  }
  // Undo can take back what was just said.
  const holds = last && !!deviceById(project, last.id) === last.made;
  const notice = !holds ? '' : last.was ? `Renamed ${last.was} to ${last.id}.` : last.made ? `Created ${last.id}.` : `Deleted ${last.id}. Undo brings it back until you save.`;
  const said = <><p role="status" className={notice ? 'ok' : 'sr-only'}>{notice}</p>{notice && last!.left && <Lines title="Left to do" lines={last!.left} />}</>;

  if (param === ADD_LRU) return <AddLru target={target} />;
  if (param === INSTALL_LRU) return <InstallLru target={target} />;
  if (param === REPLACE_LRU) return <ReplaceLru target={target} />;
  if (param === COMBINE_LRUS) return <Combine target={target} />;
  if (device) return <DeviceDetail key={device.uid ?? device.id} device={device} instances={instances} port={device.ports.find((x) => `${device.id} ${x.name}` === param)?.name} target={target} said={said} onDone={setLast} />;
  if (param !== undefined) {
    return (
      <Page>
        <Panel title="No such LRU"><p className="muted" role="status">{param} is not an LRU in this project. Find it in the catalogue by its name, title or ID.</p></Panel>
      </Page>
    );
  }
  return (
    <Page>
      <PageHead title="LRU catalogue" lede="Every LRU, with the buses it is on, what it sends and receives, and what is still open. Select a row to see its properties beside the list, or open an LRU by its name to edit its ports, identity, sampling and power.">
        <Go to="baselines" param={FILES} className="btn">Import and export</Go>
        <AddButtons
          what="LRU" full="Its hardware, ports, wiring and sampling, step by step" quick="Only its name, title and LRU type, without wiring"
          open={adding} onQuick={() => leaving(() => { setLast(undefined); setAdding(!adding); }, 'device')}
          onFull={() => leaving(() => { setAdding(false); beginLru(project, { opening, folder: source.folder }, { screen: 'devices' }); })}
        />
      </PageHead>
      <div className="row" role="group" aria-labelledby="one-kind">
        <span id="one-kind" className="secondary">LRUs of one kind</span>
        <button type="button" className="btn fold" aria-expanded={interfacesOpen} title="What LRUs of one kind send and need, defined once" onClick={() => leaving(() => { setShowInterfaces(!interfacesOpen); if (target?.interface || target?.show === 'interfaces') select(undefined); }, NEW_INTERFACE, INTERFACE_EDIT)}>Interfaces</button>
        <button type="button" className="btn fold" aria-expanded={typesOpen} title="Hardware, defined once and installed as often as needed" onClick={() => leaving(() => { setShowTypes(!typesOpen); if (target?.type || target?.show === 'types') navigate('devices'); }, 'type')}>LRU types</button>
        <button type="button" className="btn" title="Make LRUs that were entered one by one installations of one interface" onClick={() => beginCombine(project, { opening, folder: source.folder }, { screen: 'devices' })}>Combine LRUs</button>
      </div>
      {said}
      {adding && <NewDevice onCancel={() => setAdding(false)} onCreated={(id) => { setAdding(false); setLast({ id, made: true }); navigate('devices', id); }} />}
      {interfacesOpen && <div ref={interfaces} tabIndex={-1}><Interfaces view={instances} selected={target?.interface} revision={target?.revision} onSelect={(id, revision) => { setShowInterfaces(true); select(id === undefined ? undefined : { interface: id, revision }); }} /></div>}
      <DeviceCatalogue key={target?.type} view={view} onView={setView} showTypes={typesOpen} typeId={target?.type} arrived={target?.show === 'types' ? target : undefined} selected={target?.device} />
    </Page>
  );
}

function DeviceDetail({ device, instances, port, target, said, onDone }: { device: Device; instances: InstanceView; port?: string; target?: Target; said: ReactNode; onDone: (d: Done | undefined) => void }) {
  const { project, update, opening, source } = useProject();
  const id = device.id;
  const pinned = instances.design.devices.find((x) => x.id === device.uid)?.interfaceRevision !== undefined;
  const messages = useArrival<HTMLDivElement>(target, target?.show === 'published');
  const rate = useRef<HTMLInputElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<TypeDraft>();
  /** What taking it apart from others did. Kept here, as the panel that offers it changes with it. */
  const [apart, setApart] = useState<WayBackSaid>();
  const [asking, setAsking] = useState<'delete' | 'rename'>();
  const ask = (what: 'delete' | 'rename') => leaving(() => { onDone(undefined); setAsking(asking === what ? undefined : what); }, 'rename');
  useEffect(() => { if (target?.show === 'delete') setAsking('delete'); }, [target]);
  // A link that names this LRU as a receiver is about how it samples what it receives.
  useEffect(() => {
    if (!target?.receiver || target.receiver !== id) return;
    rate.current?.focus();
    rate.current?.scrollIntoView?.({ block: 'center' });
  }, [id, target]);
  const renamed = (name: string) => {
    update((p) => rename(p, 'devices', id, name));
    onDone({ id: name, made: true, was: id });
    // The permanent ID stays right when the rename is undone. The way back to a review is kept.
    navigate('devices', device.uid ?? name, target?.finding ? { finding: target.finding } : undefined);
    setAsking(undefined);
    renameButton.current?.focus();
  };

  const cov = coverage(project, id);
  const { results } = useAnalysis();
  // By its permanent ID, as it may have had another name when the checks were run.
  const was = results?.project.devices.find((d) => d.uid === device.uid)?.id ?? id;
  const findings = results?.report.findings.filter((f) => f.devices.includes(was)) ?? [];
  const errors = errorCount({ findings });
  const warnings = warningCount({ findings });
  const checkTone = errors > 0 ? 'var(--error)' : warnings > 0 ? 'var(--warn)' : undefined;

  const define = () => {
    const { type: found, unread } = typeFromDevice(project, device);
    setDraft({
      type: found, device: id,
      note: `Defined from the ports of ${id}. What the wiring does not say is left blank for you to confirm.${unread.length ? ` ${list(unread)} ${unread.length === 1 ? 'is' : 'are'} left out, because ${unread.length === 1 ? 'its protocol is not known or its name is used twice' : 'their protocol is not known or their name is used twice'}.` : ''}`,
    });
  };

  // Only what it sends, when a link asked for that.
  const sent = target?.show === 'published';
  const rows = deviceMessages(project, id).filter((dm) => !sent || dm.role === 'P').flatMap((dm) => {
    const buses = dm.buses.length ? dm.buses : [''];
    return buses.map((bus) => ({ dm, bus }));
  });

  const choice = methodChoice(project, device);
  const [badDelay] = choice.method ? delayFaults(choice.method) : [];
  const [badRate] = samplingFaults(device);
  const standard = samplingMethods(project).find((m) => m.id === DEFAULT_METHOD)!;

  return (
    <Page>
      <div>
        <StepOf step={2} />
        <p className="mono muted" style={{ marginBottom: 6 }}>{device.uid ?? id}</p>
        <PageHead title={id} whole lede={`${device.title ? `${device.title}. ` : ''}${pinned
          ? 'One unit in this aircraft. Each part says what it inherits from the description, what may be set here and what exists only here.'
          : 'What it is connected to, its ports, what it sends and receives, its power, and the hardware and software it is defined against.'}`}>
          <button ref={renameButton} type="button" className="btn" aria-expanded={asking === 'rename'} onClick={() => ask('rename')}>Rename {id}</button>
          <button type="button" className="btn" title="Give it other hardware, and see what that does to every connection first" onClick={() => beginReplace(project, { opening, folder: source.folder }, device)}>Replace {id}</button>
          <button type="button" className="btn" title="Make other LRUs of this kind installations of one interface with it" onClick={() => beginCombine(project, { opening, folder: source.folder }, { screen: 'devices', param: device.uid ?? id }, device.uid)}>Combine {id} with others</button>
          <button type="button" className="btn danger" aria-expanded={asking === 'delete'} onClick={() => ask('delete')}>Delete {id}</button>
        </PageHead>
      </div>
      {pinned && <Pinned design={instances.design} device={device.uid!} />}
      {said}
      {asking === 'rename' && <Rename kind="devices" name={id} onCancel={() => { setAsking(undefined); renameButton.current?.focus(); }} onRename={renamed} />}
      {asking === 'delete' && <DeleteDevice view={instances} device={device} onCancel={() => setAsking(undefined)} onDeleted={(left) => { onDone({ id, made: false, left }); navigate('devices'); }} />}
      <Columns
        main={
          <>
            <Connections device={device} />
            <InterfacePanel
              key={id} device={device} port={port} target={target} owned={pinned} onDefine={define}
              onEdit={(typeId) => { const t = project.deviceTypes?.find((x) => x.id === typeId); if (t) setDraft({ type: t }); }}
            />
            {draft && <OneTypePanel draft={draft} onClose={() => setDraft(undefined)} />}
            {!pinned && device.uid && <WayBack view={instances} device={device.uid} said={apart} onSaid={setApart} />}
            {pinned ? <Installation view={instances} project={project} device={device.uid!} target={target} apart={<WayBack bare view={instances} device={device.uid!} said={apart} onSaid={setApart} />} /> : <Panel title={sent ? 'Messages it publishes' : 'Messages'} actions={<Go to="routing" style={{ fontSize: 13 }}>Edit in routing matrix</Go>}>
              {sent && <p style={{ marginBottom: 10, fontSize: 13 }}><Go to="devices" param={id}>Show those it receives too</Go></p>}
              <div ref={messages} tabIndex={-1} style={{ overflowX: 'auto' }}>
                <table className="t" style={{ minWidth: 640 }}>
                  <thead>
                    <tr>
                      <th scope="col" style={{ width: '32%' }}>Message</th>
                      <th scope="col" style={{ width: '14%' }}>Role</th>
                      <th scope="col" style={{ width: '16%' }}>Bus</th>
                      <th scope="col" style={{ width: '14%' }}>Rate</th>
                      <th scope="col" style={{ width: '24%' }}>Other LRUs</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ dm, bus }) => {
                      const m = dm.message;
                      const pub = dm.role === 'P';
                      const others = pub ? (bus ? receiversOn(project, m, bus) : []) : publishersOf(project, m);
                      return (
                        <tr key={m.id + bus}>
                          <th scope="row">
                            <div><Go to="messages" param={m.id}>{calledWithSource(project, m)}</Go></div>
                            <div><Id>{m.id}</Id></div>
                          </th>
                          <td><span className="mono" style={{ color: pub ? 'var(--accent)' : 'var(--warn)' }} title={pub ? undefined : 'receives'}>{pub ? 'PUB' : <><span aria-hidden="true">R</span><span className="sr-only">receives</span></>}</span></td>
                          <td>{bus ? <Go to={busScreen(project, bus)} param={bus}>{bus}</Go> : <Go to="topology" param={m.id} target={pub ? { publisher: id } : { receiver: id }} aria-label={`${calledWithSource(project, m)} on no bus: show on Topology`}>No bus</Go>}</td>
                          <td>{bus ? rateOn(project, m.id, bus) : 'None'}</td>
                          <td>{others.length ? others.join(', ') : 'None'}</td>
                        </tr>
                      );
                    })}
                    {rows.length === 0 && (
                      <tr><td colSpan={5} className="muted">This LRU publishes no message and is a receiver of none.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>}
            {!pinned && device.uid && instances.design.devices.some((x) => x.id === device.uid) && <Receives view={instances} project={project} device={device.uid} />}
          </>
        }
        aside={
          <>
            <IdentityPanel key={`identity-${id}`} device={device} owned={pinned} />
            <Panel title="Sampling" note={pinned && <Owner by="installation" />}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <label className="field">
                  <span>Sampling method</span>
                  <select value={choice.id} aria-invalid={choice.source === 'missing'} onChange={(e) => update((p) => setDeviceSampling(p, id, { method: e.target.value }))}>
                    <option value="">{`Default: ${standard.label}`}</option>
                    {choice.source === 'missing' && <option value={choice.id}>{`${choice.id} (no longer exists)`}</option>}
                    {samplingMethods(project).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span>Sample rate, Hz</span>
                  <input
                    ref={rate} type="number" min="0" step="any" placeholder="Not set" value={device.sampling?.rateHz ?? ''}
                    onChange={(e) => update((p) => setDeviceSampling(p, id, { rateHz: Number(e.target.value) > 0 ? Number(e.target.value) : null }))}
                  />
                </label>
              </div>
              {badDelay && <p className="error" style={{ marginTop: 10, fontSize: 13, lineHeight: 1.5 }}>{faultSentence(badDelay)} Until it is corrected on <Go to="timing" target={{ tab: 'sampling' }}>Timing</Go>, delay to this LRU is incomplete.</p>}
              {choice.method
                ? <p className="secondary" style={{ marginTop: 10, fontSize: 13, lineHeight: 1.5 }}>{choice.source === 'default' ? 'No method is chosen, so the default is used. ' : ''}{choice.method.summary}</p>
                : <p className="error" style={{ marginTop: 10, fontSize: 13, lineHeight: 1.5 }}>The method "{choice.id}" no longer exists in this project. Choose another: until then, delay to this LRU is incomplete.</p>}
              <p className={badRate ? 'error' : device.sampling?.rateHz ? 'secondary' : 'warn'} style={{ marginTop: 6, fontSize: 13, lineHeight: 1.5 }}>
                {badRate ? `${faultSentence(badRate)} Until it is, delay to this LRU is incomplete and never counted as a pass.` : device.sampling?.rateHz
                  ? `Received data waits ${(500 / device.sampling.rateHz).toFixed(1)} ms nominally and ${(1000 / device.sampling.rateHz).toFixed(1)} ms at slowest for the next sample.`
                  : 'Sample rate not configured. Until it is set, delay to this LRU is incomplete and never counted as a pass.'}
              </p>
              <p className="muted" style={{ marginTop: 6, fontSize: 13, lineHeight: 1.5 }}>One setting covers the whole LRU. If several tasks read received data at different rates, enter the rate of the task that uses the signal of interest: the others are not modelled.</p>
              <div style={{ marginTop: 8, fontSize: 13 }}><Go to="timing">End-to-end delay</Go></div>
            </Panel>
            <PowerPanel key={`power-${id}`} device={device} note={pinned && <Owner by="installation" />} />
            <Panel title="Status">
              <KeyValue
                rows={[
                  ['Paths with a variable', <span style={cov.mapped < cov.total ? { color: 'var(--warn)' } : undefined}>{cov.mapped} of {cov.total}</span>],
                  [
                    'Open checks',
                    <span style={checkTone ? { color: checkTone } : undefined}>
                      {!results ? 'Not known' : errors + warnings === 0 ? 'None' : `${plural(errors, 'error')}, ${plural(warnings, 'warning')}`}
                    </span>,
                  ],
                ]}
              />
              <AnalysisNote />
              <div style={{ marginTop: 12, fontSize: 13, lineHeight: 1.5 }}>
                <Go to="software" param={id}>Signal bindings</Go> · <Go to="checks">Checks</Go>
              </div>
            </Panel>
          </>
        }
      />
    </Page>
  );
}
