import type { MessagePick } from '../../lib/descriptions/entry';
import { waitingOf, type Place } from '../../../core/descriptions/waiting';
import { NEW_SUBSYSTEM } from '../../../core/editMessage';
import { carriersOf } from '../../../core/expected/carriers';
import { definitionRevision } from '../../../core/instances/values';
import type { InstanceDesign } from '../../../core/instances/types';
import type { InstanceView } from '../../lib/instances/view';
import type { Problems } from '../../../core/newSignal';
import { Editing } from '../readOnly/Editing';
import { Field } from './Field';

/** The message that a word or frame belongs to: one that the description sends or expects, or a new one with its name and subsystem. */
export function MessageFields({ view: { design: d, project }, place, pick, problems, onChange, onlyNew }: {
  view: InstanceView; place: Place; pick: MessagePick; problems: Problems; onChange: (x: MessagePick) => void;
  /** Where the entry always makes a new message, there is none to choose. */
  onlyNew?: boolean;
}) {
  const outputs = carriersOf(d, place);
  const set = (change: Partial<MessagePick>) => onChange({ ...pick, ...change });
  return (
    <Editing><div className="entry-fields">
      {!onlyNew && <Field label="Message it belongs to" problem={problems.message}>
        {(x) => (
          <select {...x} value={pick.output} onChange={(e) => set({ output: e.target.value })}>
            <option value="">New message</option>
            {outputs.map((o) => <option key={o.id} value={o.id}>{definitionRevision(d, o.definition)?.name ?? o.definition}</option>)}
            <Waiting design={d} />
          </select>
        )}
      </Field>}
      {!pick.output && <>
        <Field label="Name of the new message" problem={problems.messageName}>{(x) => <input {...x} value={pick.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
        {project.subsystems.length > 0 && (
          <Field label="Subsystem" problem={problems.subsystem}>
            {(x) => (
              <select {...x} value={pick.subsystem} onChange={(e) => set({ subsystem: e.target.value })}>
                <option value="">Choose a subsystem</option>
                {project.subsystems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                <option value={NEW_SUBSYSTEM}>New subsystem</option>
              </select>
            )}
          </Field>
        )}
        {pick.subsystem === NEW_SUBSYSTEM && <Field label="Name of the new subsystem" problem={problems.newSubsystem}>{(x) => <input {...x} value={pick.newSubsystem} onChange={(e) => set({ newSubsystem: e.target.value })} />}</Field>}
      </>}
    </div></Editing>
  );
}

/** The messages that no LRU sends yet, such as those of a supplier's sheet: the description takes the one that is chosen. */
export function Waiting({ design }: { design: InstanceDesign }) {
  const waiting = waitingOf(design);
  return waiting.length ? <optgroup label="Nobody sends it yet">{waiting.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</optgroup> : null;
}
