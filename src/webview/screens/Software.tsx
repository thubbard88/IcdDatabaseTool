import { HINTS } from '../lib/hints';
import { saveFile } from '../lib/saveFile';
import { useEffect, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { FindName } from '../components/FindName';
import { Hint } from '../components/Hint';
import { useArrival } from '../components/useArrival';
import { Columns, Id, Page, PageHead, Panel, PickOne } from '../components/ui';
import { coverage, deviceMessages } from '../lib/coverage';
import { applyCsv, mappingsToCsv } from '../lib/softwareCsv';
import { Go, showRecord } from '../lib/router';
import { list, roleOf, signalById } from '../lib/routing';
import { isApart } from '../lib/signalCatalogue';
import { givenSource, lostVariables, mappingFor, messageText, openVariables, sourceOf, subscriptionOf, type OpenVariable } from '../lib/sources';
import { useProject } from '../model/store';
import type { Message, SoftwareMapping } from '../model/types';
import { UntilChecked } from '../components/UntilChecked';

type Field = 'variable' | 'type' | 'requirement' | 'simulation';
const FIELDS: Field[] = ['variable', 'type', 'requirement', 'simulation'];

const css = `
.sw-in{width:100%;box-sizing:border-box;font-family:var(--mono, 'JetBrains Mono', monospace);font-size:12px;padding:4px 6px}
.sw-in.unmapped::placeholder{color:var(--warn);opacity:1;font-family:inherit;font-size:13px}
.sw-in.req{color:var(--accent)}
.sw-from{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:4px;font-size:12px}
.sw-bar{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;}
`;

export function Software({ param, target }: ScreenProps) {
  const files = useArrival<HTMLDivElement>(target, target?.show === 'files');
  const lostAt = useArrival<HTMLElement>(target, target?.show === 'lost');
  const statusAt = useRef<HTMLSpanElement>(null);
  const { project, update } = useProject();
  // The address is a device, or "device~signal" to arrive at one signal's row. `target` names the message where the LRU has the signal from several sources.
  const [paramDevice, focusSignal] = (param ?? '').split('~');
  const [picked, setDevice] = useState(paramDevice);
  const [lastParam, setLastParam] = useState(paramDevice);
  if (paramDevice !== lastParam) {
    setLastParam(paramDevice);
    if (paramDevice) setDevice(paramDevice);
  }
  const pickDevice = (id: string) => { setDevice(id); showRecord(id); };
  const known = project.devices.some((d) => d.id === picked);
  // Without a choice the first device is shown. One that was asked for and is not there is reported instead.
  const device = known ? picked : picked ? '' : project.devices[0]?.id ?? '';
  useEffect(() => {
    if (focusSignal) (document.querySelector(`[data-message="${target?.message}"] [data-signal="${focusSignal}"]`) ?? document.querySelector(`[data-signal="${focusSignal}"]`))?.scrollIntoView?.({ block: 'center' });
  }, [paramDevice, focusSignal, target?.message]);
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

  const edit = (signalId: string, messageId: string, field: Field, value: string) => {
    const cur = mappingFor(project, device, signalId, messageId);
    const subscriptionId = isApart(project, device, messageId) && roleOf(project, messageId, device) === 'S' ? subscriptionOf(project, messageId, device) : undefined;
    const next: SoftwareMapping = { device, signalId, variable: '', type: '', requirement: '', ...cur, ...(subscriptionId === undefined ? {} : { subscriptionId }), [field]: value };
    if (!next.simulation) delete next.simulation;
    const rest = working.filter((m) => m !== cur);
    const empty = FIELDS.every((f) => !next[f]);
    change(empty ? rest : cur ? working.map((m) => (m === cur ? next : m)) : [...rest, next]);
  };

  const open = openVariables(view, device);
  const from = (m: Message) => sourceOf(view, m.id) ?? m.id;
  /** Sources that all of them can be from, for one button instead of one in each row. */
  const together = open.length > 1 ? open[0].sources.filter((m) => open.every((x) => x.sources.includes(m))) : [];
  const give = (of: OpenVariable[], m: Message) => {
    const at = of[0].mapping.signalId;
    update((p) => givenSource(p, device, of, m.id));
    setStatus(`${list(of.map((x) => x.mapping.variable || 'A variable without a name'))} ${of.length === 1 ? 'is' : 'are'} from ${from(m)}. Undo takes it back.`);
    // The button is gone, and the row can be in the table of another source now.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-message="${m.id}"] [data-signal="${at}"] input`)?.focus());
  };

  const lost = lostVariables(view, device);
  const called = (x: OpenVariable) => x.mapping.variable || `${signalById(view, x.mapping.signalId)?.name ?? x.mapping.signalId}, without a variable name`;
  const sourceName = (m: Message) => sourceOf(view, m.id) ?? messageText(view, m);
  /** The button that was pressed is gone. */
  const stay = () => requestAnimationFrame(() => (lostAt.current ?? statusAt.current)?.focus());
  const clear = (of: OpenVariable[]) => {
    change(working.filter((m) => !of.some((x) => x.mapping === m)));
    setStatus(`${list(of.map(called))} cleared. Undo takes it back.`);
    stay();
  };
  const giveLost = (x: OpenVariable, m: Message) => {
    update((p) => givenSource(p, device, [x], m.id));
    setStatus(`${called(x)} is from ${sourceName(m)}. Undo takes it back.`);
    stay();
  };

  const exportCsv = () => saveFile(`software-mapping-${device}.csv`, mappingsToCsv(view, device));

  const importCsv = async (file: File) => {
    const r = applyCsv(view, device, await file.text());
    change(r.mappings);
    setStatus(`Imported ${r.applied} rows for ${device}${r.skipped ? `, skipped ${r.skipped}` : ''}. Save to keep them.`);
  };

  const head = (
    <PageHead
      title="Software mapping"
      lede="For one LRU, every signal it publishes or is a receiver of, and the software variable and requirement that handle it. The signal list comes from Routing; the mapping belongs to this LRU alone."
    />
  );
  if (!device) {
    return (
      <Page>
        {head}
        {picked && <p className="callout warn" role="status">{picked} is not an LRU in this project.{project.devices.length > 0 && ' Choose one below.'}</p>}
        {project.devices.length > 0 ? <PickOne label="LRU" options={project.devices.map((d) => d.id)} value={device} onChange={pickDevice} /> : <p className="muted">No LRUs in this project.</p>}
      </Page>
    );
  }

  return (
    <Page>
      <style>{css}</style>
      {head}
      <FindName />
      <div className="sw-bar">
        <PickOne label="LRU" options={project.devices.map((d) => d.id)} value={device} onChange={pickDevice} />
        {status && <span ref={statusAt} tabIndex={-1} role="status" className="muted" style={{ marginLeft: 'auto', fontSize: 13 }}>{status}</span>}
      </div>
      <Columns
        main={
          <>
            {lost.length > 0 && (
              <section ref={lostAt} tabIndex={-1} aria-label="Variables without a source">
                <Panel title="Variables without a source" note={`The source of each is gone, or ${device} no longer gets its signal.`}>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="t" style={{ minWidth: 720 }}>
                      <thead>
                        <tr>
                          <th scope="col">Signal and what to do</th>
                          <th scope="col">Software variable</th>
                          <th scope="col">Software type</th>
                          <th scope="col">Software requirement</th>
                          <th scope="col">Simulation signal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lost.map((x, i) => (
                          <tr key={i}>
                            <th scope="row">
                              <div><Go to="signals" param={x.mapping.signalId}>{signalById(view, x.mapping.signalId)?.name ?? x.mapping.signalId}</Go></div>
                              <Id>{x.mapping.signalId}</Id>
                              {/* Under the name, so that no window is too narrow to show them. */}
                              <div className="row" style={{ marginTop: 6 }}>
                                <button type="button" className="btn" aria-label={`Clear: ${called(x)}`} onClick={() => clear([x])}>Clear</button>
                                {x.sources.map((m) => <button key={m.id} type="button" className="btn" aria-label={`Give to ${sourceName(m)}: ${called(x)}`} onClick={() => giveLost(x, m)}>Give to {sourceName(m)}</button>)}
                              </div>
                              {x.sources.length === 0 && <div className="muted" style={{ fontSize: 12, fontWeight: 400 }}>No source can take it.</div>}
                            </th>
                            {FIELDS.map((f) => <td key={f} className="mono">{x.mapping[f]}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {lost.length > 1 && <div className="row"><button type="button" className="btn" onClick={() => clear(lost)}>Clear all</button></div>}
                </Panel>
              </section>
            )}
            {together.length > 0 && (
              <section className="callout warn stack" aria-label="Variables without a source">
                <p>{open.length} variables do not say which source they are for: {list(open.map((x) => x.mapping.variable || 'one without a name'))}.</p>
                <div className="row">{together.map((m) => <button key={m.id} type="button" className="btn" onClick={() => give(open, m)}>All are from {from(m)}</button>)}</div>
              </section>
            )}
            {messages.length === 0 && <Panel>No messages are routed to {device}.</Panel>}
            {messages.map(({ message, role, buses, signals, mapped }) => (
              <Panel
                key={message.id}
                title={
                  <>
                    <span className="mono" style={role === 'S' ? { padding: '1px 8px', borderRadius: 3, border: '1px solid var(--warn)', color: 'var(--warn)', marginRight: 8 } : { padding: '2px 8px', borderRadius: 3, background: 'var(--accent)', color: 'var(--on-accent)', marginRight: 8 }}>
                      {role === 'P' ? 'PUB' : 'SUB'}
                    </span>
                    {messageText(project, message)}
                  </>
                }
                note={
                  <span className="mono">
                    {message.id} · {role === 'P' ? 'sent' : 'received'}
                    {buses.length > 0 && ` on ${buses.join(', ')}`} · {mapped} of {signals.length} mapped
                  </span>
                }
              >
                <div style={{ overflowX: 'auto' }} data-message={message.id}>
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
                        <tr key={signal.id} data-signal={signal.id} className={signal.id === focusSignal && device === paramDevice && (!target?.message || target.message === message.id) ? 'selected' : undefined}>
                          <th scope="row">
                            <div><Go to="signals" param={signal.id}>{signal.name}</Go></div>
                            <Id>{signal.id}</Id>
                          </th>
                          <td>{signal.unit ? `${signal.type}, ${signal.unit}` : signal.type}</td>
                          {FIELDS.map((f) => (
                            <td key={f}>
                              <input
                                className={'sw-in' + (f === 'requirement' ? ' req' : '') + (!mapping && f === 'variable' ? ' unmapped' : '')}
                                aria-label={`${f === 'simulation' ? 'Simulation signal' : 'Software ' + f} for ${signal.name} in ${messageText(project, message)}`}
                                placeholder={!mapping && f === 'variable' ? 'Not mapped' : ''}
                                value={mapping?.[f] ?? ''}
                                onChange={(e) => edit(signal.id, message.id, f, e.target.value)}
                              />
                              {f === 'variable' && open.filter((x) => x.mapping === mapping).map((x) => (
                                <div key="source" className="sw-from">
                                  <span className="warn">It does not say which source it is for.</span>
                                  {x.sources.map((m) => <button key={m.id} type="button" className="sig-link" aria-label={`It is from ${from(m)}: ${x.mapping.variable || signal.name}`} onClick={() => give([x], m)}>It is from {from(m)}</button>)}
                                </div>
                              ))}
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
                    <span>{messageText(project, m.message)}</span>
                    <span className="mono" data-testid={`cov-${messageText(project, m.message)}`} style={{ color: tone(m.mapped, m.signals.length) }}>
                      {m.mapped} / {m.signals.length}
                    </span>
                  </div>
                ))}
              </div>
            </Panel>
            <div ref={files} tabIndex={-1}>
            <Panel title="Bulk edit">
              <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 12 }}>
                Mappings can be filled in from a spreadsheet or a script through the API, keyed by signal ID.
              </div>
              <div className="row">
                <span className="with-hint"><button type="button" className="btn" onClick={() => fileRef.current?.click()}>Import CSV</button><Hint of={HINTS.importCsv} /></span>
                <UntilChecked><button type="button" className="btn" onClick={exportCsv}>Export CSV</button></UntilChecked>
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
            </div>
          </>
        }
      />
    </Page>
  );
}
