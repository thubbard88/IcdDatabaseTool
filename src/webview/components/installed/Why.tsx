import { Fragment } from 'react';
import { unconnected } from '../../../core/connect';
import type { Reason } from '../../../core/eligibility';
import { carriesChannels } from '../../../core/protocols';
import { WireTable } from './WireTable';
import { Go, type ComeBack } from '../../lib/router';
import type { Target } from '../../../core/places';
import type { Project } from '../../../core/model/types';

/**
 * Why something is not available, as core/eligibility.ts says it, each with the way to the repair. The way back is to the
 * row it was followed from. `bus` is that of the path, and `what` tells links of the same name apart.
 */
export function Why({ project, lru, reasons, bus, what, back }: { project: Project; /** Name of the LRU that is to receive, whose free port a link can name. */ lru?: string; reasons: Reason[]; bus?: string; what: string; back: ComeBack }) {
  return (
    <ul className="rcv-why">
      {reasons.map((x) => (
        <li key={`${x.kind} ${x.text}`}>
          {x.missing ? x.missing.map((m, i) => (
            <Fragment key={`${m.field} ${m.about} ${i}`}>
              {i > 0 && ', '}
              <Go to={m.at.screen} param={m.at.param} target={m.at.target} comeBack={back} aria-label={`${m.about ? `${m.about} ${m.lacks}` : m.lacks}: mend ${what}`}>{m.about ? `${m.about} ${m.lacks}` : m.lacks}</Go>
            </Fragment>
          )) : x.wire ? <>{x.text}<WireTable project={project} wire={x.wire} what={what} back={back} /></> : <>{x.text} <Mend project={project} lru={lru} reason={x} bus={bus} what={what} back={back} /></>}
        </li>
      ))}
    </ul>
  );
}

/** The link that puts one reason right. */
export function Mend({ project, lru, reason: { kind, at }, bus, what, back, tabIndex }: { project: Project; lru?: string; reason: Reason; bus?: string; what: string; back?: ComeBack; tabIndex?: number }) {
  // A message that is on no bus, or that nobody sends, is put right where it is sent, and not on a connection.
  const connect = kind === 'ports' || (kind === 'connection' && at.screen === 'buses');
  const label = connect ? 'Connect ports' : kind === 'revision' ? 'Open it' : at.screen === 'routing' ? 'Open Routing' : 'Put it on a bus';
  const to = connect && (bus ?? (at.screen === 'buses' ? at.param : undefined));
  // An analog link is wired on Analog I/O, which Connections only leads on to.
  const analog = !!to && project.buses.some((b) => b.name === to && carriesChannels(b));
  // Add connection opens with the LRU chosen, and its port where only one of its free ones can be meant.
  const protocol = !analog && to ? project.buses.find((b) => b.name === to)?.protocol : undefined;
  const free = protocol ? unconnected(project).filter((x) => x.device === lru && x.type?.protocol === protocol && x.type.direction !== 'Transmit') : [];
  const join: Target | undefined = free.length ? { show: 'connect', device: lru, ...(free.length === 1 ? { port: free[0].name } : {}) } : undefined;
  return <Go to={connect ? (analog ? 'analog' : 'buses') : at.screen} param={connect ? to || undefined : at.param} target={connect ? join : at.target} comeBack={back} tabIndex={tabIndex} aria-label={`${label}: ${what}`}>{label}</Go>;
}
