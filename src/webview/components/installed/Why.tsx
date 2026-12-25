import { Fragment } from 'react';
import type { Reason } from '../../lib/eligibility';
import { carriesChannels } from '../../lib/protocols';
import { Go, type ComeBack } from '../../lib/router';
import type { Project } from '../../model/types';

/**
 * Why something is not available, as lib/eligibility.ts says it, each with the way to the repair. The way back is to the
 * row it was followed from. `bus` is that of the path, and `what` tells links of the same name apart.
 */
export function Why({ project, reasons, bus, what, back }: { project: Project; reasons: Reason[]; bus?: string; what: string; back: ComeBack }) {
  return (
    <ul className="rcv-why">
      {reasons.map((x) => (
        <li key={`${x.kind} ${x.text}`}>
          {x.missing ? x.missing.map((m, i) => (
            <Fragment key={`${m.field} ${m.about} ${i}`}>
              {i > 0 && ', '}
              <Go to={m.at.screen} param={m.at.param} target={m.at.target} comeBack={back} aria-label={`${m.about ? `${m.about} ${m.lacks}` : m.lacks}: mend ${what}`}>{m.about ? `${m.about} ${m.lacks}` : m.lacks}</Go>
            </Fragment>
          )) : <>{x.text} <Mend project={project} reason={x} bus={bus} what={what} back={back} /></>}
        </li>
      ))}
    </ul>
  );
}

function Mend({ project, reason: { kind, at }, bus, what, back }: { project: Project; reason: Reason; bus?: string; what: string; back: ComeBack }) {
  // A message that is on no bus, or that nobody sends, is put right where it is sent, and not on a connection.
  const connect = kind === 'ports' || (kind === 'connection' && at.screen === 'buses');
  const label = connect ? 'Connect ports' : kind === 'revision' ? 'Open it' : at.screen === 'routing' ? 'Open Routing' : 'Put it on a bus';
  const to = connect && (bus ?? (at.screen === 'buses' ? at.param : undefined));
  // An analog link is wired on Analog I/O, which Connections only leads on to.
  const analog = !!to && project.buses.some((b) => b.name === to && carriesChannels(b));
  return <Go to={connect ? (analog ? 'analog' : 'buses') : at.screen} param={connect ? to || undefined : at.param} target={connect ? undefined : at.target} comeBack={back} aria-label={`${label}: ${what}`}>{label}</Go>;
}
