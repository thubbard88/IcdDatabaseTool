import { keptDesign } from '../../storage/records';
import { editRecords } from './editRecords';
import type { Project } from '../../core/model/types';
import { setFrame } from './designEdits';
import { setValue } from './instances/installations';
import { reachOf, type Reach as Reached } from './instances/preview';
import type { InstanceDesign, Setting } from './instances/types';
import { configurable, definitionRevision, deviceName, fieldsOf, setHere, type SettingValues } from './instances/values';
import { list, plural } from './routing';

/** Whether a value of a frame is changed in the definition, for everyone who sends it, or for one LRU. The definition is the default. */
export interface FrameReach {
  /** "AirData_Status 1.2" */
  definition: string;
  /** Nothing in it can be changed any more. */
  released: boolean;
  /** Who sends this frame. */
  lru: string;
  /** Its interface lets it set a value of its own. */
  permitted: boolean;
  /** It has one already, so the definition does not count here. */
  set: boolean;
  /** Frames that have the value of the definition, this one among them unless it has its own. */
  frames: string[];
  /** All that use the definition. */
  uses: Reached;
}

/** Undefined where there is nothing to ask: the message is sent by one LRU, its definition can be changed, and no interface has a say. */
export function frameReach(p: Project, frameId: string, setting: Setting): FrameReach | undefined {
  const d = keptDesign(p);
  const r = d.realizations.find((x) => x.frames.some((f) => f.id === frameId));
  const frame = r?.frames.find((f) => f.id === frameId);
  const m = d.messages.find((x) => x.id === r?.messageId);
  const revision = m && definitionRevision(d, m.definition);
  if (!r || !m || !revision || frame?.of === undefined) return undefined;
  const using = new Set(d.messages.filter((x) => x.definition === m.definition).map((x) => x.id));
  const frames = d.realizations.filter((x) => using.has(x.messageId)).flatMap((x) => x.frames).filter((f) => f.of === frame.of && !setHere(f).includes(setting)).map((f) => f.id);
  const [released, permitted, set] = [revision.state === 'released', configurable(d, m).includes(setting), setHere(frame).includes(setting)];
  if (!released && !permitted && !set && using.size === 1) return undefined;
  return { definition: `${revision.name} ${revision.label}`, released, permitted, set, lru: m.publisher === undefined ? 'this LRU' : deviceName(d, m.publisher), frames, uses: reachOf(d, revision.id) };
}

export type For = 'definition' | 'installation';
/** Whom a change is for, by what was chosen and what is possible. Undefined when it cannot be made. */
export function meantFor(x: FrameReach | undefined, only: boolean): For | undefined {
  if (!x) return 'definition';
  if (x.set || only) return x.permitted ? 'installation' : undefined;
  return x.released ? undefined : 'definition';
}
const NAMES: Record<Setting, string> = { rate: 'rate', address: 'address', layout: 'layout' };
/** Why it cannot be made for whom it is meant. */
export function reachProblem(x: FrameReach | undefined, only: boolean, setting: Setting): string | undefined {
  if (!x || meantFor(x, only)) return undefined;
  const what = NAMES[setting];
  if (x.set) return `${x.lru} has set its own ${what}, which its description does not permit. Take that back first.`;
  if (only) return `The description of ${x.lru} does not let it set its own ${what}.`;
  return `${x.definition} is released and cannot be changed. ${x.permitted ? `Change it for ${x.lru} only, or make` : 'Make'} a new revision of the message.`;
}
/** "3 installations, 3 transmissions and 6 subscriptions" */
export const reachText = ({ installations, transmissions, subscriptions }: Reached) => list([plural(installations.length, 'installation'), plural(transmissions.length, 'message on a bus', 'messages on a bus'), plural(subscriptions.length, 'subscription')]);
export const usersOf = (p: Project, uses: Reached): string[] => { const d: InstanceDesign = keptDesign(p); return uses.installations.map((id) => deviceName(d, id)); };

/** Changes a value of a frame for whom it is meant. The same project when that is not possible: see `reachProblem`. */
export function setFrameFor(p: Project, frameId: string, setting: Setting, only: boolean, values: SettingValues): Project {
  const meant = meantFor(frameReach(p, frameId, setting), only);
  if (meant === 'definition') return setFrame(p, frameId, 'definition', values);
  if (!meant) return p;
  return editRecords(p, (d) => {
    const own = d.realizations.flatMap((r) => r.frames).find((f) => f.id === frameId) as Record<string, unknown> | undefined;
    // The other values of the setting that this LRU has set stay.
    const kept = Object.fromEntries(fieldsOf(setting).flatMap((k) => (own?.[k] === undefined ? [] : [[k, own[k]]])));
    return setValue(d, frameId, setting, Object.fromEntries(Object.entries({ ...kept, ...values }).filter(([, v]) => v !== undefined)));
  }).project;
}

/** For an analysis that offers a rate without asking whom it is for: the definition, or where that is released this LRU, if its interface permits it. */
export function tryRate(p: Project, frameId: string, rateHz: number): { project: Project; fixed?: string } {
  const x = frameReach(p, frameId, 'rate');
  const only = !!x?.released && x.permitted;
  const fixed = reachProblem(x, only, 'rate');
  // What cannot be applied can still be calculated with.
  return fixed ? { fixed, project: setFrame(p, frameId, 'undecided', { rateHz }) } : { project: setFrameFor(p, frameId, 'rate', only, { rateHz }) };
}

/** What is said at the start about a frame whose definition is released. Undefined for any other. */
export function releasedNote(p: Project, frameId: string): string | undefined {
  const [rate, address] = [frameReach(p, frameId, 'rate'), frameReach(p, frameId, 'address')];
  if (!rate?.released) return undefined;
  const own = [...(rate.permitted ? ['rate'] : []), ...(address?.permitted ? ['frame ID'] : [])];
  return `${rate.definition} is released, so its rate and frame ID cannot change for everyone who sends it.${own.length ? ` ${rate.lru} can be given its own ${list(own)}.` : ''} To change them for all, make a new revision of the message first.`;
}
