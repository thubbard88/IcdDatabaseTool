import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { attachDevice, portNameProblem, portNames, portProblem, renamePort } from '../../../core/busEdit';
import { removePort, routeChanges } from '../../../core/interfaces';
import type { Endpoint } from '../../../core/ports';
import { singleTransmitter } from '../../../core/protocols';
import { Go } from '../../lib/router';
import { busScreen } from '../../../core/routing';
import { useOutcome } from '../../model/analysis';
import { useProject } from '../../model/store';
import type { Device, Port } from '../../../core/model/types';
import { Findings } from '../instances/Findings';
import { RouteChanges } from './RouteChanges';
import { useChanged, useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

/** Says what was done, and closes the form. */
type Done = (said?: string) => void;

function Form({ label, wrong, onDone, onSubmit, submit, children }: { label: string; wrong?: string; onDone: Done; onSubmit: () => void; submit: string; children: ReactNode }) {
  const [tried, setTried] = useState(false);
  const send = (e: FormEvent) => { e.preventDefault(); if (wrong) setTried(true); else onSubmit(); };
  return (
    <form className="callout" aria-label={label} onSubmit={send} noValidate style={{ marginTop: 12 }} onKeyDown={(e) => { if (e.key === 'Escape') onDone(); }}>
      <div className="row" style={{ alignItems: 'flex-end', gap: '12px 16px' }}>
        <Editing>{children}
        <button type="submit" className="btn primary">{submit}</button></Editing>
        <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
      </div>
      {tried && wrong && <p className="error" role="alert" style={{ marginTop: 8 }}>{wrong}</p>}
    </form>
  );
}

/** A port of an LRU that has no type, wired to a bus: the edit that Attach LRU makes on Connections. */
export function AddPort({ device, onDone }: { device: Device; onDone: Done }) {
  const { project, update } = useProject();
  const buses = project.buses.filter((b) => busScreen(project, b.name) === 'buses');
  const [bus, setBus] = useState(() => (buses.find((b) => !device.ports.some((x) => x.bus === b.name)) ?? buses[0])?.name ?? '');
  const [typed, setTyped] = useState<string>();
  const [role, setRole] = useState<NonNullable<Port['role']>>('Receiver');
  useUnapplied('port', `Add a port to ${device.id}`, useChanged([bus, typed, role]));
  if (!buses.length) return <p className="callout" style={{ marginTop: 12 }}>A port is wired to a bus, and there is none yet. Add one on <Go to="buses">Connections</Go> first.</p>;
  const name = typed ?? portNames(project, device.id, bus)[0] ?? '';
  const as = singleTransmitter(buses.find((b) => b.name === bus)?.protocol ?? '') ? role : undefined;
  const wrong = !buses.some((b) => b.name === bus) ? 'Choose a bus.' : portProblem(project, device.id, name, bus, as);
  return (
    <Form label={`Add a port to ${device.id}`} wrong={wrong} submit="Add" onDone={onDone} onSubmit={() => { update((p) => attachDevice(p, bus, device.id, name, as)); onDone(`${name.trim()} was added and is wired to ${bus}.`); }}>
      <label className="field"><span>Bus</span>
        <select autoFocus value={bus} onChange={(e) => setBus(e.target.value)}>{buses.map((b) => <option key={b.name} value={b.name}>{b.name}, {b.protocol}</option>)}</select>
      </label>
      <label className="field" style={{ flex: '0 1 180px' }}><span>Port name</span><input value={name} onChange={(e) => setTyped(e.target.value)} /></label>
      {as && (
        <label className="field"><span>Direction</span>
          <select value={role} onChange={(e) => setRole(e.target.value as NonNullable<Port['role']>)}><option value="Receiver">Receives</option><option value="Transmitter">Transmits</option></select>
        </label>
      )}
    </Form>
  );
}

export function RenamePort({ end, onDone }: { end: Endpoint; onDone: Done }) {
  const { project, update } = useProject();
  const [name, setName] = useState(end.name);
  const same = name.trim() === end.name;
  useUnapplied('port', `Rename ${end.name}`, !same);
  return (
    <Form label={`Rename ${end.name}`} wrong={portNameProblem(project, end, name)} submit="Rename" onDone={onDone} onSubmit={() => { if (!same) update((p) => renamePort(p, end, name)); onDone(same ? undefined : `${end.name} is now ${name.trim()}.`); }}>
      <label className="field"><span>New name of {end.name}</span><input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
    </Form>
  );
}

/** What goes with a port that is wired, before it is removed. */
export function RemovePort({ end, onDone }: { end: Endpoint; onDone: Done }) {
  const { project, update } = useProject();
  const next = useMemo(() => removePort(project, end), [project, end]);
  const changes = useMemo(() => routeChanges(project, next), [project, next]);
  const outcome = useOutcome(project, next);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="callout" role="group" aria-label={`Remove ${end.name}`} style={{ marginTop: 12, fontSize: 13 }} onKeyDown={(e) => { if (e.key === 'Escape') onDone(); }}>
      <h3 ref={heading} tabIndex={-1} style={{ fontSize: 14, marginBottom: 6 }}>Remove {end.name} of {end.device}, which is wired to {end.bus}?</h3>
      <RouteChanges changes={changes} />
      <Findings of={outcome} />
      <div className="row" style={{ marginTop: 8 }}>
        <Editing><button type="button" className="btn primary" onClick={() => { update((p) => removePort(p, end)); onDone(`${end.name} was removed.`); }}>Remove</button></Editing>
        <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
      </div>
    </div>
  );
}
