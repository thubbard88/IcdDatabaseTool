import { at, extras, inputSlotsOf, likeness, messageField, NONE, notReading, OWN, publishedBy, readBy, readField, slotsOf, without } from '../../lib/combine';
import { definitionRevision, deviceName, messageLabel, messageOf } from '../../../core/instances/values';
import type { PublishedMessage } from '../../../core/instances/types';
import { list } from '../../../core/routing';
import { Pick } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './Combine';

export function MessagesStep({ d, draft, edit, problems }: StepProps) {
  const [slots, inputs] = [slotsOf(d, draft), inputSlotsOf(d, draft)];
  const model = deviceName(d, draft.model);
  const nameOf = (m: PublishedMessage) => definitionRevision(d, m.definition)?.name ?? m.id;
  const names = (ids: string[]) => list(ids.map((id) => deviceName(d, id)));
  const lacking = slots.flatMap((s) => { const ids = without(draft, s.key); return ids.length ? [`${names(ids)} ${ids.length === 1 ? 'has' : 'have'} no ${s.name}`] : []; });
  const more = draft.others.filter((id) => extras(d, draft, id).length);
  return (
    <div className="as-body">
      {draft.others.map((id) => {
        const name = deviceName(d, id);
        const mine = publishedBy(d, id);
        const reads = readBy(d, id);
        const extra = extras(d, draft, id);
        return (
          <Panel key={id} title={name}>
            <h3>What it sends</h3>
            <div className="as-form as-gap">
              {slots.map((s) => {
                const chosen = messageOf(d, draft.messages[at(id, s.key)] ?? NONE);
                return (
                  <Pick key={s.key} field={messageField(id, s.key)} label={`Message of ${name} that is ${s.name}`} value={draft.messages[at(id, s.key)] ?? ''} onChange={(to) => edit((x) => ({ ...x, messages: { ...x.messages, [at(id, s.key)]: to } }))} problems={problems} hint={// In full, since a closed list cuts off a long name.
                    chosen && `${nameOf(chosen)} (${chosen.id}) has ${likeness(d, s.into, chosen)}.`}>
                    <option value="">Not decided</option>
                    {mine.map((m) => <option key={m.id} value={m.id}>{nameOf(m)} ({m.id}): {likeness(d, s.into, m)}</option>)}
                    <option value={NONE}>Nothing. {name} has no such message</option>
                  </Pick>
                );
              })}
            </div>
            {!slots.length && <p className="muted">{model} sends nothing.</p>}
            {extra.length > 0 && <p className="as-gap" style={{ fontSize: 13 }}>{name} also sends {list(extra.map((m) => `${nameOf(m)} (${m.id})`))}. If that belongs to none of {model}, the description gets it as an optional message that it sends, with a definition of its own.</p>}
            {reads.length > 0 && (
              <>
                <h3 className="as-gap">What it reads</h3>
                <div className="as-form as-gap">
                  {reads.map((s) => {
                    const input = inputs.find((i) => i.key === draft.reads[s.id]);
                    return (
                    <Pick key={s.id} field={readField(s.id)} label={`${name} reads ${messageLabel(d, messageOf(d, s.messageId)!)} as`} value={draft.reads[s.id] ?? ''} onChange={(to) => edit((x) => ({ ...x, reads: { ...x.reads, [s.id]: to } }))} problems={problems} hint={input && `The same need as ${input.name} of ${model}.`}>
                      <option value="">Not decided</option>
                      {inputs.map((i) => <option key={i.key} value={i.key}>The same need as {i.name} of {model}</option>)}
                      <option value={OWN}>An optional need that {model} does not use</option>
                    </Pick>
                    );
                  })}
                </div>
              </>
            )}
          </Panel>
        );
      })}
      {(lacking.length > 0 || inputs.some((i) => notReading(d, draft, i).length)) && (
        <Panel title="Not needed by every LRU">
          <ul className="as-list">
            {lacking.map((x) => <li key={x}>{x}, so that is optional in the description.</li>)}
            {inputs.flatMap((i) => { const ids = notReading(d, draft, i); return ids.length ? [<li key={i.key}>{names(ids)} {ids.length === 1 ? 'does' : 'do'} not read {i.name}, so that need is optional.</li>] : []; })}
          </ul>
        </Panel>
      )}
      {more.length > 1 && <p className="callout">{names(more)} each send something that {model} does not. If that is one message, start from one of them in step 1, so that it is shared too.</p>}
    </div>
  );
}
