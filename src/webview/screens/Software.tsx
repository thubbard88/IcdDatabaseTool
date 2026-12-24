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
.sw-bar{position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;padding:10px 0;background:var(--ground);border-bottom:1px solid var(--line)}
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

  // Edits are held as a draft until saved. `past` holds earlier drafts for undo.
  const [draft, setDraft] = useState<SoftwareMapping[]>();
  const [past, setPast] = useState<SoftwareMapping[][]>([]);
  /** The cell last typed in, so a run of keystrokes in one cell is a single undo step. */
  const lastCell = useRef('');

  const saved = project.mappings;
  const working = draft ?? saved;
  const view = draft ? { ...project, mappings: draft } : project;
  const key = (m: SoftwareMapping) => `${m.device}\n${m.signalId}`;
  const same = (a?: SoftwareMapping, b?: SoftwareMapping) => FIELDS.every((f) => (a?.[f] ?? '') === (b?.[f] ?? ''));
  const changed = draft
    ? [...new Set([...saved, ...draft].map(key))].filter((k) => !same(saved.find((m) => key(m) === k), draft.find((m) => key(m) === k))).length
    : 0;
  const dirty = changed > 0;

  const change = (next: SoftwareMapping[], cell: string) => {
    if (cell !== lastCell.current || !draft) setPast((h) => [...h, working]);
    lastCell.current = cell;
    setDraft(next);
    setStatus('');
  };
  const undo = () => {
    const previous = past[past.length - 1];
    if (!previous) return;
    setPast(past.slice(0, -1));
    setDraft(previous);
    lastCell.current = '';
    setStatus('Undid the last edit.');
  };
  const reset = (message: string) => {
    setDraft(undefined);
    setPast([]);
    lastCell.current = '';
    setStatus(message);
  };
  const save = () => {
    if (draft) update((p) => ({ ...p, mappings: draft }));
    reset(`Saved ${changed === 1 ? '1 change' : changed + ' changes'}.`);
  };
  const cancel = () => reset('Changes discarded.');

  const messages = deviceMessages(view, device);
  const total = coverage(view, device);
  const tone = (m: number, t: number) => (m === t ? 'var(--ok)' : 'var(--warn)');

  const edit = (signalId: string, field: Field, value: string) => {
    const cur = working.find((m) => m.device === device && m.signalId === signalId);
    const next: SoftwareMapping = { device, signalId, variable: '', type: '', requirement: '', ...cur, [field]: value };
    if (!next.simulation) delete next.simulation;
    const rest = working.filter((m) => m !== cur);
    const empty = FIELDS.every((f) => !next[f]);
    change(empty ? rest : cur ? working.map((m) => (m === cur ? next : m)) : [...rest, next], `${device}/${signalId}/${field}`);
  };

  const exportCsv = () => saveFile(`software-mapping-${device}.csv`, mappingsToCsv(view, device));

  const importCsv = async (file: File) => {
    const r = applyCsv(view, device, await file.text());
    change(r.mappings, 'import');
    lastCell.current = '';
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
        <div className="row" style={{ marginLeft: 'auto' }}>
          <span role="status" className={dirty ? 'warn' : 'muted'} style={{ fontSize: 13 }}>
            {dirty ? `${changed === 1 ? '1 unsaved change' : changed + ' unsaved changes'}` : status || 'No unsaved changes'}
          </span>
          <button type="button" className="btn" onClick={undo} disabled={past.length === 0}>Undo</button>
          <button type="button" className="btn" onClick={cancel} disabled={!draft}>Cancel</button>
          <button type="button" className="btn primary" onClick={save} disabled={!dirty}>Save</button>
        </div>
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
