import { useState } from 'react';
import { valueOf } from '../../lib/bindings/bound';
import { choiceName } from '../../lib/bindings/configurations';
import { placesOf } from '../../lib/bindings/places';
import type { Delivery, Resolved } from '../../lib/bindings/resolve';
import { carriersOf, routeTo } from '../../lib/bindings/resolve/routes';
import { rowText, type ValueRow } from '../../lib/bindings/rows';
import { sentBy } from '../../lib/connections';
import { useNarrow } from '../../lib/panel';
import { Go } from '../../lib/router';
import type { Configuration, Device, Project } from '../../model/types';
import { Panel } from '../ui';
import { ObserverBranches } from './ObserverBranches';

/**
 * How the selected value goes in the chosen configuration: publisher, bus and frame, receiver, each with what it runs
 * as. All of it is read from the resolver's result and the route it is about.
 */
export function ConnectionPreview({ project: p, resolved, configuration, row }: { project: Project; resolved?: Resolved; configuration?: Configuration; row?: ValueRow }) {
  const narrow = useNarrow();
  return (
    <Panel title="Connection preview" note={configuration && <span>{configuration.name}</span>}>
      <details key={String(narrow)} open={!narrow}>
        <summary>{row ? rowText(row) : 'No value selected'}</summary>
        {!resolved ? <p className="muted">Choose or make a configuration.</p>
          : !row ? <p className="muted">Select a value to see how it is connected.</p>
            : <><Chain project={p} resolved={resolved} row={row} /><ObserverBranches project={p} resolved={resolved} row={row} /></>}
      </details>
    </Panel>
  );
}

interface Step { delivery: Delivery; publisher?: Device }

/** Each delivery of this value: for one that is sent, to every receiver; for one that is received, by every path. */
function stepsOf(p: Project, resolved: Resolved, row: ValueRow): Step[] {
  const value = valueOf(p, row);
  const own = p.devices.find((d) => d.id === row.device);
  if (row.role === 'Sends' && (!own || isOff(resolved, own))) return [];
  return row.messages.flatMap((m) => {
    const route = row.role === 'Receives' ? routeTo(p, m.id, row.device) : undefined;
    const realizations = row.role === 'Sends' ? sentBy(p, m.id, row.device) : route?.paths.map((x) => x.realization) ?? [];
    return resolved.deliveries
      // Only a frame or channel that carries the value is a path, not the others of its message.
      .filter((d) => (row.role === 'Sends' ? !d.publisher || d.publisher === uid(own!) : d.subscription === value.subscriptionId)
        && realizations.some((r) => r.id === d.transmission && carriersOf(p, r).some((c) => c.id === d.frame && c.signals.includes(row.signal.id))))
      .map((delivery) => ({ delivery, publisher: row.role === 'Sends' ? own : p.devices.find((d) => uid(d) === delivery.publisher) ?? sourceOfValue(p, resolved, row) }));
  });
}

const uid = (d: Device) => d.uid ?? d.id;
const isOff = (resolved: Resolved, d: Device) => resolved.lrus.find((l) => l.id === uid(d))?.runs === 'off';

/** Who a value comes from where nothing delivers it: the first publisher that is on, or with all of them off, the first. */
function sourceOfValue(p: Project, resolved: Resolved, row: ValueRow): Device | undefined {
  const named = (routeTo(p, row.messages[0].id, row.device)?.sources ?? []).flatMap((name) => p.devices.find((d) => d.id === name) ?? []);
  return named.find((d) => !isOff(resolved, d)) ?? named[0];
}

function Chain({ project: p, resolved, row }: { project: Project; resolved: Resolved; row: ValueRow }) {
  const [picked, setPicked] = useState(0);
  const steps = stepsOf(p, resolved, row);
  const at = Math.min(picked, Math.max(steps.length - 1, 0));
  const step: Step | undefined = steps[at];
  const own = p.devices.find((d) => d.id === row.device);
  // Where nothing is delivered, the two ends as far as Routing names them.
  const publisher = step ? step.publisher : row.role === 'Sends' ? own : sourceOfValue(p, resolved, row);
  const receiver = step ? p.devices.find((d) => uid(d) === step.delivery.lru) : row.role === 'Receives' ? own : undefined;
  const bus = (id: string) => p.buses.find((b) => b.id === id)?.name ?? id;

  const runs = (d: Device) => {
    const lru = resolved.lrus.find((l) => l.id === uid(d));
    return !lru ? '' : lru.runs === 'software' ? choiceName(p, lru.target!) : lru.runs;
  };
  const end = (role: 'Publisher' | 'Receiver', d: Device | undefined, subscription: string | undefined, ports: string[], port?: string) => {
    if (!d) return <Node title={role} main="Nobody" />;
    const as = runs(d);
    const software = as !== 'hardware' && as !== 'off';
    const path = resolved.variables.find((v) => v.lru === uid(d) && v.signal === row.signal.id && v.subscription === subscription && (!step || (v.frame === step.delivery.frame && v.port === port)))?.path;
    const named = ports.map((id) => d.ports.find((x) => x.id === id)?.name ?? id).join(', ');
    return (
      <Node
        title={`${role} · ${as}`}
        main={software ? path ?? 'Not bound' : [d.id, named].filter(Boolean).join(' · ')}
        sub={software ? d.id : undefined}
        mono={software && path !== undefined}
      />
    );
  };

  const place = step && placesOf(p, row).find((x) => x.realization.id === step.delivery.transmission
    && (x.frame?.id ?? x.realization.channels?.find((c) => c.signalId === row.signal.id)?.id) === step.delivery.frame);
  // Where the publisher is wired: where its frame leaves in software, and for real hardware the ports it sends at.
  const from = !step || !publisher ? [] : resolved.frames.find((f) => f.lru === uid(publisher) && f.frame === step.delivery.frame)?.ports
    ?? resolved.external.filter((e) => e.lru === uid(publisher) && e.direction === 'sends' && e.frames.includes(step.delivery.frame)).map((e) => e.port);

  return (
    <div className="stack">
      {steps.length > 1 && (
        <label className="row">Path {at + 1} of {steps.length}
          <select aria-label="Path" value={at} onChange={(e) => setPicked(Number(e.target.value))}>
            {steps.map((s, i) => (
              <option key={i} value={i}>{[p.devices.find((d) => uid(d) === s.delivery.lru)?.id, bus(s.delivery.bus), s.delivery.frame].filter(Boolean).join(' · ')}</option>
            ))}
          </select>
        </label>
      )}
      <div className="bd-chain">
        {end('Publisher', publisher, undefined, from)}
        <span className="bd-arrow" aria-hidden="true">→</span>
        {step
          ? <Node title={`${bus(step.delivery.bus)} · ${step.delivery.frame}`} main={[place?.label, place?.rateHz === undefined ? undefined : `${place.rateHz} Hz`].filter(Boolean).join(' · ') || (step.delivery.channel ? 'Analog channel' : 'Frame')} />
          : <Node title="Not delivered" main="No frame reaches a receiver that is on" />}
        <span className="bd-arrow" aria-hidden="true">→</span>
        {receiver ? end('Receiver', receiver, step?.delivery.subscription ?? valueOf(p, row).subscriptionId, step ? [step.delivery.port] : [], step?.delivery.port) : <Node title="Receiver" main="Nobody who is on" />}
      </div>
      <div><Go to="routing" param={row.messages[0].id}>View routing</Go></div>
    </div>
  );
}

function Node({ title, main, sub, mono }: { title: string; main: string; sub?: string; mono?: boolean }) {
  return (
    <div className="bd-node">
      <div className="bd-node-title">{title}</div>
      <div className={mono ? 'mono' : undefined}>{main}</div>
      {sub && <div className="bd-detail">{sub}</div>}
    </div>
  );
}
