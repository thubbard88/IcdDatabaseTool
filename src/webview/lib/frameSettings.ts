import type { Bus, Frame, Layout, Project, Realization } from '../model/types';
import { busBounds, type BusBound } from './busBound';
import { busLoad } from './busLoad';
import { boundsProblems, layoutBits } from './encoding';
import { frameAddress, frameName, isExtended, MAX_STANDARD_ID, parseAddress, setFrame } from './frames';
import { busByName, messageById, realizationsOn } from './routing';
import { busCycleMs, timingPaths } from './timing';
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

/** What decides which frame goes first on each protocol, and so what a priority would mean there. */
export function priorityMeaning(bus: Bus, f: Frame): string {
  switch (bus.protocol) {
    case 'CAN': {
      const id = frameAddress(bus, f);
      return id
        ? `On CAN the frame ID is the priority, and the lowest goes first. This frame has ID ${id}, so its priority is already set. To change it, change the ID.`
        : 'On CAN the frame ID is the priority, and the lowest goes first. Until this frame has an ID, a number here stands in for it, so that delays can be worked out. Choosing an ID clears it.';
    }
    case 'ARINC 429': return 'ARINC 429 has no priority. One LRU sends every word on the bus, in the order of its own schedule, which is not recorded here.';
    case 'Ethernet': return 'Ethernet has no priority between frames unless switches are set up for it (VLAN priority, 0 to 7, highest first). That is not modelled here, so there is no priority to set.';
    case 'RS-422': return 'RS-422 has no priority. The one sender decides the order, which is not recorded here.';
    default: return 'Frames on this bus have no priority.';
  }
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
  const problems: FrameProblems = {};
  const change: Partial<Frame> = {};
  let layout: FrameEdit['layout'];

  if (differs('label') && bus.protocol !== 'ARINC 429') {
    const name = draft.label.trim();
    if (name && r.frames.some((x) => x !== f && x.label?.trim().toLowerCase() === name.toLowerCase())) problems.label = `Another frame here is already called ${name}.`;
    else change.label = name || undefined;
  }
  // A priority that contradicts the ID is wrong even when it was there before.
  if (bus.protocol === 'CAN' && draft.priority.trim() && frameAddress(bus, f)) problems.priority = 'The frame ID already sets the priority. Leave this blank.';
  else if (differs('priority')) {
    const n = parseAddress(draft.priority);
    const max = isExtended(bus) ? 0x1fffffff : MAX_STANDARD_ID;
    if (draft.priority.trim() && (n === undefined || n > max)) problems.priority = `Enter a whole number from 0 to ${max}, the range of a frame ID on this bus.`;
    else change.priority = n;
  }
  if (differs('jitter')) {
    const t = draft.jitter.trim();
    if (t && !/^(\d+\.?\d*|\.\d+)$/.test(t)) problems.jitter = 'Enter a time in milliseconds, zero or more.';
    else change.jitterMs = t ? Number(t) : undefined;
  }
  if (differs('payload') && bus.protocol !== 'ARINC 429') {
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
  return { project: setFrame(p, frameId, change), problems, layout };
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
  /** The figure for the frame after the change is an estimate. */
  estimated?: boolean;
  /** Bus load, when it changes. */
  load?: { before: string; after: string };
  /** Signals that go over their latency limit because of the change, and those that no longer do. */
  late: string[];
  cured: string[];
}

const delayText = (b: BusBound | undefined, estimateMs: number) =>
  (!b ? 'Not counted' : b.status === 'bounded' ? `${b.ms.toFixed(2)} ms` : b.status === 'overload' ? 'No limit' : Number.isFinite(estimateMs) ? `About ${estimateMs.toFixed(2)} ms, estimated` : 'Not known');

/** The delays on a bus before and after a change to one of its frames. */
export function effectOf(p: Project, next: Project, r: Realization, frameId: string): FrameEffect | undefined {
  const side = (q: Project) => {
    const bus = busByName(q, r.bus);
    // Only this bus can be affected, which keeps a large project quick.
    const paths = timingPaths({ ...q, realizations: q.realizations.filter((x) => x.bus === r.bus) });
    return bus && { bus, bounds: busBounds(q, bus), estimate: busCycleMs(q, bus), load: busLoad(q, bus).text, paths: new Map(paths.map((t) => [pathKey(t), t])) };
  };
  const [a, b] = [side(p), side(next)];
  if (r.example || !a || !b) return undefined;
  const ms = (s: NonNullable<typeof a>, id: string) => {
    const x = s.bounds.get(id);
    return x?.status === 'bounded' ? x.ms : x?.status === 'unknown' && Number.isFinite(s.estimate) ? s.estimate : undefined;
  };
  const rows = realizationsOn(next, r.bus).flatMap((x) => x.frames.map((f): DelayRow => {
    const [was, is] = [ms(a, f.id), ms(b, f.id)];
    const called = frameName(b.bus, f);
    return {
      frameId: f.id, name: (messageById(next, x.messageId)?.name ?? x.messageId) + (called ? `, ${called}` : ''),
      before: delayText(a.bounds.get(f.id), a.estimate), after: delayText(b.bounds.get(f.id), b.estimate),
      ...(was !== undefined && is !== undefined ? { worse: is > was } : {}),
    };
  }));
  const bound = b.bounds.get(frameId);
  const flips = (from: typeof a, to: typeof a) => [...new Set([...to.paths].filter(([k, t]) => t.late && from.paths.has(k) && !from.paths.get(k)!.late).map(([, t]) => `${t.signal.name} in ${t.message.name}`))];
  return {
    rows: [...rows.filter((x) => x.frameId === frameId), ...rows.filter((x) => x.frameId !== frameId && x.before !== x.after)],
    ...(bound && bound.status !== 'bounded' ? { reason: bound.reason, estimated: bound.status === 'unknown' } : {}),
    ...(a.load !== b.load ? { load: { before: a.load, after: b.load } } : {}),
    late: flips(a, b), cured: flips(b, a),
  };
}
