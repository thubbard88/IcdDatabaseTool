import { useEffect, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { DeleteDevice } from '../components/devices/DeleteDevice';
import { IdentityPanel, PowerPanel } from '../components/devices/DeviceFields';
import { NewDevice } from '../components/devices/NewDevice';
import { Rename } from '../components/Rename';
import { InterfacePanel } from '../components/interfaces/InterfacePanel';
import { TypePanel, type TypeDraft } from '../components/interfaces/TypePanel';
import { Columns, ChipGroup, Id, KeyValue, Page, PageHead, Panel } from '../components/ui';
import { channelsOf } from '../lib/analogPolicy';
import { errorCount, warningCount } from '../lib/checks';
import { checksOf } from '../lib/shared';
import { currentName } from '../lib/currentName';
import { coverage, deviceMessages } from '../lib/coverage';
import { typeFromDevice } from '../lib/interfaces';
import { rename } from '../lib/rename';
import { Go } from '../lib/router';
import { busScreen, deviceById, list, plural, publishersOf, realizationsOf, receiversOn } from '../lib/routing';
import { delayFaults, faultSentence, samplingFaults } from '../lib/inputFaults';
import { DEFAULT_METHOD, methodChoice, samplingMethods, setDeviceSampling } from '../lib/sampling';
import { useProject } from '../model/store';
import type { Project } from '../model/types';

/** Rate of a message on one bus, from its realization frames, or from how often an analog output is updated. */
function rateOn(p: Project, messageId: string, bus: string): string {
  const rates = realizationsOf(p, messageId)
    .filter((r) => r.bus === bus)
    .flatMap((r) => [
      ...r.frames.map((f) => `${f.rateHz} Hz`),
      ...channelsOf(p, r).map(({ source }) => (source.kind === 'direct' ? 'Continuous' : source.updateRateHz === undefined ? 'Not set' : `${source.updateRateHz} Hz`)),
    ]);
  return [...new Set(rates)].join(', ') || 'Not set';
}

export function Devices({ param, target }: ScreenProps) {
  // A link that names this LRU as a receiver is about how it samples what it receives.
  const rate = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!target?.receiver || target.receiver !== param) return;
    rate.current?.focus();
    rate.current?.scrollIntoView?.({ block: 'center' });
  }, [param, target]);
  const { project, update } = useProject();
  const renameButton = useRef<HTMLButtonElement>(null);
  const [picked, setPicked] = useState<string | undefined>(param);
  const [lastParam, setLastParam] = useState(param);
  const [draft, setDraft] = useState<TypeDraft>();
  const [asking, setAsking] = useState<'new' | 'delete' | 'rename'>();
  const [last, setLast] = useState<{ id: string; made: boolean; was?: string }>();
  if (param !== lastParam) {
    setLastParam(param);
    if (param) setPicked(param);
  }
  // A finding about one port names it as "FCC-A CAN-1".
  const device = picked === undefined
    ? project.devices[0]
    : deviceById(project, currentName(project, 'devices', picked)) ?? project.devices.find((d) => d.ports.some((port) => `${d.id} ${port.name}` === picked));
  const lede = 'Everything one LRU exposes: its ports, what it sends and receives, its power, and the hardware and software it is defined against.';
  const chips = <ChipGroup label="Device" options={project.devices.map((d) => d.id)} value={device?.id ?? ''} onChange={(id) => { setPicked(id); setLast(undefined); if (asking !== 'new') setAsking(undefined); }} />;
  const ask = (what: 'new' | 'delete' | 'rename') => { setLast(undefined); setAsking(asking === what ? undefined : what); };
  const newButton = <button type="button" className="btn primary" aria-expanded={asking === 'new'} onClick={() => ask('new')}>New device</button>;
  // Undo can take back what was just said.
  const holds = last && !!deviceById(project, last.id) === last.made;
  const notice = !holds ? '' : last.was ? `Renamed ${last.was} to ${last.id}.` : last.made ? `Created ${last.id}.` : `Deleted ${last.id}. Undo brings it back until you save.`;
  const said = (
    <>
      <p role="status" className={notice ? 'ok' : 'sr-only'}>{notice}</p>
      {asking === 'new' && <NewDevice onCancel={() => setAsking(undefined)} onCreated={(id) => { setAsking(undefined); setPicked(id); setLast({ id, made: true }); }} />}
    </>
  );
  if (!device) {
    return (
      <Page>
        <PageHead title="Devices" lede={project.devices.length ? lede : undefined}>{newButton}</PageHead>
        {said}
        {project.devices.length ? <p className="callout warn" role="status">{picked} is not a device in this project. Choose one below.</p> : <p className="muted">No devices in this project.</p>}
        {project.devices.length > 0 && chips}
        <TypePanel draft={draft} onDraft={setDraft} />
      </Page>
    );
  }
  const id = device.id;

  const cov = coverage(project, id);
  const findings = checksOf(project).findings.filter((f) => f.devices.includes(id));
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

  const rows = deviceMessages(project, id).flatMap((dm) => {
    const buses = dm.buses.length ? dm.buses : [''];
    return buses.map((bus) => ({ dm, bus }));
  });

  const choice = methodChoice(project, device);
  const [badDelay] = choice.method ? delayFaults(choice.method) : [];
  const [badRate] = samplingFaults(device);
  const standard = samplingMethods(project).find((m) => m.id === DEFAULT_METHOD)!;

  return (
    <Page>
      <PageHead title="Devices" lede={lede}>
        <button ref={renameButton} type="button" className="btn" aria-expanded={asking === 'rename'} onClick={() => ask('rename')}>Rename {id}</button>
        <button type="button" className="btn danger" aria-expanded={asking === 'delete'} onClick={() => ask('delete')}>Delete {id}</button>
        {newButton}
      </PageHead>
      {said}
      {asking === 'rename' && <Rename key={id} kind="devices" name={id} onCancel={() => { setAsking(undefined); renameButton.current?.focus(); }} onRename={(name) => { update((p) => rename(p, 'devices', id, name)); setAsking(undefined); renameButton.current?.focus(); setPicked(device.uid ?? name); setLast({ id: name, made: true, was: id }); }} />}
      {asking === 'delete' && <DeleteDevice key={id} id={id} onCancel={() => setAsking(undefined)} onDeleted={() => { setAsking(undefined); setPicked(undefined); setLast({ id, made: false }); }} />}
      {chips}
      <Columns
        main={
          <>
            <InterfacePanel
              key={id} device={device} onDefine={define}
              onEdit={(typeId) => { const t = project.deviceTypes?.find((x) => x.id === typeId); if (t) setDraft({ type: t }); }}
            />
            <TypePanel draft={draft} onDraft={setDraft} />
            <Panel title="Messages" actions={<Go to="routing" style={{ fontSize: 13 }}>Edit in routing matrix</Go>}>
              <div style={{ overflowX: 'auto' }}>
                <table className="t" style={{ minWidth: 640 }}>
                  <thead>
                    <tr>
                      <th scope="col" style={{ width: '32%' }}>Message</th>
                      <th scope="col" style={{ width: '14%' }}>Role</th>
                      <th scope="col" style={{ width: '16%' }}>Bus</th>
                      <th scope="col" style={{ width: '14%' }}>Rate</th>
                      <th scope="col" style={{ width: '24%' }}>Other devices</th>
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
                            <div><Go to="messages" param={m.id}>{m.name}</Go></div>
                            <div><Id>{m.id}</Id></div>
                          </th>
                          <td><span className="mono" style={{ color: pub ? 'var(--accent)' : 'var(--warn)' }}>{pub ? 'PUB' : 'SUB'}</span></td>
                          <td>{bus ? <Go to={busScreen(project, bus)} param={bus}>{bus}</Go> : <Go to="topology" param={m.id} target={pub ? { publisher: id } : { receiver: id }} aria-label={`${m.name} on no bus: show on Topology`}>No bus</Go>}</td>
                          <td>{bus ? rateOn(project, m.id, bus) : 'None'}</td>
                          <td>{others.length ? others.join(', ') : 'None'}</td>
                        </tr>
                      );
                    })}
                    {rows.length === 0 && (
                      <tr><td colSpan={5} className="muted">This device neither publishes nor subscribes to any message.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>
          </>
        }
        aside={
          <>
            <IdentityPanel key={`identity-${id}`} device={device} />
            <Panel title="Sampling">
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
            <PowerPanel key={`power-${id}`} device={device} />
            <Panel title="Status">
              <KeyValue
                rows={[
                  ['Signals mapped to software', <span style={cov.mapped < cov.total ? { color: 'var(--warn)' } : undefined}>{cov.mapped} of {cov.total}</span>],
                  [
                    'Open checks',
                    <span style={checkTone ? { color: checkTone } : undefined}>
                      {errors + warnings === 0 ? 'None' : `${plural(errors, 'error')}, ${plural(warnings, 'warning')}`}
                    </span>,
                  ],
                ]}
              />
              <div style={{ marginTop: 12, fontSize: 13, lineHeight: 1.5 }}>
                <Go to="software" param={id}>Software mapping</Go> · <Go to="checks">Checks</Go>
              </div>
            </Panel>
          </>
        }
      />
    </Page>
  );
}
