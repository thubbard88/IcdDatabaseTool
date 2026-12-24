import { useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { Columns, Id, Page, PageHead, Panel, ChipGroup } from '../components/ui';
import { coverage, deviceMessages } from '../lib/coverage';
import { applyCsv, mappingsToCsv } from '../lib/softwareCsv';
import { useProject } from '../model/store';
import type { SoftwareMapping } from '../model/types';

type Field = 'variable' | 'type' | 'requirement';

const css = `
.sw-in{width:100%;box-sizing:border-box;font-family:var(--mono, 'JetBrains Mono', monospace);font-size:12px;padding:4px 6px}
.sw-in.unmapped::placeholder{color:var(--warn);opacity:1;font-family:inherit;font-size:13px}
.sw-in.req{color:var(--accent)}
`;

export function Software({ param }: ScreenProps) {
  const { project, update } = useProject();
  const [device, setDevice] = useState(project.devices.some((d) => d.id === param) ? param! : 'FCC-A');
  const [status, setStatus] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const messages = deviceMessages(project, device);
  const total = coverage(project, device);
  const tone = (m: number, t: number) => (m === t ? 'var(--ok)' : 'var(--warn)');

  const edit = (signalId: string, field: Field, value: string) =>
    update((p) => {
      const cur = p.mappings.find((m) => m.device === device && m.signalId === signalId);
      const next: SoftwareMapping = { device, signalId, variable: '', type: '', requirement: '', ...cur, [field]: value };
      const rest = p.mappings.filter((m) => m !== cur);
      const empty = !next.variable && !next.type && !next.requirement;
      return { ...p, mappings: empty ? rest : cur ? p.mappings.map((m) => (m === cur ? next : m)) : [...rest, next] };
    });

  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob([mappingsToCsv(project, device)], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `software-mapping-${device}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importCsv = async (file: File) => {
    const text = await file.text();
    let result = { applied: 0, skipped: 0 };
    update((p) => {
      const r = applyCsv(p, device, text);
      result = r;
      return { ...p, mappings: r.mappings };
    });
    setStatus(`Imported ${result.applied} rows for ${device}${result.skipped ? `, skipped ${result.skipped}` : ''}.`);
  };

  return (
    <Page>
      <style>{css}</style>
      <PageHead
        title="Software mapping"
        lede="For one LRU, every signal it publishes or subscribes to, and the software variable and requirement that handle it. The signal list comes from Routing; the mapping belongs to this LRU alone."
      />
      <ChipGroup label="Device" options={project.devices.map((d) => d.id)} value={device} onChange={setDevice} />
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
                  <table className="t" style={{ minWidth: 720 }}>
                    <thead>
                      <tr>
                        <th scope="col" style={{ width: '26%' }}>Signal</th>
                        <th scope="col" style={{ width: '14%' }}>Logical</th>
                        <th scope="col" style={{ width: '24%' }}>Software variable</th>
                        <th scope="col" style={{ width: '14%' }}>Software type</th>
                        <th scope="col" style={{ width: '22%' }}>Software requirement</th>
                      </tr>
                    </thead>
                    <tbody>
                      {signals.map(({ signal, mapping }) => (
                        <tr key={signal.id}>
                          <th scope="row">
                            <div>{signal.name}</div>
                            <Id>{signal.id}</Id>
                          </th>
                          <td>{signal.unit ? `${signal.type}, ${signal.unit}` : signal.type}</td>
                          {(['variable', 'type', 'requirement'] as Field[]).map((f) => (
                            <td key={f}>
                              <input
                                className={'sw-in' + (f === 'requirement' ? ' req' : '') + (!mapping && f === 'variable' ? ' unmapped' : '')}
                                aria-label={`Software ${f} for ${signal.name} in ${message.name}`}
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
              {status && <div role="status" style={{ fontSize: 13, marginTop: 10 }}>{status}</div>}
            </Panel>
          </>
        }
      />
    </Page>
  );
}
