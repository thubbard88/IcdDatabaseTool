import { useMemo, useState } from 'react';
import { closestTo } from '../../../core/closest';
import type { InterfaceInput } from '../../../core/instances/types';
import type { ComeBack } from '../../lib/router';
import { list } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import { WireTable } from './WireTable';

/** Under a need that no LRU fits: who comes nearest, how much differs, and the table that shows it. */
export function Closest({ project, device, input, not, known, back }: { project: Project; device: string; input: InterfaceInput; /** Its source now. */ not?: string; /** Senders that fit are named already. */ known?: boolean; back: ComeBack }) {
  const near = useMemo(() => closestTo(project, device, input, not), [project, device, input, not]);
  const [open, setOpen] = useState<string>();
  if (!near.length) return known ? null : <p className="muted">No {not === undefined ? '' : 'other '}LRU sends any signal of what it accepts.</p>;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <p>{near.length === 1 ? 'The closest sender:' : 'The closest senders:'}</p>
      <ul className="as-list">
        {near.map((x) => (
          <li key={x.messageId}>
            <div className="row">
              <span>{list(x.senders)} {x.senders.length === 1 ? 'sends' : 'send'} {x.message}{x.wire.bus && ` on ${x.wire.bus}`}: {x.what}.{x.port && ` ${x.port}`}</span>
              <button type="button" className="btn" aria-expanded={open === x.messageId} aria-label={`${open === x.messageId ? 'Hide' : 'Show'} differences: ${list(x.senders)}, ${x.message}`} onClick={() => setOpen(open === x.messageId ? undefined : x.messageId)}>{open === x.messageId ? 'Hide differences' : 'Show differences'}</button>
            </div>
            {open === x.messageId && <WireTable project={project} wire={x.wire} what={`${x.message} from ${list(x.senders)} for ${input.name}`} back={back} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
