import { useMemo } from 'react';
import { busLoad } from '../../lib/busLoad';
import { calledIn, membersOf } from '../../lib/instances/families';
import { endpointsOf, rateText } from '../../lib/ports';
import { findingsOf } from '../../lib/recordFindings';
import { Go, select } from '../../lib/router';
import { busScreen, devicesOn, list, messageById, plural, publishersOf, realizationsOn } from '../../lib/routing';
import { busOf } from '../../lib/lookup';
import { useInstances } from '../../model/instances';
import { useProject } from '../../model/store';
import { Findings } from './Findings';
import type { InspectorProps } from './Inspector';
import { Facts, Gone, Mark, More, Section } from './parts';

const about = findingsOf('bus');

/** A bus or link, looked at beside the drawing. Its settings are edited on its own page. */
export function BusInspector({ id }: InspectorProps) {
  const { project: p } = useProject();
  const members = membersOf(useInstances().design);
  const b = busOf(p, id);
  const load = useMemo(() => b && busLoad(p, b), [p, b]);
  if (!b) return <Gone id={id} what="bus" onClear={() => select(undefined)} />;
  const devices = devicesOn(p, b.name);
  const discretes = p.discreteLinks.find((l) => l.bus === b.name)?.discretes ?? [];
  const messages = [...new Set(realizationsOn(p, b.name).map((r) => r.messageId))].flatMap((m) => messageById(p, m) ?? []);
  return (
    <>
      <div>
        <h2 tabIndex={-1}>{b.name}</h2>
        <p>{b.kind}{b.draft && <span className="warn"> · Draft</span>}</p>
        <p><Go to={busScreen(p, b.name)} param={b.name}>Open the page of {b.name}</Go></p>
      </div>
      <Section title="Bus">
        <Facts of={[
          { label: 'Permanent ID', value: <span className="mono">{b.id}</span> },
          { label: 'Protocol', value: b.protocol },
          { label: 'Bit rate', value: b.bitRate && rateText(b.bitRate), optional: !messages.length },
          ...(messages.length && load ? [{ label: 'Load', value: load.unassessed ? undefined : <span className={load.over ? 'error' : undefined}>{load.text} of {load.ceilingPct}%</span>, absent: load.unassessed, mark: <Mark kind="computed" title="Worked out from the frames on the bus" />, below: load.understated && <span className="warn">Only part of it: {load.understated}.</span> }] : []),
        ]} />
      </Section>
      <Section title="Devices" note={plural(devices.length, 'device')}>
        {!devices.length && <p className="warn">No device is attached.</p>}
        <More label={`Devices on ${b.name}`} of={devices.map((d) => <li key={d.id}><Go to="devices" param={d.id}>{d.id}</Go> <span className="muted">{endpointsOf(p, d).filter((e) => e.bus === b.name).map((e) => e.name).join(', ')}</span></li>)} />
      </Section>
      {discretes.length > 0
        ? <Section title="Discretes" note={plural(discretes.length, 'discrete')}><More label={`Discretes on ${b.name}`} of={discretes.map((d) => <li key={d.id}><Go to="discretes" param={d.id}>{d.name}</Go></li>)} /></Section>
        : (
          <Section title="Messages" note={plural(messages.length, 'message')}>
            {!messages.length && <p className="muted">Nothing is assigned to it.</p>}
            <More label={`Messages on ${b.name}`} of={messages.map((m) => <li key={m.id}><Go to="messages" param={m.id}>{calledIn(members, m)}</Go> {!members.get(m.id)?.publisher && <span className="muted">from {list(publishersOf(p, m)) || 'nobody'}</span>}</li>)} />
          </Section>
        )}
      <Findings id={b.name} what="bus" of={about} />
    </>
  );
}
