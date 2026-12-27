import { designRead, keptDesign } from '../../storage/records';
import { codesToTellApart } from '../../storage/requirementCodes';
import { namedDesign, stored } from '../../storage/names';
import type { Design, Project } from '../../core/model/types';
import { baselineDesign } from './baselines';
import { designAt } from './changes';
import { pendingCount } from './shared';
import { designBefore, heads, identityOf, labelOf, latestLabel, Rewind } from './commits';
import { toCsv, type Cell } from './csv';
import { versionOf } from './impact';
import { withBusTypes } from '../../core/protocols';
import { aboutSignal, projectRequirements, signalRequirements, type SignalRequirement } from './requirements';
import { plural } from './routing';

/**
 * The one change of an existing project from requirement IDs numbered by order to IDs made of permanent IDs, and what
 * every requirement was called before. The old IDs are not kept as a list. They are worked out again from the designs that
 * gave them: that of the latest commit when the project changed, and every baseline released before. Those cannot change,
 * and a list would be larger than the rest of the project.
 */

export const isFixed = (p: Pick<Project, 'requirementIds'>): boolean => p.requirementIds !== undefined;

/** Why the IDs cannot be changed now, or undefined when they can. The old ones are found again from a commit, so everything has to be in one. */
export function fixProblem(p: Project): string | undefined {
  const pending = pendingCount(p);
  return pending ? `There ${pending === 1 ? 'is' : 'are'} ${plural(pending, 'uncommitted change')}. Commit or discard first: the old IDs are found again later from the last commit, so it has to hold everything they were made from.` : undefined;
}

const MESSAGE = 'Give generated requirements IDs that keep their meaning';

/** Changes the project to IDs that keep their meaning. The same project when they do already, or when something stands in the way. */
export function fixRequirementIds(given: Project): Project {
  if (isFixed(given) || fixProblem(given)) return given;
  // A device made since the project was opened has no code of its own yet. What was committed has one.
  const own = new Map([...given.committed.devices, ...given.committed.buses].map((x) => [x.id, x.code]));
  const p: Project = {
    ...given,
    devices: given.devices.map((d) => (d.code === undefined ? { ...d, code: own.get(d.uid ?? d.id) ?? d.id } : d)),
    buses: given.buses.map((b) => (b.code === undefined ? { ...b, code: own.get(b.id) ?? b.name } : b)),
  };
  const codes = codesToTellApart(p);
  const last = p.history[0];
  return {
    ...p, commitDraft: p.commitDraft.trim() ? p.commitDraft : MESSAGE,
    requirementIds: { scheme: 2, ...(last ? { from: identityOf(last) } : {}), ...(Object.keys(codes).length ? { codes } : {}) },
  };
}

/** A version of the design that gave out IDs in the old way. */
export interface Before {
  /** "until r119", "in baseline 2.3" */
  when: string;
  project: Project;
}

/** The design when the project changed, in stored form. */
function lastBefore(p: Project): { design: Design; rev?: string } | undefined {
  const { from } = p.requirementIds!;
  const at = from === undefined ? undefined : p.history.find((h) => identityOf(h) === from);
  const { committed, oldNames } = stored(p);
  if (at) {
    // It was the latest of several when two Git branches had just been merged. The IDs came from both together, which is what the commit that changed the project was made on.
    const change = p.history.findIndex((h) => h.parents?.includes(from!) && h.changes?.some((c) => c.path[0] === 'requirementIds' && c.path.length === 1 && c.before === undefined));
    if (change >= 0 && p.history[change].parents!.length > 1) {
      const design = designBefore({ history: p.history, committed, oldNames }, change);
      return design && { design, rev: p.history.filter((h) => p.history[change].parents!.includes(identityOf(h))).map((h) => labelOf(p.history, h)).join(' + ') };
    }
    const tops = heads(p.history);
    if (!committed.requirementIds && tops.length > 1 && tops.includes(from!)) return { design: committed, rev: latestLabel(p.history) };
    const design = designAt(p, from!);
    return design && { design, rev: labelOf(p.history, at) };
  }
  // A project that had these IDs from the start has no change to them in its history.
  if (from !== undefined || (committed.requirementIds && !p.history.some((h) => h.changes?.some((c) => c.path[0] === 'requirementIds'))) || p.history.some((h) => !h.changes)) return undefined;
  // It had no commit yet: what the first one was made on.
  const back = new Rewind(keptDesign(committed), oldNames);
  for (const h of p.history) back.undo(h);
  return { design: designRead(back.design) };
}

/** Going back through the history takes time, and none of this changes until something is committed, released or changed over. */
const known = new WeakMap<Design, { by: unknown[]; before: Before[] }>();

/** Every version that is known to have given out IDs in the old way, the latest first. */
export function versionsBefore(p: Project): Before[] {
  if (!isFixed(p)) return [];
  const { committed } = stored(p);
  const by = [p.history, p.baselines, p.requirementIds!.from];
  const had = known.get(committed);
  if (had && had.by.every((x, i) => x === by[i])) return had.before;
  const read = (d: Design | undefined, when: string): Before[] => (!d || d.requirementIds ? [] : [{ when, project: versionOf(p, namedDesign(d, undefined, stored(p))) }]);
  const last = lastBefore(p);
  const before = [
    ...read(last?.design, last?.rev ? `until ${last.rev}` : 'before the change'),
    ...p.baselines.flatMap((b) => (b.snapshot ? read(baselineDesign(p, b.label), `in baseline ${b.label}`) : [])),
  ];
  known.set(committed, { by, before });
  return before;
}

/** What a requirement was called before, and what it is called now. */
export interface Former {
  was: string;
  when: string;
  old: SignalRequirement;
  /** Several where it was split, one for each message. Empty when it is not generated any more. */
  now: SignalRequirement[];
}

function matched(before: Before[], of: (p: Project) => SignalRequirement[], now: SignalRequirement[]): Former[] {
  const byAbout = new Map(now.flatMap((r) => r.about.map((x) => [x, r] as const)));
  const seen = new Map<string, Set<string>>();
  return before.flatMap(({ when, project }) => withBusTypes(project.busTypes, () => of(project)).flatMap((old): Former[] => {
    const to = [...new Set(old.about.flatMap((x) => byAbout.get(x) ?? []))];
    // The same ID for the same requirement in an earlier version says nothing new.
    const told = seen.get(old.id) ?? new Set();
    const more = to.filter((r) => !told.has(r.id));
    const gone = old.about.join('\n');
    if (to.length ? !more.length : told.has(gone)) return [];
    seen.set(old.id, told);
    for (const x of to.length ? more.map((r) => r.id) : [gone]) told.add(x);
    return [{ was: old.id, when, old, now: more }];
  }));
}

/** IDs that requirements of one signal had, and do not have now. */
export function formerIds(p: Project, signalId: string): Former[] {
  const before = versionsBefore(p);
  if (!before.length) return [];
  const now = signalRequirements(aboutSignal(p, signalId), signalId);
  return matched(before, (q) => signalRequirements(aboutSignal(q, signalId), signalId), now).filter((f) => !(f.now.length === 1 && f.now[0].id === f.was));
}

export interface IdRow {
  was: string;
  now: string;
  change: 'Same ID' | 'New ID' | 'Split, one for each message' | 'Added' | 'Not generated any more';
  /** Which version used the old ID for this. */
  when: string;
  requirement: SignalRequirement;
}

/**
 * Every ID before and after. For a project that has not changed yet: what would happen. An old ID that a baseline used for
 * another requirement has a row for that as well, because a requirements database may have been filled from there.
 */
export function idRows(p: Project): IdRow[] {
  const after = isFixed(p) ? p : fixRequirementIds(p);
  if (!isFixed(after)) return [];
  const now = projectRequirements(after);
  const all = matched(versionsBefore(after), projectRequirements, now);
  const covered = new Set(all.flatMap((f) => f.now.map((r) => r.id)));
  return [
    ...all.flatMap(({ was, when, old, now: to }): IdRow[] => (to.length
      ? to.map((r) => ({ was, now: r.id, when, requirement: r, change: to.length > 1 ? 'Split, one for each message' : r.id === was ? 'Same ID' : 'New ID' }))
      : [{ was, now: '', when, requirement: old, change: 'Not generated any more' }])),
    ...now.filter((r) => !covered.has(r.id)).map((r): IdRow => ({ was: '', now: r.id, when: '', requirement: r, change: 'Added' })),
  ];
}

export function idCsv(p: Project, rows: IdRow[]): string {
  const names = new Map(p.signals.map((s) => [s.id, s.name]));
  const out: Cell[][] = [['old_id', 'new_id', 'change', 'old_id_used', 'signal_id', 'signal', 'allocated_to', 'requirement']];
  for (const { was, now, change, when, requirement: r } of rows) out.push([was, now, change, when, r.signalId, names.get(r.signalId) ?? r.signalId, r.allocatedTo, r.text]);
  return toCsv(out, { end: '\n' });
}
