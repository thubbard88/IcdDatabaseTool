import { useState, type ReactNode } from 'react';
import { freshId } from '../../lib/addSignal';
import { NEED_NAMES, portNeeds, sameType, typeEvidence, withStaged, type PortUse, type StagedEdit } from '../../../core/hardware';
import { fillFromWiring, typeFromDevice, typeImpact } from '../../../core/interfaces';
import { typeOf } from '../../../core/ports';
import { deviceById, list } from '../../../core/routing';
import { samplingMethods } from '../../../core/sampling';
import type { DeviceType, Project } from '../../../core/model/types';
import { focusNewPort, PortTable, readType, rowOf, type Row } from '../interfaces/PortTable';
import { RouteChanges } from '../interfaces/RouteChanges';
import { Panel } from '../ui';
import { Check, Pick, Text } from './fields';

/** Forms that complete the hardware of a draft without leaving it. Nothing is kept until it is staged. */

export function Form({ label, problems, tried, onSubmit, onBack, children }: { label: string; problems: string[]; tried: boolean; onSubmit: () => void; onBack: () => void; children: ReactNode }) {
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

export const problemsIn = (p: Project, edits: StagedEdit[]): string[] => withStaged(p, edits).problems.map((x) => x.text);

const NEW = '+';

/** The hardware of one LRU: its type, the ports of that, and how it reads its inputs. */
export function LruSetup({ device, stored, hardware, use, onStage, onBack }: { device: string; /** The project without what the draft has staged. */ stored: Project; hardware: Project; use: PortUse; onStage: (edits: StagedEdit[]) => void; onBack: () => void }) {
  const { receives } = use;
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
  // Only LRUs of the project itself are changed behind anybody's back. Those of this draft are what it is about.
  const asks = stored.devices.some((x) => x.typeId === type.id);
  const review = asks ? accepted : evidence;
  const needs = shown ? portNeeds(type.ports, use) : [];
  const open = needs.map((x) => `${type.ports[x.index].id || `port ${x.index + 1}`} ${list(x.needs.map((k) => NEED_NAMES[k]))}`);
  const hz = rate.trim() ? Number(rate) : undefined;
  const sampled = receives && (hz !== d?.sampling?.rateHz || method !== (d?.sampling?.method ?? ''));
  const chosen = isNew ? type.id : typeId;

  const edits: StagedEdit[] = [
    ...(changed ? [{ kind: 'type' as const, type, ...(review ? { accepted: review } : {}) }] : []),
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
          {receives && <Text numeric field="lru-rate" label="Reads its inputs at, Hz" value={rate} onChange={setRate} problems={[]} hint="The delay needs it. It can also be filled in later" />}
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
            <PortTable rows={rows} needs={needs} onRows={(next) => { setAccepted(undefined); setRows(next); }} />
            <div><button type="button" className="btn" onClick={(e) => { setAccepted(undefined); setRows([...rows, rowOf({ id: '', protocol: use.protocols[0] ?? 'CAN' }, false)]); focusNewPort(e.currentTarget.closest('section')); }}>Add port</button></div>
          </section>
        )}
        {open.length > 0 && <p role="status" className="warn">The route stays open until {open.length === 1 ? 'this is' : 'one of these is'} filled in: {open.join('; ')}.</p>}
        {impact && (asks || others.length > 0) && (
          <div className="callout" role="group" aria-label="Effect of the change" style={{ fontSize: 13 }}>
            {impact.removed.length > 0 && <p className="warn">Removes {list(impact.removed)}.</p>}
            <p>LRUs of this type:</p>
            <ul className="as-list">{impact.installations.map((x) => <li key={x.device}><strong>{x.device}</strong>: {x.notes.length ? x.notes.join(' ') : 'its wiring still fits.'}</li>)}</ul>
            <RouteChanges changes={impact.routes} />
            {asks && <Check field="type-accepted" checked={accepted === evidence} onChange={(on) => setAccepted(on ? evidence : undefined)}>I have reviewed what this does to every LRU of this type</Check>}
          </div>
        )}
      </Form>
    </Panel>
  );
}
