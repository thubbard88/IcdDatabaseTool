import { useMemo } from 'react';
import { replacedWhat } from '../../lib/bindings/replacedNames';
import { plural } from '../../lib/routing';
import type { Project } from '../../model/types';

const Lines = ({ of }: { of: string[] }) => <ul className="edit-list">{of.map((x) => <li key={x}>{x}</li>)}</ul>;
/** More than this are folded, so that the button below stays in sight. */
const SHOWN = 12;
const Names = ({ of, said }: { of: string[]; said: string }) => (of.length > SHOWN ? <details><summary>{said}</summary><Lines of={of} /></details> : <><p>{said}</p><Lines of={of} /></>);

/** Before signals are replaced: what goes to the new ones, and what does not. `names` leaves out what the form lists itself. */
export function ReplacedNames({ before, after, names: only }: { before: Project; after: Project; names?: boolean }) {
  const x = useMemo(() => replacedWhat(before, after), [before, after]);
  const lines = only ? [] : [
    ...(x.messages.length ? [`${plural(x.messages.length, 'message')}: ${x.messages.join(', ')}`] : []),
    ...(x.receivers.length ? [`${plural(x.receivers.length, 'receiver')}: ${x.receivers.join(', ')}`] : []),
    ...(x.requirements.length ? [`${plural(x.requirements.length, 'requirement')}: ${x.requirements.join(', ')}`] : []),
  ];
  const left = x.left;
  if (!lines.length && !x.names.length && !left.length) return null;
  return (
    <div className="stack" role="group" aria-label="What goes to the new signal">
      {(lines.length > 0 || x.names.length > 0) && <div>
        <h3>Goes to the new signal</h3>
        {lines.length > 0 && <Lines of={lines} />}
        {x.names.length > 0 && <Names of={x.names} said={`${plural(x.names.length, 'name')} in software and recorders`} />}
      </div>}
      {left.length > 0 && <div><h3 className="warn">Does not go along</h3><Names of={left} said={left.length === 1 ? '1 thing' : `${left.length} things`} /></div>}
    </div>
  );
}
