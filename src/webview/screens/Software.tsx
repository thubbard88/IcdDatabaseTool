import { saveFile } from '../lib/saveFile';
import { useEffect, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { Columns, Id, Page, PageHead, Panel, ChipGroup } from '../components/ui';
import { coverage, deviceMessages } from '../lib/coverage';
import { applyCsv, mappingsToCsv } from '../lib/softwareCsv';
import { Go } from '../lib/router';
import { useProject } from '../model/store';
import type { SoftwareMapping } from '../model/types';

type Field = 'variable' | 'type' | 'requirement' | 'simulation';
const FIELDS: Field[] = ['variable', 'type', 'requirement', 'simulation'];

const css = `
.sw-in{width:100%;box-sizing:border-box;font-family:var(--mono, 'JetBrains Mono', monospace);font-size:12px;padding:4px 6px}
.sw-in.unmapped::placeholder{color:var(--warn);opacity:1;font-family:inherit;font-size:13px}
.sw-in.req{color:var(--accent)}
.sw-bar{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;}
`;

export function Software({ param }: ScreenProps) {
  const { project, update } = useProject();
  // The address is a device, or "device~signal" to arrive at one signal's row.
  const [paramDevice, focusSignal] = (param ?? '').split('~');
  const [device, setDevice] = useState(project.devices.some((d) => d.id === paramDevice) ? paramDevice : 'FCC-A');
  useEffect(() => {
    if (project.devices.some((d) => d.id === paramDevice)) setDevice(paramDevice);
    if (focusSignal) document.querySelector(`[data-signal="${focusSignal}"]`)?.scrollIntoView?.({ block: 'center' });
  }, [paramDevice, focusSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  const [status, setStatus] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const working = project.mappings;
  const view = project;
  const change = (next: SoftwareMapping[]) => {
    update((p) => ({ ...p, mappings: next }));
    setStatus('');
  };

  const messages = deviceMessages(view, device);
  const total = coverage(view, device);
  const tone = (m: number, t: number) => (m === t ? 'var(--ok)' : 'var(--warn)');

  const edit = (signalId: string, field: Field, value: string) => {
    const cur = working.find((m) => m.device === device && m.signalId === signalId);
    const next: SoftwareMapping = { device, signalId, variable: '', type: '', requirement: '', ...cur, [field]: value };
    if (!next.simulation) delete next.simulation;
    const rest = working.filter((m) => m !== cur);
    const empty = FIELDS.every((f) => !next[f]);
    change(empty ? rest : cur ? working.map((m) => (m === cur ? next : m)) : [...rest, next]);
  };

  const exportCsv = () => saveFile(`software-mapping-${device}.csv`, mappingsToCsv(view, device));

  const importCsv = async (file: File) => {
    const r = applyCsv(view, device, await file.text());
    change(r.mappings);
    setStatus(`Imported ${r.applied} rows for ${device}${r.skipped ? `, skipped ${r.skipped}` : ''}. Save to keep them.`);
  };

  return (
    <Page>
      <style>{css}</style>
      <PageHead
        title="Software mapping"
        lede="For one LRU, every signal it publishes or subscribes to, and the software variable and requirement that handle it. The signal list comes from Routing; the mapping belongs to this LRU alone."
      />
      <div className="sw-bar">
        <ChipGroup label="Device" options={project.devices.map((d) => d.id)} value={device} onChange={setDevice} />
        {status && <span role="status" className="muted" style={{ marginLeft: 'auto', fontSize: 13 }}>{status}</span>}
      </div>
      <Columns
        main={
          <>
            {messages.length === 0 && <Panel>No messages are routed to {device}.</Panel>}
            {messages.map(({ message, role, buses, signals, mapped }) => (
              <Panel
                key={message.id}
                title={
                  <>
                    <span className="mono" style={role === 'S' ? { padding: '1px 8px', borderRadius: 3, border: '1px solid var(--warn)', color: 'var(--warn)', marginRight: 8 } : { padding: '2px 8px', borderRadius: 3, background: 'var(--accent)', color: 'var(--on-accent)', marginRight: 8 }}>
                      {role === 'P' ? 'PUB' : 'SUB'}
                    </span>
                    {message.name}
                  </>
                }
                note={
                  <span className="mono">
                    {message.id} · {role === 'P' ? 'sent' : 'received'}
                    {buses.length > 0 && ` on ${buses.join(', ')}`} · {mapped} of {signals.length} mapped
                  </span>
                }
              >
                <div style={{ overflowX: 'auto' }}>
                  <table className="t" style={{ minWidth: 880 }}>
                    <thead>
                      <tr>
                        <th scope="col" style={{ width: '21%' }}>Signal</th>
                        <th scope="col" style={{ width: '11%' }}>Logical</th>
                        <th scope="col" style={{ width: '20%' }}>Software variable</th>
                        <th scope="col" style={{ width: '12%' }}>Software type</th>
                        <th scope="col" style={{ width: '17%' }}>Software requirement</th>
                        <th scope="col" style={{ width: '19%' }}>Simulation signal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {signals.map(({ signal, mapping }) => (
                        <tr key={signal.id} data-signal={signal.id} className={signal.id === focusSignal && device === paramDevice ? 'selected' : undefined}>
                          <th scope="row">
                            <div><Go to="signals" param={signal.id}>{signal.name}</Go></div>
                            <Id>{signal.id}</Id>
                          </th>
                          <td>{signal.unit ? `${signal.type}, ${signal.unit}` : signal.type}</td>
                          {FIELDS.map((f) => (
                            <td key={f}>
                              <input
                                className={'sw-in' + (f === 'requirement' ? ' req' : '') + (!mapping && f === 'variable' ? ' unmapped' : '')}
                                aria-label={`${f === 'simulation' ? 'Simulation signal' : 'Software ' + f} for ${signal.name} in ${message.name}`}
                                placeholder={!mapping && f === 'variable' ? 'Not mapped' : ''}
                                value={mapping?.[f] ?? ''}
                                onChange={(e) => edit(signal.id, f, e.target.value)}
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            ))}
          </>
        }
        aside={
          <>
            <Panel title={`${device} coverage`}>
              <div data-testid="coverage-total" style={{ fontSize: 30, fontWeight: 600, color: tone(total.mapped, total.total) }}>
                {total.mapped} of {total.total}
              </div>
              <div style={{ fontSize: 13, marginBottom: 14 }}>signals mapped to software</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
                {messages.map((m) => (
                  <div key={m.message.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span>{m.message.name}</span>
                    <span className="mono" data-testid={`cov-${m.message.name}`} style={{ color: tone(m.mapped, m.signals.length) }}>
                      {m.mapped} / {m.signals.length}
                    </span>
                  </div>
                ))}
              </div>
            </Panel>
            <Panel title="Bulk edit">
              <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 12 }}>
                Mappings can be filled in from a spreadsheet or a script through the API, keyed by signal ID.
              </div>
              <div className="row">
                <button type="button" className="btn" onClick={() => fileRef.current?.click()}>Import CSV</button>
                <button type="button" className="btn" onClick={exportCsv}>Export CSV</button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,text/csv"
                  hidden
                  aria-label="CSV file to import"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void importCsv(f);
                    e.target.value = '';
                  }}
                />
              </div>
            </Panel>
          </>
        }
      />
    </Page>
  );
}
