import { useState } from 'react';
import { takesWords } from '../../lib/descriptions/entry';
import { takesFrames } from '../../lib/descriptions/frameEntry';
import { newExpects, type Expects } from '../../../core/expected/carriers';
import type { InstanceView } from '../../lib/instances/view';
import type { DeviceType, PortType } from '../../../core/model/types';
import { Editing } from '../readOnly/Editing';
import type { Added } from './EntryForm';
import { Field } from './Field';
import { FrameForm } from './FrameForm';
import { WordForm } from './WordForm';

export const canExpect = (port: PortType): boolean => takesWords(port) || takesFrames(port);

/** What the unit expects at a port, in the fields by which a word or a frame that it sends is entered. */
export function ExpectForm({ view, type, revisionId, ports, start, message, onPort, onDescribed, onAdded, onClose }: {
  view: InstanceView; type: DeviceType; revisionId?: string;
  /** Those that receive and take words or frames. */
  ports: PortType[]; start: string; message?: string;
  onPort: (id: string) => void;
  /** Takes a message that is described already in place of a new one. */
  onDescribed: () => void;
  onAdded: (x: Added) => void; onClose: () => void;
}) {
  const [x, setX] = useState<Expects>(newExpects);
  const set = (change: Partial<Expects>) => setX((y) => ({ ...y, ...change }));
  const port = ports.find((p) => p.id === start) ?? ports[0];
  const words = takesWords(port);
  const Form = words ? WordForm : FrameForm;
  return (
    <Form
      key={words ? 'word' : 'frame'} view={view} place={{ type, port, ...(revisionId ? { revisionId } : {}), expects: x }} message={message} onAdded={onAdded} onClose={onClose}
      head={(
        <Editing><div className="entry-fields">
          <Field label="Port">{(about) => <select {...about} value={port.id} onChange={(e) => onPort(e.target.value)}>{ports.map((p) => <option key={p.id} value={p.id}>{p.id}, {p.protocol}</option>)}</select>}</Field>
          <div className="entry-field"><button type="button" className="sig-link" onClick={onDescribed}>Choose a message that is described already</button></div>
        </div></Editing>
      )}
      foot={(problems) => (
        <details open={problems.inputName || problems.minRate || problems.timeout ? true : undefined}>
          <summary>More</summary>
          <Editing>
            <div className="entry-fields">
              <Field label="Name of the need" problem={problems.inputName}>{(about) => <input {...about} placeholder="As the message" value={x.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
              <Field label="Slowest rate it needs (Hz)" problem={problems.minRate}>{(about) => <input {...about} inputMode="decimal" value={x.minRate} onChange={(e) => set({ minRate: e.target.value })} />}</Field>
              <Field label="Times out after (ms)" problem={problems.timeout}>{(about) => <input {...about} inputMode="decimal" value={x.timeout} onChange={(e) => set({ timeout: e.target.value })} />}</Field>
            </div>
            <label className="inst-tick"><input type="checkbox" checked={x.required} onChange={(e) => set({ required: e.target.checked })} /><span>Required</span></label>
            <p className="muted">Required is the usual choice. Take the tick away only if the unit works without it.</p>
            {!words && <label className="inst-tick"><input type="checkbox" checked={x.strapped} onChange={(e) => set({ strapped: e.target.checked })} /><span>ID set on each unit</span></label>}
            <p className="muted">The step of a signal that is enough for this unit: under Edit, once the need is there.</p>
          </Editing>
        </details>
      )}
    />
  );
}
