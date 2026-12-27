import { useMemo, useState, type ChangeEvent, type CSSProperties } from 'react';
import { Chip, ChipGroup, Columns, KeyValue, Panel, PickOne } from '../ui';
import {
  clearPin, contactIds, duplicateNames, EMPTY_PIN, idRange, interfacesOn, lostPins, MAX_CSV_BYTES, place, setPinField, shapeLabel, totalContacts,
} from '../../../core/connectorFace';
import { connectorLibrary, EMPTY_TYPE_FORM, FAMILIES, FAMILY_GROUP, findType, validateType, type TypeForm } from '../../../core/connectorTypes';
import { portsWithoutPins } from '../../../core/pins';
import { busByName } from '../../../core/routing';
import { shade } from '../../lib/shade';
import { showRecord, typedBefore } from '../../lib/router';
import { useProject } from '../../model/store';
import type { Connector, ConnectorType, PinDef, Project } from '../../../core/model/types';
import { differs, useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';
import { addConnectors, editConnectors } from '../../../core/designEdits';
import { pinField, pinOfField } from '../../../core/instances/hardware';
import { hereOf, type Here, type TypedValue } from '../../lib/hardware/here';
import { readPins, type Left } from '../../lib/hardware/pinsFile';
import { leaving } from '../../lib/openEdits';
import { PartHead } from '../hardware/PartHead';
import { DescriptionLink } from '../hardware/Whom';
import { ConnectorValue } from '../hardware/ConnectorValue';

/** Interfaces that are not buses, with their face colours. */
const EXTRA_IFACES: Record<string, string> = { Power: '#f28b8b', Shield: 'var(--nav)' };
const SPARE = 'var(--pin-spare)';
const DIRECTIONS = ['In', 'Out', 'In / out', 'Return', 'Shield'];

type Msg = { text: string; bad: boolean; /** Values of a file that the description of the LRU says otherwise. */ left?: Left[] } | null;
type Family = 'All' | (typeof FAMILIES)[number];

function ifaceColor(p: Project, iface: string | undefined): string {
  if (!iface) return SPARE;
  return shade(busByName(p, iface)?.color ?? EXTRA_IFACES[iface] ?? SPARE);
}

const fieldStyle: CSSProperties = { width: '100%', minHeight: 36 };

/** The part of Connections for the connectors and pins of one LRU, with the library of connector types. */
export function Pins({ param }: { param?: string }) {
  const { project, update } = useProject();
  const lib = connectorLibrary(project);

  const initialDev = () => {
    if (param && project.devices.some((d) => d.id === param)) return param;
    return project.connectors[0]?.dev ?? project.devices[0]?.id ?? '';
  };
  const [picked, setDev] = useState(initialDev);
  // Devices can arrive, or go with Undo, while the screen is open.
  const dev = project.devices.some((d) => d.id === picked) ? picked : initialDev();
  const [lastParam, setLastParam] = useState(param);
  /** What a link named, until another device is chosen. */
  const [lost, setLost] = useState(param);
  if (param !== lastParam) {
    setLastParam(param);
    if (param && project.devices.some((d) => d.id === param)) setDev(param);
    setLost(param);
  }
  // Back from the description, the pin is open whose value was being changed.
  const [was] = useState(() => typedBefore() as TypedValue | undefined);
  const [selRef, setSelRef] = useState(was?.spot.kind === 'connector' ? was.spot.ref : '');
  const [pinSel, setPinSel] = useState(() => (was?.spot.kind === 'connector' && pinOfField(was.form.slice(was.form.indexOf(' ') + 1).split('|')[0])?.contact) || '');
  const [msg, setMsg] = useState<Msg>(null);
  const [fam, setFam] = useState<Family>('All');
  const [form, setForm] = useState<TypeForm>(EMPTY_TYPE_FORM);
  useUnapplied('connectorType', 'New connector type', differs(form, EMPTY_TYPE_FORM));
  const [formMsg, setFormMsg] = useState<Msg>(null);

  const mine = project.connectors.filter((c) => c.dev === dev);
  const conn = mine.find((c) => c.ref === selRef) ?? mine[0];
  const type = conn ? findType(lib, conn.type) : undefined;
  const ids = type ? contactIds(type) : [];
  const pin = ids.includes(pinSel) ? pinSel : ids[0] ?? '';
  const here = useMemo(() => (conn?.use ? hereOf(project, { kind: 'connector', device: conn.dev, ref: conn.ref }) : undefined), [project, conn]);

  const changeConn = (fn: (c: Connector) => Partial<Connector>) => {
    if (!conn) return;
    const { dev: d, ref } = conn;
    update((p) => editConnectors(p, (c) => (c.dev === d && c.ref === ref ? { ...c, ...fn(c) } : c)));
    setMsg(null);
  };

  /** A value of the description has a form of its own, which these close. */
  const leave = (go: () => void) => leaving(go, 'field', 'hardwareUse');
  const pickDevice = (d: string) => leave(() => {
    setDev(d);
    showRecord(d);
    setLost(undefined);
    setSelRef('');
    setPinSel('');
    setMsg(null);
  });
  const pickConn = (c: Connector) => leave(() => {
    setSelRef(c.ref);
    setPinSel('');
    setMsg(null);
  });
  const pickPin = (k: string) => leave(() => {
    setPinSel(k);
    setMsg(null);
  });

  const addConnector = () => {
    let n = 1;
    while (mine.some((x) => x.ref === 'J' + n)) n += 1;
    const x: Connector = { dev, ref: 'J' + n, type: 'DE-9', gender: 'pin', pins: {} };
    update((p) => addConnectors(p, [x]));
    setSelRef(x.ref);
    setPinSel('1');
    setMsg({ text: `${x.ref} added as a DE-9. Choose its type below.`, bad: false });
  };

  const importCsv = (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file || !conn) return;
    if (file.size > MAX_CSV_BYTES) {
      setMsg({ text: 'That file is over 256 KB.', bad: true });
      input.value = '';
      return;
    }
    const target = { dev: conn.dev, ref: conn.ref };
    const okIds = ids;
    const r = new FileReader();
    r.onload = () => {
      input.value = '';
      const text = String(r.result);
      const read = readPins(project, target, text, okIds);
      if ('why' in read) { setMsg({ text: `Nothing was imported. ${read.why}`, bad: true }); return; }
      const { done, skipped, left } = read;
      update((p) => { const now = p === project ? read : readPins(p, target, text, okIds); return 'why' in now ? p : now.next; });
      const partly = new Set(left.map((x) => x.pin)).size;
      setMsg({ text: `${done} pins imported${partly ? `, ${partly} of them only in part` : ''}${skipped ? `, ${skipped} rows skipped because this connector has no such pin` : ''}.`, bad: skipped > 0 || partly > 0, ...(partly ? { left } : {}) });
    };
    r.onerror = () => setMsg({ text: 'Could not read that file.', bad: true });
    r.readAsText(file);
  };

  const saveType = () => {
    const res = validateType(form, lib);
    if (!res.ok) {
      setFormMsg({ text: res.error, bad: true });
      return;
    }
    const t = res.type;
    update((p) => ({ ...p, connectorTypes: [...p.connectorTypes, t] }));
    setFam('Custom');
    setForm(EMPTY_TYPE_FORM);
    setFormMsg({ text: `${t.label} added, ${totalContacts(t)} contacts. It is now in the Type list.`, bad: false });
  };
  const setF = (k: keyof TypeForm) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const v = e.target.value;
    setForm((f) => ({ ...f, [k]: v }));
    setFormMsg(null);
  };

  const open = portsWithoutPins(project, dev);
  const shownTypes = lib.filter((t) => fam === 'All' || t.family === fam);
  const customCount = project.connectorTypes.length;

  return (
    <>

      {lost && !project.devices.some((d) => d.id === lost) && <p className="callout warn" role="status">{lost} is not an LRU in this project.{dev && ` ${dev} is shown.`}</p>}
      <PickOne label="LRU" options={project.devices.map((d) => d.id)} value={dev} onChange={pickDevice} />

      <Columns
        main={
          <>
            {!dev && <Panel title="Connectors"><p className="muted">No LRUs in this project.</p></Panel>}
            {dev && <Panel title={`Connectors on ${dev}`}>
              <div className="chips" role="group" aria-label="Connector">
                {mine.map((c) => (
                  <Chip key={c.ref} pressed={c === conn} onClick={() => pickConn(c)}>
                    {c.ref} · {findType(lib, c.type)?.label ?? c.type}
                  </Chip>
                ))}
                <Editing><button type="button" className="btn" style={{ borderStyle: 'dashed' }} onClick={addConnector}>
                  Add connector
                </button></Editing>
              </div>
              {!conn && <div className="secondary" style={{ marginTop: 12, fontSize: 13 }}>No connectors defined for this LRU yet.</div>}
              {conn && (
                <>
                  {here && (
                    <div style={{ marginTop: 14 }} key={here.at}>
                      <PartHead here={here} label={conn.ref} />
                      <Editing><div className="an-fields">
                        <ConnectorValue conn={conn} here={here} label="Type" keys={['type']} options={lib.map((t) => [t.id, `${t.label}, ${totalContacts(t)} contacts`])} value={conn.type} required set={(c, v) => ({ ...c, type: v })} />
                        <ConnectorValue conn={conn} here={here} label="Contacts" keys={['gender']} options={[['pin', 'Pins'], ['socket', 'Sockets']]} value={conn.gender} required set={(c, v) => ({ ...c, gender: v as Connector['gender'] })} />
                      </div></Editing>
                    </div>
                  )}
                  <Editing><div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 16px', marginTop: 14, alignItems: 'flex-end' }}>
                    {!here && <><label className="field" style={{ flex: '2 1 260px', minWidth: 0 }}>
                      <span>Type</span>
                      <select value={conn.type} onChange={(e) => { const v = e.target.value; changeConn(() => ({ type: v })); }} style={fieldStyle}>
                        {!type && <option value={conn.type}>{conn.type} (not in the library)</option>}
                        {FAMILIES.map((f) => {
                          const ts = lib.filter((t) => t.family === f);
                          return ts.length ? (
                            <optgroup key={f} label={FAMILY_GROUP[f]}>
                              {ts.map((t) => <option key={t.id} value={t.id}>{t.label}, {totalContacts(t)} contacts</option>)}
                            </optgroup>
                          ) : null;
                        })}
                      </select>
                    </label>
                    <label className="field" style={{ flex: '1 1 150px', minWidth: 0 }}>
                      <span>Contacts</span>
                      <select value={conn.gender} onChange={(e) => { const v = e.target.value as Connector['gender']; changeConn(() => ({ gender: v })); }} style={fieldStyle}>
                        <option value="pin">Pins</option>
                        <option value="socket">Sockets</option>
                      </select>
                    </label></>}
                    <label className="field" style={{ flex: '1 1 230px', minWidth: 0 }}>
                      <span>Import pins from CSV</span>
                      <input type="file" accept=".csv,.txt" onChange={importCsv} style={{ maxWidth: '100%', minHeight: 36, paddingTop: 6, color: 'var(--text)', fontSize: 12 }} />
                    </label>
                  </div></Editing>
                  {lostPins(conn, ids).length > 0 && (
                    <div role="status" className="warn" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.5 }}>
                      {lostPins(conn, ids).length} defined pins do not exist on this type: {lostPins(conn, ids).join(', ')}. They are kept in case you switch back.
                    </div>
                  )}
                </>
              )}
              {msg && <div role="status" className={msg.bad ? 'warn' : 'ok'} style={{ marginTop: 12, fontSize: 13 }}>{msg.text}</div>}
              {msg?.left && here && (
                <div className="stack" style={{ marginTop: 8, fontSize: 13 }}>
                  <p>These values are not taken from the file. <DescriptionLink here={here} /> says them for every LRU that has this connector, and a file cannot say whom a change is for.</p>
                  <ul className="edit-list hw-left" aria-label="Not taken from the file" tabIndex={0}>{msg.left.map((x) => <li key={`${x.pin} ${x.label}`}>Pin {x.pin}, {x.label}: {x.stays || 'nothing'} stays. The file has {x.file || 'nothing'}.</li>)}</ul>
                  <p>To change one, choose its pin below and press the value. You are asked whether it is for all of them or only for {here.device}.</p>
                </div>
              )}
            </Panel>}

            {conn && type && <FacePanel project={project} conn={conn} type={type} ids={ids} pin={pin} onPick={pickPin} change={changeConn} here={here} />}
            {conn && !type && (
              <Panel title={conn.ref}>
                <div className="warn" style={{ fontSize: 13 }}>Type {conn.type} is not in the connector library. Choose a type above.</div>
              </Panel>
            )}
          </>
        }
        aside={
          <>
            {conn && (
              <Panel title={`${conn.ref} hardware`}>
                <KeyValue
                  rows={[
                    ['Standard', type?.standard],
                    ['Keying', '[KEYING]'],
                    ['Shield bonded at', undefined],
                  ]}
                />
              </Panel>
            )}
            {conn && (
              <Panel title="Pin checks">
                <KeyValue
                  rows={[
                    ['Names used twice', <CheckValue items={duplicateNames(conn, ids)} />],
                    ['Pins not on this type', <CheckValue items={lostPins(conn, ids)} count />],
                  ]}
                />
              </Panel>
            )}
            {dev && <Panel title="Ports with no pins">
              <div className={open.length ? 'warn' : 'ok'} style={{ fontSize: 13 }}>{open.length ? open.join(', ') : 'None'}</div>
            </Panel>}
          </>
        }
      />

      <Columns
        main={
          <Panel title="Connector library">
            <div style={{ marginBottom: 10 }}>
              <ChipGroup<Family> label="Family" options={['All', ...FAMILIES]} value={fam} onChange={setFam} />
            </div>
            <div tabIndex={0} role="region" aria-label="Connector types" style={{ overflow: 'auto', maxHeight: 400 }}>
              <table className="t" style={{ minWidth: 640 }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '30%' }}>Type</th>
                    <th scope="col" style={{ width: '30%' }}>Standard</th>
                    <th scope="col" style={{ width: '12%' }}>Contacts</th>
                    <th scope="col" style={{ width: '14%' }}>Shape</th>
                    <th scope="col" style={{ width: '14%' }}>Labels</th>
                  </tr>
                </thead>
                <tbody>
                  {shownTypes.map((t) => (
                    <tr key={t.id}>
                      <th scope="row">{t.label}</th>
                      <td>{t.standard}</td>
                      <td>{totalContacts(t)}</td>
                      <td>{shapeLabel(t.shape)}</td>
                      <td className="mono">{idRange(t)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {fam === 'Custom' && customCount === 0 && <div className="secondary" style={{ fontSize: 13, padding: 10 }}>No custom types yet. Add one with the form.</div>}
          </Panel>
        }
        aside={
          <Editing><Panel title="Add a connector type">
            <div className="stack" style={{ gap: 10 }}>
              <label className="field">
                <span>Name</span>
                <input value={form.name} onChange={setF('name')} placeholder="Micro-D 15" style={fieldStyle} />
              </label>
              <label className="field">
                <span>Standard or part family</span>
                <input value={form.standard} onChange={setF('standard')} placeholder="MIL-DTL-83513" style={fieldStyle} />
              </label>
              <label className="field">
                <span>Shape</span>
                <select value={form.shape} onChange={setF('shape')} style={fieldStyle}>
                  <option value="D">D-shell</option>
                  <option value="round">Circular</option>
                  <option value="rect">Rectangular</option>
                </select>
              </label>
              <label className="field">
                <span>{form.shape === 'round' ? 'Contacts per ring, outside in' : 'Contacts per row, top down'}</span>
                <input value={form.rows} onChange={setF('rows')} placeholder="8, 7" style={fieldStyle} />
              </label>
              <label className="field">
                <span>Contact labels</span>
                <select value={form.labels} onChange={setF('labels')} style={fieldStyle}>
                  <option value="numbers">Numbers: 1, 2, 3</option>
                  <option value="letters">Letters: A, B, C, no I, O or Q</option>
                  <option value="list">My own list</option>
                </select>
              </label>
              {form.labels === 'list' && (
                <label className="field">
                  <span>Labels, in row order</span>
                  <input value={form.list} onChange={setF('list')} placeholder="A1, A2, B1, B2" style={fieldStyle} />
                </label>
              )}
              <button type="button" className="btn primary" onClick={saveType}>Add type</button>
              <div role="status" className={formMsg?.bad ? 'error' : 'ok'} style={{ fontSize: 13, lineHeight: 1.5, minHeight: 20 }}>{formMsg?.text}</div>
            </div>
          </Panel></Editing>
        }
      />
    </>
  );
}

function CheckValue({ items, count }: { items: string[]; count?: boolean }) {
  if (!items.length) return <span className="ok">None</span>;
  return <span className="warn">{count ? String(items.length) : items.join(', ')}</span>;
}

function FacePanel({ project, conn, type, ids, pin, onPick, change, here }: {
  project: Project;
  conn: Connector;
  type: ConnectorType;
  ids: string[];
  pin: string;
  onPick: (k: string) => void;
  change: (fn: (c: Connector) => Partial<Connector>) => void;
  /** The connector is a part of the description of its LRU. */
  here?: Here;
}) {
  const g = place(type, conn.gender === 'socket');
  const cur: PinDef = conn.pins[pin] ?? EMPTY_PIN;
  const used = ids.filter((k) => conn.pins[k]).length;
  const legend = interfacesOn(conn, ids);
  const ifaceOptions = [...project.buses.map((b) => b.name), ...Object.keys(EXTRA_IFACES)];
  if (cur[1] && !ifaceOptions.includes(cur[1])) ifaceOptions.push(cur[1]);
  const set = (field: number) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const v = e.target.value;
    change((c) => ({ pins: setPinField(c.pins, pin, field, v) }));
  };
  // A contact that the description does not have is of the LRU itself.
  const said = here && (!here.part || (here.part.kind === 'connector' && Object.hasOwn(here.part.pins, pin))) ? here : undefined;
  const cell = (i: number) => (c: Connector, v: string): Connector => { const next = (c.pins[pin] ?? EMPTY_PIN).slice() as PinDef; next[i] = v; return { ...c, pins: { ...c.pins, [pin]: next } }; };
  const font = Math.max(9, Math.min(12, g.size * 0.42));

  return (
    <Panel title={`${conn.ref} · ${type.label}`} note={`${used} of ${ids.length} pins used`}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start', marginBottom: 18 }}>
        <div style={{ flex: '1 1 540px', minWidth: 0 }}>
          <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
            {conn.ref} mating face, {conn.gender === 'pin' ? 'pin contacts' : 'socket contacts'}
          </div>
          <div style={{ overflowX: 'auto', padding: '4px 0' }}>
            <div style={{ position: 'relative', width: g.w, height: g.h, margin: '0 auto' }}>
              <svg aria-hidden="true" viewBox={`0 0 ${g.w} ${g.h}`} style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' }}>
                <path d={g.shell} fill="var(--ground)" stroke="var(--edge)" strokeWidth={2} />
              </svg>
              {ids.map((k, i) => {
                const p = conn.pins[k];
                const on = k === pin;
                const aria = `Pin ${k}, ${p ? p[0] || 'unnamed' : 'spare'}`;
                return (
                  <button
                    key={k}
                    type="button"
                    aria-label={aria}
                    aria-pressed={on}
                    title={aria}
                    onClick={() => onPick(k)}
                    style={{
                      position: 'absolute', left: +(g.pts[i][0] - g.size / 2).toFixed(1), top: +(g.pts[i][1] - g.size / 2).toFixed(1),
                      width: +g.size.toFixed(1), height: +g.size.toFixed(1), padding: 0, border: 0, borderRadius: '50%',
                      background: ifaceColor(project, p?.[1]), color: 'var(--on-color)', fontSize: +font.toFixed(1), fontWeight: 600, lineHeight: 1,
                      boxShadow: on ? '0 0 0 2px var(--ground), 0 0 0 4px var(--ring)' : 'none',
                    }}
                  >
                    {k}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="secondary" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', fontSize: 12, marginTop: 12 }}>
            {[...legend, 'Spare'].map((x) => (
              <span key={x} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, borderRadius: 5, background: x === 'Spare' ? SPARE : ifaceColor(project, x) }} />
                {x}
              </span>
            ))}
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 8, lineHeight: 1.5 }}>
            {type.shape === 'round'
              ? 'Contact IDs and count follow the type. Positions are schematic, so use the insert drawing for harness work.'
              : 'Drawn from the mating side. Socket contacts are the mirror image of pins.'}
          </div>
        </div>

        <div style={{ flex: '1 1 240px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 600 }}>Pin {pin}</span>
            <Editing><button type="button" className="btn" onClick={() => change((c) => ({ pins: said ? { ...c.pins, [pin]: [cur[0], cur[1], cur[2], '', ''] } : clearPin(c.pins, pin) }))}>{said ? 'Clear wire' : 'Clear pin'}</button></Editing>
          </div>
          <Editing>
          {said && here && (
            <div className="an-fields" key={pin}>
              <ConnectorValue conn={conn} here={here} label="Signal name" keys={[pinField(pin, 'name')]} name={`pin ${pin}`} value={cur[0]} set={cell(0)} />
              <ConnectorValue conn={conn} here={here} label="Bus, power or shield" keys={[pinField(pin, 'port'), pinField(pin, 'use')]} name={`pin ${pin}`} value={cur[1]} options={ifaceOptions.map((x) => [x, x])} set={cell(1)} />
              <ConnectorValue conn={conn} here={here} label="Direction" keys={[pinField(pin, 'direction')]} name={`pin ${pin}`} value={cur[2]} options={[...new Set([...DIRECTIONS, ...(cur[2] ? [cur[2]] : [])])].map((x) => [x, x])} set={cell(2)} />
            </div>
          )}
          {!said && <><label className="field">
            <span>Signal name</span>
            <input value={cur[0]} onChange={set(0)} placeholder="CAN1_H" style={fieldStyle} />
          </label>
          <label className="field">
            <span>Bus, power or shield</span>
            <select value={cur[1]} onChange={set(1)} style={fieldStyle}>
              <option value="">Spare</option>
              {ifaceOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Direction</span>
            <select value={cur[2]} onChange={set(2)} style={fieldStyle}>
              <option value="">Not set</option>
              {DIRECTIONS.map((x) => <option key={x} value={x}>{x}</option>)}
              {cur[2] && !DIRECTIONS.includes(cur[2]) && <option value={cur[2]}>{cur[2]}</option>}
            </select>
          </label></>}
          <label className="field">
            <span>Wire</span>
            <input value={cur[3]} onChange={set(3)} placeholder="Gauge, pair or shield" style={fieldStyle} />
          </label>
          <label className="field">
            <span>Goes to</span>
            <input value={cur[4]} onChange={set(4)} placeholder="LRU, connector and pin" style={fieldStyle} />
          </label>
          </Editing>
        </div>
      </div>

      <div tabIndex={0} role="region" aria-label="Pin list" style={{ overflow: 'auto', maxHeight: 420 }}>
        <table className="t" style={{ minWidth: 700 }}>
          <thead>
            <tr>
              <th scope="col" style={{ width: '9%' }}>Pin</th>
              <th scope="col" style={{ width: '22%' }}>Signal name</th>
              <th scope="col" style={{ width: '15%' }}>Bus, power or shield</th>
              <th scope="col" style={{ width: '13%' }}>Direction</th>
              <th scope="col" style={{ width: '21%' }}>Wire</th>
              <th scope="col" style={{ width: '20%' }}>Goes to</th>
            </tr>
          </thead>
          <tbody>
            {ids.map((k) => {
              const p = conn.pins[k];
              return (
                <tr key={k} className={k === pin ? 'selected' : undefined}>
                  <th scope="row">
                    <button
                      type="button"
                      aria-label={`Edit pin ${k}`}
                      className="mono"
                      onClick={() => onPick(k)}
                      style={{ background: 'none', border: 0, padding: 0, minWidth: 28, minHeight: 20, textAlign: 'left', color: 'var(--accent)', textDecoration: 'underline' }}
                    >
                      {k}
                    </button>
                  </th>
                  <td className="mono"><span className={p ? undefined : 'muted'}>{p ? p[0] || 'Unnamed' : 'Spare'}</span></td>
                  <td>{p?.[1] ?? ''}</td>
                  <td>{p?.[2] ?? ''}</td>
                  <td>{p && <span className={p[3] ? undefined : 'warn'}>{p[3] || 'Not set'}</span>}</td>
                  <td>{p && <span className={p[4] ? undefined : 'warn'}>{p[4] || 'Not set'}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
