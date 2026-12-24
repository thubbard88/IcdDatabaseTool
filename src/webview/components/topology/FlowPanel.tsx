import { memo, type Ref } from 'react';
import { calledIn, membersOf, type Members } from '../../lib/instances/families';
import { flowsWith, isOpen, whyOpen, type Flow } from '../../lib/flows';
import { Go, select } from '../../lib/router';
import { busScreen, deviceById, list, plural } from '../../lib/routing';
import type { Project } from '../../model/types';
import { rowProps, useRows } from '../inspector/rows';
import { StatusBadge } from '../interfaces/RouteChanges';
import { Panel } from '../ui';

const idOf = (p: Project, name: string) => deviceById(p, name)?.uid ?? name;

/** Memoized, so that a choice draws only the rows it changes. */
const Row = memo(function Row({ project: p, flow: f, all, members, place, marked, tab }: { project: Project; members: Members; flow: Flow; all: Flow[]; place: string; marked: boolean; tab: boolean }) {
  const why = isOpen(f) ? whyOpen(p, f) : undefined;
  const others = why ? flowsWith(all).get(f.message.id)!.filter((x) => !isOpen(x) && x.receiver === f.receiver).map((x) => x.publisher) : [];
  return (
    <tr {...rowProps(f.message.id, place, marked, tab)}>
      <th scope="row"><Go to="messages" param={f.message.id}>{f.message.name}</Go></th>
      <td>{f.publisher}</td>
      <td>{f.receiver}</td>
      <td>
        {why ? <><StatusBadge status={why.status} /> <span className="secondary">{why.text}</span></> : (
          <><span className="ok">Delivered</span> on {f.buses.map((bus, i) => <span key={bus}>{i ? ', ' : ''}<Go to={busScreen(p, bus)} param={bus}>{bus}</Go></span>)}</>
        )}
        {others.length > 0 && <div className="muted">{f.receiver} already gets it from {list(others)}.</div>}
      </td>
      <td>
        <Go to="routing" param={f.message.id} target={{ publisher: f.publisher, receiver: f.receiver }} aria-label={`${calledIn(members, f.message)} at ${f.receiver} on Routing`}>Routing</Go>
        {why && <div className="muted">Ports of <Go to="devices" param={f.publisher} aria-label={`Ports of ${f.publisher}`}>{f.publisher}</Go>, <Go to="devices" param={f.receiver} aria-label={`Ports of ${f.receiver}`}>{f.receiver}</Go></div>}
      </td>
    </tr>
  );
});

/** Each flow with what stands in its way, the cell it comes from and where it gets wired. */
export function FlowPanel({ project: p, title, flows, all, empty, marked, members = membersOf(undefined), headingRef, onSelect, onAll }: {
  project: Project;
  members?: Members;
  title: string;
  flows: Flow[];
  /** Every flow, to tell whether another publisher reaches the same subscriber. */
  all: Flow[];
  empty: string;
  marked?: (f: Flow) => boolean;
  headingRef?: Ref<HTMLSpanElement>;
  /** Shows the properties of a route. */
  onSelect: (f: Flow) => void;
  /** Given when only some flows are listed. */
  onAll?: () => void;
}) {
  const placeOf = (f: Flow) => `${f.message.id}/${idOf(p, f.publisher)}/${idOf(p, f.receiver)}`;
  const { list: picks, tab } = useRows({
    // The page is about the drawing, so a link does not go past it to a row down here.
    screen: 'topology', places: flows.map((f) => [placeOf(f), f.message.id] as const),
    onSelect: (_, place) => { const f = flows.find((x) => placeOf(x) === place); if (f) onSelect(f); else select(undefined); },
  });
  return (
    <Panel
      title={<span ref={headingRef} tabIndex={-1}>{title}</span>}
      note={flows.length ? plural(flows.filter(isOpen).length, 'route') + ' not delivered' : undefined}
      actions={onAll && <button type="button" className="btn" onClick={onAll}>List every route not delivered</button>}
    >
      {!flows.length ? <p className="secondary" style={{ fontSize: 13 }}>{empty}</p> : (
        <div className="scroll-x" role="region" aria-label={title} tabIndex={0}>
          <table className="t" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th scope="col">Message</th><th scope="col">From</th><th scope="col">To</th><th scope="col" style={{ width: '38%' }}>Delivery</th><th scope="col">Open</th>
              </tr>
            </thead>
            <tbody {...picks}>
              {flows.map((f) => { const place = placeOf(f); return <Row key={place} project={p} flow={f} members={members} all={all} place={place} marked={!!marked?.(f)} tab={place === tab} />; })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
