import type { Bus, Frame, Project, Realization } from '../../core/model/types';
import { busLoad, type BusLoad } from './busLoad';
import { partOf, TERMS, type DelayPart } from './delayModel';
import { receiverDelays, type ReceiverDelay } from './endToEndDelay';
import { once } from './once';
import { busByName, list } from './routing';
import { pathsOf } from './shared';
import { marginText, timingPaths, type TimingPath } from './timing';
import { loadBlock, pathLabel, rateBlocks, stuckBlock } from './timingCandidate';
import { refKey, refOf, type PathRef } from './timingSelection';

/**
 * What a changed design does to every delay and bus load. Both sides come from
 * the calculation behind Timing, whatever was changed, and nothing is edited.
 */

export interface PathChange {
  ref: PathRef;
  label: string;
  before?: ReceiverDelay;
  after?: ReceiverDelay;
}

export interface DesignImpact {
  /** Every path of the changed design. */
  after: TimingPath[];
  /** Paths whose delay moves, or whose frame changes, and those asked for. */
  paths: PathChange[];
  loads: { bus: Bus; before: BusLoad; after: BusLoad }[];
  /** Why the change cannot be used: a rule on a bus or a rate that holds now would break. */
  blocking: string[];
  cautions: string[];
}

const framesOf = (p: Project) => new Map(p.realizations.filter((r) => !r.example).flatMap((r) => r.frames.map((f): [string, { r: Realization; f: Frame }] => [f.id, { r, f }])));

/** Every delay of the design as it is, which each change tried on it is held against. */
const delaysOf = once((p: Project) => new Map(receiverDelays(pathsOf(p)).map((r) => [refKey(refOf(r)), r])));

/** `keep` names paths to show even where nothing about them changes, and `buses` such buses. */
export function designImpact(p: Project, next: Project, keep: (r: ReceiverDelay) => boolean = () => false, buses: string[] = []): DesignImpact {
  const [had, has] = [framesOf(p), framesOf(next)];
  const changed = [...has].filter(([id, x]) => had.get(id)?.f !== x.f);
  const frames = new Set(changed.map(([id]) => id));
  const after = timingPaths(next);
  const was = delaysOf(p);
  const now = new Map(receiverDelays(after).map((r) => [refKey(refOf(r)), r]));
  const paths = [...new Set([...was.keys(), ...now.keys()])].flatMap((key): PathChange[] => {
    const [a, b] = [was.get(key), now.get(key)];
    const r = (b ?? a)!;
    const moved = a?.status !== b?.status || a?.knownDelayMs !== b?.knownDelayMs || a?.limitMs !== b?.limitMs;
    return moved || frames.has(r.path.frame.id) || keep(r) ? [{ ref: refOf(r), label: pathLabel(r, a), before: a, after: b }] : [];
  });
  const touched = new Set(changed.map(([, x]) => x.r.bus));
  const loads = [...new Set([...touched, ...buses])].flatMap((name) => {
    const [a, b] = [busByName(p, name), busByName(next, name)];
    return a && b ? [{ bus: b, before: busLoad(p, a), after: busLoad(next, b) }] : [];
  });

  const full = loads.filter((l) => touched.has(l.bus.name)).flatMap((l) => loadBlock(l.bus, l.before, l.after) ?? []);
  // A bus that is full says enough about the paths on it.
  const spent = new Set(loads.filter((l) => l.after.pct >= 100).map((l) => l.bus.name));
  const stuck = stuckBlock(paths.filter((x) => !spent.has((x.after ?? x.before)!.path.bus.name)));
  const blocking = [...full, ...(stuck ? [stuck] : []), ...changed.flatMap(([id, x]) => (had.has(id) ? rateBlocks(next, x.r, x.f, had.get(id)!.f.rateHz) : []))];
  const cautions = [
    ...paths.filter((x) => x.after?.late && x.after.status !== 'overloaded' && !x.before?.late).map((x) => `${x.label} would become late: ${marginText(x.after!)}.`),
    ...paths.filter((x) => !x.after).map((x) => `${x.label} would have no delay to show any more.`),
  ];
  const open = [...new Set(paths.flatMap((x) => x.after?.missing ?? []))];
  if (open.length) cautions.push(`Analysis incomplete: ${list(open)}.`);
  if (paths.some((x) => x.after?.byEstimate)) cautions.push('The time on the bus is an estimate where the table says so, so those delays are not proven.');
  return { after, paths, loads, blocking: [...new Set(blocking)], cautions };
}

const PARTS: DelayPart[] = ['specified', 'access', 'frame', 'receive', 'method'];

/** The terms of a delay that move, with by how much. */
export const movedTerms = (a: ReceiverDelay, b: ReceiverDelay): { label: string; ms: number }[] => PARTS.flatMap((part) => {
  const [x, y] = [partOf(a, part), partOf(b, part)];
  return 'none' in x || 'none' in y || Math.abs(y.worst - x.worst) < 1e-9 ? [] : [{ label: TERMS[part].label, ms: y.worst - x.worst }];
});
