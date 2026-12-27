import { useState } from 'react';
import { alsoOnIt, portFacts } from '../../../core/newPort';
import type { PortType, Project } from '../../../core/model/types';
import { Pick, Text } from './fields';

/** A port that the draft adds to the hardware of an LRU, in one line. It is right as it is for most, so its name and direction are behind Change. */
export function NewPortLine({ project, device, typeId, port, bus, field, problem, also = '', directions = ['Receive', 'Transmit', 'Bidirectional'], onChange, onTakeBack }: {
  project: Project; device: string; typeId: string; port: PortType; bus: string;
  field: string; problem?: string; /** What else changes with it. */ also?: string; /** Those that make sense for what it is wanted for. */ directions?: string[]; onChange: (part: Partial<PortType>) => void; onTakeBack: () => void;
}) {
  const [open, setOpen] = useState(false);
  const problems = problem ? [{ field, text: problem }] : [];
  const others = alsoOnIt(project, typeId, device);
  return (
    <div className="stack" style={{ gap: 6 }} role="group" aria-label={`New port of ${device} for ${bus}`}>
      <p>New port <strong>{port.id}</strong> on {bus}: {portFacts(port)}. {[others, also].filter(Boolean).join(' ')}</p>
      <div className="row">
        <button type="button" className="sig-link" aria-expanded={open || !!problem} aria-label={`Change ${port.id} of ${device}`} onClick={() => setOpen(!open)}>Change</button>
        <button type="button" className="sig-link" aria-label={`Take back ${port.id} of ${device}`} onClick={onTakeBack}>Take back</button>
      </div>
      {(open || problem) && (
        <div className="as-form">
          <Text field={field} label="Port name" value={port.id} problems={problems} onChange={(id) => onChange({ id })} />
          <Pick field={`${field}-direction`} label="Direction" value={port.direction ?? ''} problems={[]} onChange={(x) => onChange({ direction: x as PortType['direction'] })}>
            {directions.map((x) => <option key={x}>{x}</option>)}
          </Pick>
        </div>
      )}
    </div>
  );
}
