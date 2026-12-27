import type { Project, Signal } from '../../../core/model/types';
import type { InstanceDesign } from '../../../core/instances/types';
import { definitionRevision, interfaceRevision } from '../../../core/instances/values';
import type { MessagePick } from './entry';
import type { Place } from '../../../core/descriptions/waiting';

export interface SignalGroup { /** Empty when there is only one group, which needs no heading. */ label: string; signals: Signal[] }

/** The signals of a project as a form offers them: of this description, then of its subsystem, then the rest (issue 370). */
export function signalGroups(p: Project, d: InstanceDesign, place: Place, pick: MessagePick): SignalGroup[] {
  const r = place.revisionId ? interfaceRevision(d, place.revisionId) : undefined;
  // A message that waits for a description belongs to this one as soon as it is chosen.
  const waits = pick.output ? definitionRevision(d, pick.output) : undefined;
  const messages = [...(waits ? [waits.id] : []), ...(r?.outputs.map((o) => o.definition) ?? []), ...(r?.inputs.flatMap((i) => i.accepts) ?? [])].flatMap((id) => definitionRevision(d, id) ?? []);
  const own = new Set(messages.flatMap((m) => m.signalIds));
  // The subsystem of the message that is being entered, and else those of what the description sends.
  const chosen = waits ? waits.subsystemId : pick.output ? definitionRevision(d, r?.outputs.find((o) => o.id === pick.output)?.definition ?? '')?.subsystemId : pick.subsystem;
  const subsystems = new Set(chosen ? [chosen] : messages.map((m) => m.subsystemId));
  const near = new Set([...d.definitions.map((x) => x.revisions.at(-1)!), ...p.messages].filter((m) => subsystems.has(m.subsystemId)).flatMap((m) => m.signalIds));
  const all = p.signals.filter((s) => !s.retiredBy);
  const groups = [
    { label: 'Of this description', signals: all.filter((s) => own.has(s.id)) },
    { label: 'Of this subsystem', signals: all.filter((s) => !own.has(s.id) && near.has(s.id)) },
    { label: 'Other signals', signals: all.filter((s) => !own.has(s.id) && !near.has(s.id)) },
  ].filter((g) => g.signals.length);
  return groups.length === 1 ? [{ label: '', signals: groups[0].signals }] : groups;
}
