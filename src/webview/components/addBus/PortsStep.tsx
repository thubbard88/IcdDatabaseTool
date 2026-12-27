import { useDeferredValue, useMemo, useState } from 'react';
import { addedPorts, changePort, definedElsewhere, deviceOptions, hardwareOf, nameOfBus, sameWire, takeBack, wireField, withNewPort, wireProblems, type DeviceOption, type PortOption } from '../../lib/addBus';
import { defineLruFor } from '../../lib/addLruSession';
import { isFor } from '../../lib/guided';
import type { StagedEdit } from '../../../core/hardware';
import { aPort } from '../../../core/newPort';
import { directionOf, type Endpoint } from '../../../core/ports';
import { rateText } from '../../../core/protocols/read';
import { list, plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { Check } from '../guided/fields';
import { NewPortLine } from '../guided/NewPortLine';
import { StagedPanel } from '../guided/StagedPanel';
import { Panel } from '../ui';
import type { StepProps } from './AddBus';

/** Devices drawn at once. A search finds the others. */
const SHOWN = 40;

/** What a port can do, in one line. What nobody has defined is said. */
export const endFacts = (e: Endpoint) => (!e.type ? 'what it can do is not defined'
  : [e.type.protocol, e.type.variant, directionOf(e) ?? 'direction not defined', e.type.rates?.length ? e.type.rates.map(rateText).join(', ') : 'rates not defined'].filter(Boolean).join(', '));

interface Props extends StepProps {
  /** The project without what the calling draft has staged. */
  seen: Project;
  ready: boolean;
  onSetup: (device: string) => void;
  /** Whether the list of LRUs without a port was opened or closed. Not said: open when there is nothing else. */
  restOpen?: boolean;
  onRest: (open: boolean) => void;
}

export function PortsStep({ base, seen, draft, edit, problems, ready, onSetup, restOpen, onRest }: Props) {
  const { project, opening, source } = useProject();
  const [text, setText] = useState('');
  const search = useDeferredValue(text).trim().toLowerCase();
  const all = useMemo(() => (ready ? deviceOptions(base, draft) : []), [base, draft, ready]);
  const staged = useMemo(() => wireProblems(base, draft).flatMap((x) => (x.field?.startsWith('staged-') ? [{ index: Number(x.field.slice(7)), text: x.text }] : [])), [base, draft]);
  if (!ready) return <p className="callout warn">Mend the settings in step 1 first. Which ports fit rests on them.</p>;
  const added = addedPorts(base, draft);
  const hardware = hardwareOf(base, draft);
  // The line of a new port says what its box would.
  const told = (x: DeviceOption, y: PortOption) => added.some((a) => a.device === x.device.id && a.edit.port.id === y.wire.port);
  const options = all.map((x) => ({ ...x, ports: x.ports.filter((y) => !told(x, y)) }));
  const found = search ? options.filter((x) => [x.device.id, x.device.title, x.device.uid ?? ''].some((y) => y.toLowerCase().includes(search))) : options;
  const fit = found.filter((x) => x.ports.length);
  // What is chosen is never hidden by the length of the list.
  const drawn = [...fit.filter((x) => x.ports.some((y) => y.chosen)), ...fit.filter((x) => !x.ports.some((y) => y.chosen))].slice(0, Math.max(SHOWN, fit.filter((x) => x.ports.some((y) => y.chosen)).length));
  const order = new Set(drawn);
  const rest = found.filter((x) => !x.ports.length && !added.some((a) => a.device === x.device.id));
  const bus = nameOfBus(draft);
  const toggle = (x: PortOption, on: boolean) => edit((d) => ({ ...d, wires: on ? [...d.wires, x.wire] : d.wires.filter((w) => !sameWire(w, x.wire)) }));
  const nested = isFor('add-bus', 'add-lru');
  const listed: StagedEdit[] = draft.staged.filter((e) => e.kind !== 'port');
  const setupOf = (x: DeviceOption) => {
    const why = definedElsewhere(base, seen, x.device);
    return why ? <p className="as-hint">{why}</p> : <div className="row">{x.device.typeId && <button type="button" className="btn" aria-label={`Add ${aPort(draft.protocol)} for ${bus} to ${x.device.id}`} onClick={() => edit((d) => withNewPort(base, d, x.device.id))}>Add {aPort(draft.protocol)}</button>}<button type="button" className="btn" onClick={() => onSetup(x.device.id)}>Open the ports of {x.device.id}</button></div>;
  };
  const ruledOut = (x: DeviceOption) => x.ruledOut.length > 0 && <ul className="as-list">{x.ruledOut.map((y) => <li key={y.wire.port}>{y.why}</li>)}</ul>;
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title={`Ports for ${bus}`} note={<span aria-live="polite">{plural(draft.wires.length, 'port')} chosen</span>}>
          {options.length > 8 && <label className="field" style={{ marginBottom: 12 }}><span>Find an LRU</span><input type="search" value={text} placeholder="Name, title or ID" onChange={(e) => setText(e.target.value)} /></label>}
          {added.map(({ edit: e, device, problem }) => (
            <div key={draft.staged.indexOf(e)} style={{ marginBottom: 14 }}>
              <div className="as-route-head"><h3>{device}</h3><span className="muted">{seen.devices.find((x) => x.id === device)?.title}</span></div>
              <NewPortLine
                project={hardware} device={device} typeId={e.typeId} port={e.port} bus={bus} field={`port-${draft.staged.indexOf(e)}`} problem={problem}
                onChange={(part) => edit((d) => changePort(base, d, e, part))} onTakeBack={() => edit((d) => takeBack(base, d, d.staged.indexOf(e)))}
              />
            </div>
          ))}
          {fit.filter((x) => order.has(x)).map((x) => (
            <fieldset key={x.device.id} className="as-route">
              <legend className="sr-only">{x.device.id}</legend>
              <div className="as-route-head" aria-hidden="true"><h3>{x.device.id}</h3><span className="muted">{x.device.title}</span></div>
              {x.ports.map((y) => (
                <div key={y.wire.port}>
                  <Check field={wireField(y.wire)} problems={problems} checked={y.chosen} onChange={(on) => toggle(y, on)}><strong>{y.end.name}</strong>: {endFacts(y.end)}</Check>
                  {y.chosen && y.why && !problems.some((q) => q.field === wireField(y.wire)) && <p className="as-error">{y.why}</p>}
                  {y.chosen && y.open.length > 0 && <p className="warn">Not confirmed: {list(y.open)} of {y.end.name} not defined.</p>}
                </div>
              ))}
              {x.ruledOut.length > 0 && <details><summary>{plural(x.ruledOut.length, 'port')} ruled out</summary>{ruledOut(x)}</details>}
            </fieldset>
          ))}
          {!fit.length && <p className="muted">{search ? 'No LRU with a port that fits matches the search.' : `No LRU has a free port that fits ${bus}.`}</p>}
          {fit.length > drawn.length && <p className="as-hint as-gap">{fit.length - drawn.length} more LRUs have a port that fits. Search for one by name.</p>}
          {rest.length > 0 && (
            <details className="as-gap" open={restOpen ?? (!fit.length && !search)} onToggle={(e) => { const open = e.currentTarget.open; if (open !== (restOpen ?? (!fit.length && !search))) onRest(open); }}>
              <summary>{plural(rest.length, 'LRU')} without a free port that fits</summary>
              {rest.slice(0, SHOWN).map((x) => (
                <section key={x.device.id} className="as-route as-gap" aria-label={`Ports of ${x.device.id}`}>
                  <div className="as-route-head"><h3>{x.device.id}</h3><span className="muted">{x.device.title}</span></div>
                  {ruledOut(x)}
                  {x.unknown && <p className="muted">{x.unknown}</p>}
                  {setupOf(x)}
                </section>
              ))}
              {rest.length > SHOWN && <p className="as-hint as-gap">{rest.length - SHOWN} more. Search for one by name.</p>}
            </details>
          )}
        </Panel>
      </div>
      <aside className="as-side" aria-label="Missing hardware">
        <Panel title="Hardware that is missing">
          {nested ? <p style={{ fontSize: 13 }}>This bus is for an LRU you are adding. Finish that one before you add another.</p> : <>
            <p style={{ fontSize: 13 }}>Define an LRU that is not in the project. You come back here with it, and both are applied together.</p>
            <div className="as-gap"><button type="button" className="btn" onClick={() => defineLruFor('add-bus', project, { opening, folder: source.folder }, '')}>Add an LRU for this bus</button></div>
          </>}
        </Panel>
        {(listed.length > 0 || !added.length) && <StagedPanel hardware={hardwareOf(base, draft)} staged={listed} problems={staged.map((x) => ({ ...x, index: listed.indexOf(draft.staged[x.index]) }))} onRemove={(i) => edit((d) => takeBack(base, d, d.staged.indexOf(listed[i])))} />}
      </aside>
    </div>
  );
}
