import { useState } from 'react';
import type { ScreenProps } from '../App';
import { Columns, ChipGroup, Id, KeyValue, Page, PageHead, Panel } from '../components/ui';
import { errorCount, runChecks, warningCount } from '../lib/checks';
import { coverage, deviceMessages } from '../lib/coverage';
import { connectorFor } from '../lib/pins';
import { Go } from '../lib/router';
import { busByName, deviceById, plural, publishersOf, realizationsOf, receiversOn, trafficOn } from '../lib/routing';
import { DEFAULT_METHOD, methodChoice, samplingMethods, setDeviceSampling } from '../lib/sampling';
import { useProject } from '../model/store';
import type { Project } from '../model/types';

/** Rate of a message on one bus, from its realization frames. */
function rateOn(p: Project, messageId: string, bus: string): string {
  const rates = realizationsOf(p, messageId)
    .filter((r) => r.bus === bus)
    .flatMap((r) => r.frames.map((f) => f.rateHz));
  const unique = [...new Set(rates)];
  return unique.length ? unique.map((r) => `${r} Hz`).join(', ') : 'Not set';
}

export function Devices({ param }: ScreenProps) {
  const { project, update } = useProject();
  const [picked, setPicked] = useState<string | undefined>(param);
  const device = deviceById(project, picked ?? '') ?? deviceById(project, param ?? '') ?? deviceById(project, 'FCC-A') ?? project.devices[0];
  if (!device) {
    return (
      <Page>
        <PageHead title="Devices" />
        <p className="muted">No devices in this project.</p>
      </Page>
    );
  }
  const id = device.id;

  const cov = coverage(project, id);
  const findings = runChecks(project).findings.filter((f) => f.devices.includes(id));
  const errors = errorCount({ findings });
  const warnings = warningCount({ findings });
  const checkTone = errors > 0 ? 'var(--error)' : warnings > 0 ? 'var(--warn)' : undefined;

  const carries = (bus: string): string => {
    const link = project.discreteLinks.find((l) => l.bus === bus && (l.from === id || l.to === id));
    if (link) {
      const other = link.from === id ? link.to : link.from;
      return `${plural(link.discretes.length, 'discrete')} ${link.from === id ? 'to' : 'from'} ${other}`;
    }
    const t = trafficOn(project, id, bus);
    return plural(t.published.length + t.subscribed.length, 'message');
  };

  const rows = deviceMessages(project, id).flatMap((dm) => {
    const buses = dm.buses.length ? dm.buses : [''];
    return buses.map((bus) => ({ dm, bus }));
  });

  const choice = methodChoice(project, device);
  const standard = samplingMethods(project).find((m) => m.id === DEFAULT_METHOD)!;
  const placeholder = (v: string | undefined, text: string) => v ?? text;

  return (
    <Page>
      <PageHead title="Devices" lede="Everything one LRU exposes: its ports, what it sends and receives, its power, and the hardware and software it is defined against." />
      <ChipGroup label="Device" options={project.devices.map((d) => d.id)} value={id} onChange={setPicked} />
      <Columns
        main={
          <>
            <Panel title={`${id} · ports`}>
              <div style={{ overflowX: 'auto' }}>
                <table className="t" style={{ minWidth: 640 }}>
                  <thead>
                    <tr>
                      <th scope="col" style={{ width: '16%' }}>Port</th>
                      <th scope="col" style={{ width: '20%' }}>Attached to</th>
                      <th scope="col" style={{ width: '24%' }}>Type</th>
                      <th scope="col" style={{ width: '18%' }}>Connector</th>
                      <th scope="col" style={{ width: '22%' }}>Carries</th>
                    </tr>
                  </thead>
                  <tbody>
                    {device.ports.map((port) => {
                      const bus = busByName(project, port.bus);
                      const conn = connectorFor(project, id, port.bus);
                      return (
                        <tr key={port.name}>
                          <th scope="row">{port.name}</th>
                          <td><Go to="buses" param={port.bus}>{port.bus}</Go></td>
                          <td>{bus?.kind ?? 'Not set'}</td>
                          <td>{conn ? <Go to="connectors" param={id}>{conn}</Go> : <span className="unset" style={{ color: 'var(--warn)' }}>Not set</span>}</td>
                          <td>{carries(port.bus)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Panel>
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
                          <td>{bus ? <Go to="buses" param={bus}>{bus}</Go> : 'None'}</td>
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
            <Panel title="Identity">
              <KeyValue
                rows={[
                  ['Name', device.title],
                  ['Supplier', placeholder(device.supplier, '[SUPPLIER]')],
                  ['Hardware part', placeholder(device.hardwarePart, '[PART NUMBER]')],
                  ['Software part', placeholder(device.softwarePart, '[PART NUMBER]')],
                  ['Assurance level', placeholder(device.assuranceLevel, '[DAL]')],
                ]}
              />
            </Panel>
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
                    type="number" min="0" step="any" placeholder="Not set" value={device.sampling?.rateHz ?? ''}
                    onChange={(e) => update((p) => setDeviceSampling(p, id, { rateHz: Number(e.target.value) > 0 ? Number(e.target.value) : null }))}
                  />
                </label>
              </div>
              {choice.method
                ? <p className="secondary" style={{ marginTop: 10, fontSize: 13, lineHeight: 1.5 }}>{choice.source === 'default' ? 'No method is chosen, so the default is used. ' : ''}{choice.method.summary}</p>
                : <p className="error" style={{ marginTop: 10, fontSize: 13, lineHeight: 1.5 }}>The method "{choice.id}" no longer exists in this project. Choose another: until then, delay to this LRU is incomplete.</p>}
              <p className={device.sampling?.rateHz ? 'secondary' : 'warn'} style={{ marginTop: 6, fontSize: 13, lineHeight: 1.5 }}>
                {device.sampling?.rateHz
                  ? `Received data waits ${(500 / device.sampling.rateHz).toFixed(1)} ms nominally and ${(1000 / device.sampling.rateHz).toFixed(1)} ms at slowest for the next sample.`
                  : 'Sample rate not configured. Until it is set, delay to this LRU is incomplete and never counted as a pass.'}
              </p>
              <p className="muted" style={{ marginTop: 6, fontSize: 13, lineHeight: 1.5 }}>One setting covers the whole LRU. If several tasks read received data at different rates, enter the rate of the task that uses the signal of interest: the others are not modelled.</p>
              <div style={{ marginTop: 8, fontSize: 13 }}><Go to="timing">End-to-end delay</Go></div>
            </Panel>
            <Panel title="Power">
              <KeyValue
                rows={[
                  ['Supply', placeholder(device.power?.supply, '[VOLTAGE]')],
                  ['Power, typical', placeholder(device.power?.typical, '[WATTS]')],
                  ['Power, maximum', placeholder(device.power?.maximum, '[WATTS]')],
                  ['Hold-up time', placeholder(device.power?.holdUp, '[MS]')],
                  ['Power-up to first message', placeholder(device.power?.powerUp, '[MS]')],
                ]}
              />
            </Panel>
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
