import { useMemo } from 'react';
import { busLoad } from '../../../core/busLoad';
import { endpointsOf, rateText } from '../../../core/ports';
import { findingsOf } from '../../lib/recordFindings';
import { Go, select } from '../../lib/router';
import { sendersOf } from '../../../core/connections';
import { busScreen, devicesOn, list, messageById, plural, realizationsOn } from '../../../core/routing';
import { busOf } from '../../../core/lookup';
import { useProject } from '../../model/store';
import { calledWithSource, publishedBy } from '../../../core/sources';
import { Findings } from './Findings';
import type { InspectorProps } from './Inspector';
import { Facts, Gone, Mark, More, Section } from './parts';

const about = findingsOf('bus');

/** A bus or link, looked at beside the drawing. Its settings are edited on its own page. */
export function BusInspector({ id }: InspectorProps) {
  const { project: p } = useProject();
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
        <p>{b.kind}{b.draft && <span className="warn"> · Provisional</span>}</p>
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
      <Section title="LRUs" note={plural(devices.length, 'LRU')}>
        {!devices.length && <p className="warn">No LRU is attached.</p>}
        <More label={`LRUs on ${b.name}`} of={devices.map((d) => <li key={d.id}><Go to="devices" param={d.id}>{d.id}</Go> <span className="muted">{endpointsOf(p, d).filter((e) => e.bus === b.name).map((e) => e.name).join(', ')}</span></li>)} />
      </Section>
      {discretes.length > 0
        ? <Section title="Discretes" note={plural(discretes.length, 'discrete')}><More label={`Discretes on ${b.name}`} of={discretes.map((d) => <li key={d.id}><Go to="discretes" param={d.id}>{d.name}</Go></li>)} /></Section>
        : (
          <Section title="Messages" note={plural(messages.length, 'message')}>
            {!messages.length && <p className="muted">Nothing is assigned to it.</p>}
            <More label={`Messages on ${b.name}`} of={messages.map((m) => <li key={m.id}><Go to="messages" param={m.id}>{calledWithSource(p, m)}</Go> {!publishedBy(p, m) && <span className="muted">from {list([...new Set(realizationsOn(p, b.name).filter((r) => r.messageId === m.id).flatMap((r) => sendersOf(p, r)))]) || 'nobody'}</span>}</li>)} />
          </Section>
        )}
      <Findings id={b.name} what="bus" of={about} />
    </>
  );
}
