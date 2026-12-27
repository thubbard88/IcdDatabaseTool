import { useState, type FormEvent } from 'react';
import { quickTitle } from '../../lib/addWords';
import { busNameProblem, suggestBusName } from '../../../core/busEdit';
import { busProtocols } from '../../../core/protocols';
import type { Project } from '../../../core/model/types';
import { Editing } from '../readOnly/Editing';
import { Panel } from '../ui';
import { useChanged, useUnapplied } from '../Unapplied';

/** A bus or link from its protocol and name alone. */
export function QuickBus({ project, first, onNewType, onCreate, onCancel }: { project: Project; first?: string; onNewType: () => void; onCreate: (name: string, protocol: string) => void; onCancel: () => void }) {
  const [protocol, setProtocol] = useState(first !== undefined && busProtocols().includes(first) ? first : busProtocols()[0]);
  const [name, setName] = useState(() => suggestBusName(project, protocol));
  const [touched, setTouched] = useState(false);
  const choose = (next: string) => {
    // Follow the protocol with the suggested name unless the user has typed their own.
    if (!touched || name === suggestBusName(project, protocol)) setName(suggestBusName(project, next));
    setProtocol(next);
  };
  // A type made while the form is open is chosen in it, and what was typed stays.
  const [seen, setSeen] = useState(first);
  if (first !== seen) {
    setSeen(first);
    if (first !== undefined && busProtocols().includes(first)) choose(first);
  }
  useUnapplied('bus', quickTitle('a bus'), useChanged([protocol, name]));
  const problem = busNameProblem(project, name);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!problem) onCreate(name, protocol);
  };
  return (
    <Panel title={quickTitle('a bus')}>
      <form onSubmit={submit} className="row" style={{ alignItems: 'flex-end', gap: '12px 16px' }} noValidate>
        <Editing><label className="field">
          <span>Protocol</span>
          <select
            value={protocol}
            onChange={(e) => choose(e.target.value)}
          >
            {busProtocols().map((x) => <option key={x}>{x}</option>)}
          </select>
        </label>
        <label className="field" style={{ flex: '0 1 220px' }}>
          <span>Name</span>
          <input value={name} onChange={(e) => { setName(e.target.value); setTouched(true); }} aria-invalid={touched && !!problem} aria-describedby="add-bus-help" autoFocus />
        </label>
        <button type="button" className="btn" onClick={onNewType}>New bus type</button>
        <button type="submit" className="btn primary">Create bus</button></Editing>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </form>
      <p id="add-bus-help" className={touched && problem ? 'error' : 'muted'} role={touched && problem ? 'alert' : undefined} style={{ marginTop: 10, fontSize: 13 }}>
        {touched && problem ? problem : 'It starts as provisional, with the usual settings for its protocol, which you can change below. Discrete links are added on the Discretes screen, and analog links on Analog I/O.'}
      </p>
    </Panel>
  );
}
