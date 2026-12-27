import type { Bus, Frame, Layout, Project, Realization } from '../../core/model/types';
import { busBounds, estimateBasis, type BusBound } from './busBound';
import { busLoad } from './busLoad';
import { withRecordsOf } from './connections';
import { forReading, setFrame, type Reach } from './designEdits';
import { boundsProblems, layoutBits } from './encoding';
import { frameFaults } from './inputFaults';
import { frameAddress, frameName, parseAddress } from './frames';
import { addressWords, delayRule, payloadRule, valueOf } from '../../core/protocols';
import { busByName, messageById, realizationsOn } from './routing';
import { messageText } from './sources';
import { estimateMs, timingPaths } from './timing';
import { pathKey } from './timingWhatIf';

/** Setting the name, priority, jitter and payload size of a frame, and what that does to the delays on its bus. */

/** What is typed, as text. */
export interface FrameDraft {
  label: string;
  priority: string;
  jitter: string;
  payload: string;
}
export type FrameProblems = Partial<Record<keyof FrameDraft, string>>;

const text = (n: number | undefined) => (n === undefined ? '' : String(n));
export const draftOf = (f: Frame): FrameDraft => ({ label: f.label ?? '', priority: text(f.priority), jitter: text(f.jitterMs), payload: text(f.payloadBytes) });

/** Whether frames compete by their ID, so that a priority can stand in for one that is not chosen yet. */
export const byPriority = (bus: Bus): boolean => valueOf(delayRule(bus.protocol))?.kind === 'priority';

/** What decides which frame goes first on a bus, and so what a priority would mean there. */
export function priorityMeaning(bus: Bus, f: Frame): string {
  const delay = delayRule(bus.protocol);
  if (delay.status !== 'known') return delay.status === 'none' ? 'Frames on this bus have no priority.' : delay.reason;
  if (delay.value.kind !== 'priority') return delay.value.noPriority;
  const id = frameAddress(bus, f);
  return `On ${bus.protocol} the frame ID is the priority, and the lowest goes first. ${id
    ? `This frame has ID ${id}, so its priority is already set. To change it, change the ID.`
    : 'Until this frame has an ID, a number here stands in for it, so that delays can be estimated. They are not proven until it has one. Choosing an ID clears it.'}`;
}

/** The layout for a new payload size. One that covered the whole payload goes on doing so, as does one that would no longer fit. */
function resized(l: Layout, was: number | undefined, bytes: number): Layout {
  const bits = layoutBits(l);
  if (was === undefined ? bits <= bytes * 8 : bits < was * 8 && bits <= bytes * 8) return l;
  const total = l.unit === 'byte' ? bytes : bytes * 8;
  return l.total === total ? l : { ...l, total };
}

export interface FrameEdit {
  /** The project with the change made, or as it was while something is wrong. */
  project: Project;
  problems: FrameProblems;
  /** Set when the layout has to change length with the payload, in bits. */
  layout?: { from: number; to: number };
}

/** Works out a change without making it: only what differs from the frame as it is gets checked and set. */
export function editFrame(p: Project, frameId: string, draft: FrameDraft): FrameEdit {
  const r = p.realizations.find((x) => x.frames.some((f) => f.id === frameId));
  const f = r?.frames.find((x) => x.id === frameId);
  const bus = r && busByName(p, r.bus);
  if (!r || !f || !bus) return { project: p, problems: {} };
  const was = draftOf(f);
  const differs = (k: keyof FrameDraft) => draft[k].trim() !== was[k];
  // A number that no delay can rest on is a problem even when it was there before.
  const invalid = new Set(frameFaults(f).map((x) => x.field));
  const problems: FrameProblems = {};
  const change: Partial<Frame> = {};
  let layout: FrameEdit['layout'];

  if (differs('label') && !addressWords(bus).isName) {
    const name = draft.label.trim();
    if (name && r.frames.some((x) => x !== f && x.label?.trim().toLowerCase() === name.toLowerCase())) problems.label = `Another frame here is already called ${name}.`;
    else change.label = name || undefined;
  }
  // A priority that contradicts the ID is wrong even when it was there before.
  if (byPriority(bus) && draft.priority.trim() && frameAddress(bus, f)) problems.priority = 'The frame ID already sets the priority. Leave this blank.';
  else if (differs('priority') || (byPriority(bus) && invalid.has('priority'))) {
    const n = parseAddress(draft.priority);
    const delay = valueOf(delayRule(bus.protocol));
    const max = delay?.kind === 'priority' ? delay.highest(bus) : Number.MAX_SAFE_INTEGER;
    if (draft.priority.trim() && (n === undefined || n > max)) problems.priority = `Enter a whole number from 0 to ${max}, the range of a frame ID on this bus.`;
    else change.priority = n;
  }
  if (differs('jitter') || invalid.has('jitterMs')) {
    const t = draft.jitter.trim();
    if (t && !(/^(\d+\.?\d*|\.\d+)$/.test(t) && Number.isFinite(Number(t)))) problems.jitter = 'Enter a time in milliseconds, zero or more. Leave it blank for none.';
    else change.jitterMs = t ? Number(t) : undefined;
  }
  if ((differs('payload') || invalid.has('payloadBytes')) && !valueOf(payloadRule(bus.protocol))?.fixed) {
    const t = draft.payload.trim();
    if (!/^\d+$/.test(t)) problems.payload = 'Enter a whole number of bytes, zero or more.';
    else {
      const bytes = Number(t);
      const sized: Frame = { ...f, payloadBytes: bytes, ...(f.code ? { code: { ...f.code, bytes } } : {}), ...(f.layout ? { layout: resized(f.layout, f.payloadBytes, bytes) } : {}) };
      const before = boundsProblems(bus, f);
      const wrong = boundsProblems(bus, sized).filter((x) => !before.includes(x));
      if (wrong.length) problems.payload = wrong.join(' ');
      else {
        change.payloadBytes = bytes;
        if (sized.code) change.code = sized.code;
        if (sized.layout && sized.layout !== f.layout) {
          change.layout = sized.layout;
          layout = { from: layoutBits(f.layout!), to: layoutBits(sized.layout) };
        }
      }
    }
  }
  if (Object.keys(problems).length || !Object.keys(change).length) return { project: p, problems };
  // In this order, so that values set for the first time are written down in the order they always were.
  const parts: [Reach, (keyof Frame)[]][] = [['definition', ['label']], ['undecided', ['priority', 'jitterMs']], ['definition', ['payloadBytes', 'code', 'layout']]];
  const project = parts.reduce((q, [reach, keys]) => {
    const own = Object.entries(change).filter(([k]) => keys.includes(k as keyof Frame));
    return own.length ? setFrame(q, frameId, reach, Object.fromEntries(own)) : q;
  }, p);
  return { project, problems, layout };
}

export interface DelayRow {
  frameId: string;
  /** "AirData_Rates", "AirData_Status, label 206" */
  name: string;
  before: string;
  after: string;
  /** Longer is worse. Undefined when either has no figure. */
  worse?: boolean;
}

export interface FrameEffect {
  /** The frame itself first, then every other frame on the bus whose delay changes. */
  rows: DelayRow[];
  /** Why the frame has no proven figure after the change. */
  reason?: string;
  /** What the figure for the frame after the change is, when it is an estimate. */
  estimated?: string;
  /** Bus load, when it changes. */
  load?: { before: string; after: string };
  /** Signals that go over their end-to-end limit because of the change, and those that no longer do. */
  late: string[];
  cured: string[];
}

const delayText = (b: BusBound | undefined, estimateMs: number) =>
  (!b ? 'Not counted' : b.status === 'bounded' ? `${b.ms.toFixed(2)} ms` : b.status === 'overload' ? 'No limit' : !b.invalid && Number.isFinite(b.ms ?? estimateMs) ? `About ${(b.ms ?? estimateMs).toFixed(2)} ms, estimated` : 'Not known');

/** The delays on a bus before and after a change to one of its frames. */
export function effectOf(p: Project, next: Project, r: Realization, frameId: string): FrameEffect | undefined {
  const side = (q: Project) => {
    const bus = busByName(q, r.bus);
    // Only this bus can be affected, which keeps a large project quick.
    const paths = timingPaths(withRecordsOf(q, forReading(q, { realizations: q.realizations.filter((x) => x.bus === r.bus) })));
    return bus && { bus, bounds: busBounds(q, bus), estimate: estimateMs(q, bus), load: busLoad(q, bus).text, paths: new Map(paths.map((t) => [pathKey(t), t])) };
  };
  const [a, b] = [side(p), side(next)];
  if (r.example || !a || !b) return undefined;
  const ms = (s: NonNullable<typeof a>, id: string) => {
    const x = s.bounds.get(id);
    return x?.status === 'bounded' ? x.ms : x?.status === 'unknown' && !x.invalid && Number.isFinite(x.ms ?? s.estimate) ? x.ms ?? s.estimate : undefined;
  };
  const nameOf = (id: string) => { const m = messageById(next, id); return m ? messageText(next, m) : id; };
  const rows = realizationsOn(next, r.bus).flatMap((x) => x.frames.map((f): DelayRow => {
    const [was, is] = [ms(a, f.id), ms(b, f.id)];
    const called = frameName(b.bus, f);
    return {
      frameId: f.id, name: nameOf(x.messageId) + (called ? `, ${called}` : ''),
      before: delayText(a.bounds.get(f.id), a.estimate), after: delayText(b.bounds.get(f.id), b.estimate),
      ...(was !== undefined && is !== undefined ? { worse: is > was } : {}),
    };
  }));
  const bound = b.bounds.get(frameId);
  const flips = (from: typeof a, to: typeof a) => [...new Set([...to.paths].filter(([k, t]) => t.late && from.paths.has(k) && !from.paths.get(k)!.late).map(([, t]) => `${t.signal.name} in ${messageText(next, t.message)}`))];
  return {
    rows: [...rows.filter((x) => x.frameId === frameId), ...rows.filter((x) => x.frameId !== frameId && x.before !== x.after)],
    ...(bound && bound.status !== 'bounded' ? { reason: bound.reason, ...(bound.status === 'unknown' && !bound.invalid && Number.isFinite(bound.ms ?? b.estimate) ? { estimated: bound.ms !== undefined ? estimateBasis(bound) : 'An estimate does not count jitter or priority.' } : {}) } : {}),
    ...(a.load !== b.load ? { load: { before: a.load, after: b.load } } : {}),
    late: flips(a, b), cured: flips(b, a),
  };
}
