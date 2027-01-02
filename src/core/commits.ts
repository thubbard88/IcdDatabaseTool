import { allTargets, INTEGRATION_KEYS, integrationChecksum, listsOf, tidied } from './bindings/data';
import { recordName } from './bindings/words';
import { withFreeCodes } from './stored/requirementCodes';
import { designOf } from './stored/migrate';
import { toInstances, toMessages } from './instances/form';
import { FORM } from './stored/names';
import { designOfStored, designRead, INSTANCE_KEYS, isKept, kept, keptDesign, keptToShow, opened, type AnyDesign } from './stored/records';
import type { StoredProject } from './stored/storedProject';
import { fromOldForm, toOldForm, type OldForm } from './stored/oldNames';
import type { Design, Project, Revision } from './model/types';
import { applyChanges, conflictId, diff, inOrderOf, overlapping, Places, revertWaiting, same, valueAt, type Change, type Conflict, type Waiting } from './diff';
import { mended, withoutDescription } from './instances/mend';
import { inWords } from './changeWords';
import { blocksWrongTogether, IN_COMMITTED, orderOfTheOther, type WrongTogether } from './blocks/merged';
import { placesMerged } from './blocks/places';
import { beside, leftBehind, releasedBeside, wrongTogether } from './instances/beside';
import { called, mergeWhole } from './instances/removedTogether';
import { sourceUnits } from './instances/oneSource';
import { oneValues } from './instances/oneValue';
import { newIdFor } from './instances/present';
import type { InstanceDesign, NewId, Note } from './instances/types';
import { withFreeIds } from './newIds';
import { madeForAnother, withFreeSignalIds } from './newSignalIds';
import { withFreeParts } from './newParts';
import { asksAbout, newlyDangling, referencesOf, type Found } from './instances/references';
import { noted, type MergeNote } from './mergeNotes';
import { list } from './routing';
import { canonicalPieces, checksum, sha256, type Written } from './sha256';

/**
 * The commit records of a project: what tells them apart, how two people's
 * records are combined, and whether they still explain the committed design.
 *
 * `rev` (r120) is a label for people. Two people can both make an r120, so
 * records are told apart by `id`, and a record from before IDs by its content.
 * Nothing here ever removes a record that someone made.
 */

const identities = new WeakMap<Revision, string>();

/** Same record, same identity, in any copy of the project. Records from before IDs are not rewritten to get one. */
export function identityOf(r: Revision): string {
  const known = r.id ?? identities.get(r);
  if (known) return known;
  const id = checksum(r).slice(0, 24);
  identities.set(r, id);
  return id;
}

/** An ID nobody else can make by accident: it covers the author, the time, the content and what the commit was made on. */
export const newIdentity = (r: Omit<Revision, 'id' | 'rev' | 'design'>): string => checksum(r).slice(0, 24);

/** The checksum of a design in the form it is given in. Of one with records, as it is in memory, it is that of the records. */
export const designSum = (d: Design | InstanceDesign): string => checksum(summed(d));
/** What that checksum is of. */
const summed = (d: Design | InstanceDesign) => (isKept(d) ? Object.fromEntries(INSTANCE_KEYS.flatMap((k) => (d[k] === undefined ? [] : [[k, d[k]]]))) : d.records ? keptDesign(d) : designOf(d as Project));

const numberOf = (rev: string) => Number(/^r(\d+)$/.exec(rev)?.[1] ?? 0);

/** Next revision label after the highest rNNN in history. */
export const nextRevision = (history: Revision[]): string => 'r' + (history.reduce((top, h) => Math.max(top, numberOf(h.rev)), 0) + 1);

/** What to call a record on screen: its label, and part of its ID when another record has the same label. */
export function labelOf(history: Revision[], r: Revision): string {
  return history.some((h) => h.rev === r.rev && identityOf(h) !== identityOf(r)) ? `${r.rev} (${identityOf(r).slice(0, 6)})` : r.rev;
}

/** What to call the design as it is committed now. After two Git branches were merged no single commit left it, until the next one. */
export function latestLabel(history: Revision[]): string | undefined {
  const tops = heads(history);
  if (tops.length < 2) return history[0]?.rev;
  return history.filter((r) => tops.includes(identityOf(r))).map((r) => labelOf(history, r)).join(' + ');
}

/** Position of the record with this ID, or with this label when only one has it; -1 otherwise. */
export function findRevision(history: Revision[], ref: string): number {
  const at = history.findIndex((h) => identityOf(h) === ref);
  if (at >= 0) return at;
  const named = history.flatMap((h, i) => (h.rev === ref ? [i] : []));
  return named.length === 1 ? named[0] : -1;
}

/**
 * The records no other one was made on: one in a history made in a single
 * line, several after two lines were put together. A record that does not say
 * what it was made on was made on everything below it.
 */
export function heads(history: Revision[]): string[] {
  const covered = new Set<string>();
  const out: string[] = [];
  for (const [i, r] of history.entries()) {
    const id = identityOf(r);
    if (!covered.has(id)) out.push(id);
    covered.add(id);
    if (r.parents) r.parents.forEach((p) => covered.add(p));
    else {
      history.slice(i + 1).forEach((x) => covered.add(identityOf(x)));
      break;
    }
  }
  return out;
}

const placesOf = (history: Revision[]) => new Map(history.map((r, i) => [identityOf(r), i]).reverse() as [string, number][]);

/** Positions of the commits that one was made on, and those were made on, and so on. */
function madeOn(history: Revision[], index: number, places: Map<string, number>): Set<number> {
  const out = new Set<number>();
  const open = [index];
  while (open.length) {
    const i = open.pop()!;
    const { parents } = history[i];
    // One that does not say was made on everything below it.
    const next = parents ? parents.flatMap((p) => places.get(p) ?? []) : history.slice(i + 1).map((_, k) => i + 1 + k);
    for (const k of next) if (k > i && !out.has(k)) { out.add(k); if (parents) open.push(k); }
  }
  return out;
}

/** For each commit, whether all the others were made before or after it, and none beside it on another Git branch. */
function inOneLine(history: Revision[]): boolean[] {
  const places = placesOf(history);
  /** Made on by something above, and not reached yet. */
  const open = new Set<number>();
  let below = false;
  let beside = -1;
  const reached = history.map((r, i) => {
    if (i && !below && !open.has(i)) beside = i;
    const only = [...open].every((k) => k === i);
    open.delete(i);
    if (r.parents) r.parents.forEach((p) => { const k = places.get(p); if (k !== undefined && k > i) open.add(k); });
    else below = true;
    return only;
  });
  return reached.map((only, i) => only && i > beside);
}

/** The forms that a record can be in: with names, by ID, and with the records of format 4. Each is undone and compared in its own. */
type Form = 'names' | 'ids' | 'records';
const formOf = (r: Pick<Revision, 'format'>): Form => (!r.format ? 'names' : r.format < 4 ? 'ids' : 'records');

/**
 * The committed design on its way back through the history. Nobody rewrites an
 * old commit: the design is put in the form it had then, and is undone and
 * compared in that. A commit from before format 4 names messages with their
 * content, roles and whole frames, and one from before devices had permanent
 * IDs names those.
 */
export class Rewind {
  /** Set while the design is read as before format 4, with what it was made from. */
  private read: { now: Design; from: InstanceDesign; then: Design } | undefined;
  /** Set while it holds names as well. */
  private old: OldForm | undefined;
  /** What was undone and has no place yet, in the form named. */
  private waiting: { form: Form; all: Waiting[] } = { form: 'records', all: [] };
  /** Going back leaves most records as they are, so their texts are written once for all the checksums. */
  private written: Written = new WeakMap();
  private lists = new WeakMap<object, string[]>();
  constructor(private now: InstanceDesign, private readonly names: Project['oldNames']) {}
  private form(r: Revision): Design | InstanceDesign {
    const form = formOf(r);
    if (form !== 'names' && this.old) { this.read = { ...this.read!, now: fromOldForm(this.old, this.names) }; this.old = undefined; }
    if (form === 'records') {
      if (this.read) { this.now = written(this.read); this.read = undefined; }
      return this.now;
    }
    if (!this.read) { const then = toMessages(this.now); this.read = { now: then, from: this.now, then }; }
    return form === 'ids' ? this.read.now : (this.old ??= toOldForm(this.read.now, this.names)).design;
  }
  /** Whether this is the design that the record left, in the form that the record is in. A version up to 0.0.21 does not know `requirementIds`, and works out the sum without it. */
  left(r: Revision, sum = sha256(this.pieces(r).join(''))): boolean {
    if (sum === r.design) return true;
    const { requirementIds, ...rest } = this.form(r);
    return requirementIds !== undefined && checksum(summed(rest as Design), this.written) === r.design;
  }
  /** The text that the checksum of the design is worked out from, in the form of the record. In pieces, of which most stay the same from one record to the next. */
  pieces(r: Revision): string[] { return canonicalPieces(summed(this.form(r)), this.written, this.lists); }
  /** The first value a record says it left behind that the design does not hold. */
  mismatch(r: Revision, but: (c: Change) => boolean = () => false) { const places = new Places(); return r.changes?.find((c) => !this.has(r, c, places) && !but(c)); }
  /** Whether the design holds what a change of this record left. */
  has(r: Revision, c: Change, places?: Places): boolean { return same(valueAt(this.form(r), c.path, '', places), c.after); }
  undo(r: Revision): void {
    if (this.waiting.form !== formOf(r)) this.waiting = { form: formOf(r), all: [] };
    this.put(revertWaiting(this.form(r), r.changes ?? [], this.waiting.all));
  }
  redo(r: Revision): void { this.put(applyChanges(this.form(r), r.changes ?? [])); }
  /** Another one, with these values set as well. */
  with(changes: Change[], r: Revision): Rewind {
    const other = new Rewind(this.now, this.names);
    other.read = this.read;
    other.old = this.old;
    other.written = this.written;
    other.lists = this.lists;
    other.redo({ ...r, changes });
    return other;
  }
  private put(d: Design | InstanceDesign) {
    if (this.old) this.old = { ...this.old, design: d as Design };
    else if (this.read) this.read = { ...this.read, now: d as Design };
    else this.now = d as InstanceDesign;
  }
  /** The design at this point, as it is kept. */
  get design(): InstanceDesign {
    if (!this.read) return this.now;
    return written(this.old ? { ...this.read, now: fromOldForm(this.old, this.names) } : this.read);
  }
}

/** A design that was changed as it was read before format 4, in records again. What did not change keeps the records it came from. */
function written({ now, from, then }: { now: Design; from: InstanceDesign; then: Design }): InstanceDesign {
  if (same(now, then)) return from;
  const [was, is] = [toInstances(then), toInstances(now)];
  return same(was, from) ? is : applyChanges(from, diff(was, is), is);
}

/**
 * The first position from `from` on where the history can be cut so that every
 * commit above was made on all of those below, directly or not.
 */
function parted(history: Revision[], from: number): number {
  for (let k = from; k < history.length; k++) {
    const tops = heads(history.slice(k));
    const onAll = new Set<string>();
    for (let i = k - 1; i >= 0; i--) {
      const { parents } = history[i];
      if (!parents || tops.every((t) => parents.includes(t)) || parents.some((x) => onAll.has(x))) onAll.add(identityOf(history[i]));
      else break;
    }
    if (onAll.size === k) return k;
  }
  return history.length;
}

/** How many ways to settle earlier merges are tried. Each takes a checksum of the whole design. */
const TRIES = 200;

/**
 * The committed design taken back to what one commit left. After two Git
 * branches were merged that is without the commits beside it: everything is
 * undone down to where the branches parted, and what the commit was made on is
 * done again. Where two of those changed one value, whoever merged them chose,
 * and only the checksum in the commit can tell how. Undefined when a commit
 * that is in the way did not record its changes, or when no choice fits.
 */
export interface Past { history: Revision[]; committed: AnyDesign; oldNames?: Project['oldNames'] }

export function rewindTo(p: Past, index: number): Rewind | undefined {
  const { history } = p;
  const target = history[index];
  const alone = inOneLine(history)[index];
  const last = alone ? index - 1 : parted(history, index + 1) - 1;
  const d = new Rewind(keptDesign(p.committed), p.oldNames);
  for (let i = 0; i <= last; i++) {
    if (!history[i].changes) return undefined;
    d.undo(history[i]);
  }
  if (alone) return d;
  const places = placesOf(history);
  const before = madeOn(history, index, places);
  const again = history.map((r, i) => ({ r, i })).slice(index, last + 1).filter(({ i }) => i === index || before.has(i)).reverse();
  for (const { r } of again) d.redo(r);
  if (!target.design || d.left(target)) return d;

  /** For each value that commits beside each other changed, all that any of them made of it. */
  const choices = new Map<string, Map<string, Change[]>>();
  const ofForm = again.filter(({ r }) => formOf(r) === formOf(target));
  for (const x of ofForm) {
    for (const c of x.r.changes!) {
      const touch = ofForm.map((y) => ({ ...y, own: y.r.changes!.filter((o) => overlapping(o, c)) })).filter((y) => y.own.length);
      if (!touch.some((y) => y.i < x.i && !madeOn(history, y.i, places).has(x.i))) continue;
      const key = JSON.stringify(c.path);
      const made = choices.get(key) ?? new Map<string, Change[]>();
      for (const { own } of touch) for (const way of [own, own.map((o) => ({ ...o, after: o.before }))]) made.set(JSON.stringify(way.map((o) => [o.path, o.after])), way);
      choices.set(key, made);
    }
  }
  const lists = [...choices.values()].map((m) => [...m.values()]);
  const ways = lists.reduce((n, l) => n * l.length, 1);
  if (!lists.length || ways > TRIES) return undefined;
  for (let way = 0; way < ways; way++) {
    let rest = way;
    const chosen = lists.flatMap((l) => { const c = l[rest % l.length]; rest = Math.floor(rest / l.length); return c; });
    const tried = d.with(chosen, target);
    if (tried.left(target)) return tried;
  }
  return undefined;
}

/** The committed design that a commit was made on: of all its parents together, as they were merged. */
export function designBefore(p: Past, index: number): Design | undefined {
  if (!p.history[index].changes) return undefined;
  const d = rewindTo(p, index);
  d?.undo(p.history[index]);
  return d && designRead(d.design);
}

/** A checksum of the whole design takes time, so only the newest records are checked by it. */
const SUMS_CHECKED = 20;
/** Records to go through for all of them from which it is done in steps: about a third of a second. By size, so that a project always behaves the same. */
const MANY = 60_000;
export const longHistory = ({ history, committed: d }: Project): boolean =>
  !!d && history.slice(0, SUMS_CHECKED).filter((r) => r.design).length * (d.signals.length + d.messages.length + d.realizations.length + d.mappings.length) >= MANY;

export interface HistoryProblem {
  /** What is wrong and with which record, whatever the wording. */
  about: string;
  text: string;
}

/**
 * Where the history does not explain the committed design, as after a Git
 * merge that was settled by hand and lost a record. In words for the user.
 */
export function historyProblems(p: Project): HistoryProblem[] {
  const steps = historySteps(p);
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

/**
 * The same, with a stop before each checksum of the whole design, for whoever has something else to do in between. Where it
 * stops with a text, in pieces, the checksum of that can be handed in, from whoever has a faster way. Without one it is worked out here.
 */
export function* historySteps(p: Project): Generator<string[] | undefined, HistoryProblem[], string | undefined> {
  const { history, committed, oldNames } = keptToShow(p);
  const out: HistoryProblem[] = [];
  const say = (kind: string, r: Revision, text: string) => out.push({ about: `${kind}/${identityOf(r)}`, text });
  const name = (r: Revision) => labelOf(history, r);
  const ids = new Set(history.map(identityOf));
  const seen = new Set<string>();
  for (const r of history) {
    if (seen.has(identityOf(r))) say('twice', r, `${name(r)} is in the history more than once.`);
    seen.add(identityOf(r));
  }
  for (const r of history) if (r.parents?.some((x) => !ids.has(x))) say('parent', r, `${name(r)} was made on a commit that is no longer in the history.`);

  const d = new Rewind(committed, oldNames);
  const line = inOneLine(history);
  const places = placesOf(history);
  const found = new Map<number, Set<number>>();
  const below = (i: number) => {
    const known = found.get(i) ?? madeOn(history, i, places);
    found.set(i, known);
    return known;
  };
  /** Commits on other Git branches that changed the same value, or a part of it. */
  const rivals = (i: number, c: Change) =>
    history.flatMap((x, k) => (k === i || line[k] || below(i).has(k) || below(k).has(i) ? [] : (x.changes ?? []).filter((y) => overlapping(c, y)).map((y) => ({ k, x, y }))));
  let sums = SUMS_CHECKED;
  for (const [i, r] of history.entries()) {
    if (!r.changes) break;
    if (sums > 0 && r.design && line[i]) {
      sums -= 1;
      const pieces = d.pieces(r);
      if (!d.left(r, (yield pieces) ?? sha256(pieces.join('')))) {
        say('design', r, `The committed design is not what ${name(r)} left. A change came in without a commit record, or its record was lost.`);
        sums = 0;
      }
    } else if (sums > 0 && r.design) {
      sums -= 1;
      yield undefined;
      const then = rewindTo({ history, committed, oldNames }, i);
      if (!then && history.slice(i).every((x) => x.changes || !x.parents)) say('version', r, `The design that ${name(r)} left cannot be worked out any more. A change came in without a commit record, or its record was lost.`);
    }
    const wrong = d.mismatch(r, (c) => {
      if (line[i]) return false;
      const others = rivals(i, c);
      if (!others.length) return false;
      // Whoever merged the branches chose. That is looked at once, with the first of the commits, while nothing of it is undone.
      if (others.every(({ k }) => k > i) && !others.some(({ x, y }) => d.has(x, y))) {
        say('settled', r, `${name(r)} and ${name(others[0].x)} both changed ${c.path.join(' › ')} on two Git branches, and the committed design holds neither value. It has no commit record.`);
      }
      return true;
    });
    if (wrong) {
      say('value', r, `${name(r)} does not agree with the committed design at ${wrong.path.join(' › ')}. Versions before it cannot be relied on.`);
      break;
    }
    d.undo(r);
  }
  return out;
}

export interface ProjectMerge {
  merged: Project;
  conflicts: Conflict[];
  /** What happened to commit records that the user should know. */
  notes: string[];
}

/** Marks of who changed what are made on saving, so there is never one of our own to combine: the stored ones hold. */
const withoutCommits = ({ history: _history, committed: _committed, lastChanged: _marks, integrationNewer: _newer, blockPlaces: _places, ...rest }: StoredProject) => ({ ...rest, ...listsOf(rest) });

/**
 * What a removed block was called last is only a note, by which its number is never given again. Where both removed one and called
 * it differently, the stored note holds: nobody could answer that question.
 */
function goneAsStored<T extends Pick<StoredProject, 'removedIds'>>(local: T, disk: StoredProject): T {
  const other = Object.entries(local.removedIds ?? {}).filter(([id, name]) => /^ICD-(BLK|BTY)-/.test(id) && (disk.removedIds?.[id] ?? name) !== name);
  return other.length ? { ...local, removedIds: { ...local.removedIds, ...Object.fromEntries(other.map(([id]) => [id, disk.removedIds![id]])) } } : local;
}

/** The committed design before, between and after the given newest records, oldest first. Undefined when they do not lead there. */
export function statesOf(p: StoredProject, newest: Revision[]): InstanceDesign[] | undefined {
  const out = [p.committed];
  const d = new Rewind(p.committed, p.oldNames);
  for (const [i, r] of newest.entries()) {
    if (p.history[i] !== r || !r.changes || d.mismatch(r)) return undefined;
    d.undo(r);
    out.unshift(d.design);
  }
  return out;
}

/** How many of the things that do not fit are named. */
const FIRST = 5;
/** How many are named that refer to one thing that is not there. */
const NAMED = 12;
/** Parts are not known by a name of their own. */
const PARTS = new Set(['output', 'input', 'encoding', 'frame', 'realization']);
/** References that lead nowhere, by what is not there. */
const nowhereIn = (found: Found[], which: (x: Found) => boolean = asksAbout): string[] => {
  const by = new Map<string, { to: string; id: string; items: Set<string> }>();
  for (const x of found.filter(which)) { const one = by.get(`${x.to} ${x.id}`) ?? { to: x.to, id: x.id, items: new Set() }; by.set(`${x.to} ${x.id}`, one); one.items.add(x.record[0] === 'mappings' ? x.item : x.record[1]); }
  return [...by.values()].map(({ to, id, items }) => `${list([...[...items].slice(0, NAMED), ...(items.size > NAMED ? [`${items.size - NAMED} more`] : [])])} ${items.size === 1 ? 'names' : 'name'} ${/^ICD-/.test(id) && !PARTS.has(to) ? '' : `the ${to} `}${id}, which does not exist.`);
};
/** IDs for parts of a definition, passing over those that either side has or had. */
function partIds(...all: StoredProject[]): NewId {
  let give: NewId | undefined;
  return (kind, within) => (give ??= newIdFor(() => { throw new Error('Only parts are numbered here.'); }, new Set(all.flatMap((p) => [...JSON.stringify(p).matchAll(/ICD-(?:DEF|IFC)-[\w.-]+/g)].map((m) => m[0])))))(kind, within);
}

/** `to` was made from `from`; gives the same step made on `at`. `side` says which of the two holds where both changed one thing. */
function rebase(from: InstanceDesign, to: InstanceDesign, at: InstanceDesign, side: (c: Conflict) => 'local' | 'disk'): InstanceDesign {
  if (same(from, at)) return to;
  const one = oneValues(from, to, at);
  const whole = [...releasedBeside(from, to, at), ...one.whole];
  const units = [...sourceUnits(from, to, at), ...one.units];
  // As the working copy is mended, so that no frame is left as a change that nobody made.
  return withoutDescription(mended(mergeWhole(from, to, at, side, whole, units).merged), [to, at]);
}

/**
 * What a commit holds where somebody else committed another value first. The later commit holds where that was a question,
 * whatever the answer: a stored value that was kept is then a pending change. Where nothing was asked, only one of the two
 * changed the working copy, and the commit follows that. So it never brings back, unasked, what the other person removed.
 */
const sideOf = (work: { merged: object; conflicts: Conflict[] }) => {
  const asked = work.conflicts.flatMap((c) => [c, ...(c.also ?? [])]);
  return (c: Conflict): 'local' | 'disk' => {
    if (asked.some((x) => overlapping(x, c))) return 'local';
    const now = valueAt(work.merged, c.path);
    const removed = (c.local === undefined) !== (c.disk === undefined);
    return (removed ? (now === undefined) === (c.disk === undefined) : same(now, c.disk)) ? 'disk' : 'local';
  };
};

/** What a commit changes on top of somebody else's that it did not before, and what it does not change any more, apart from what a question was about. */
function otherwise(rev: string, own: Change[], now: Change[], next: InstanceDesign, work: { conflicts: Conflict[] }): MergeNote[] {
  const asked = work.conflicts.flatMap((c) => [c, ...(c.also ?? [])]);
  const names = (cs: Change[]) => {
    const all = [...new Map(cs.map((c) => [c.path.slice(0, 2).join('/'), c] as const)).values()].map((c) => called(c.path.slice(0, 2), valueAt(next, c.path.slice(0, 2)) ?? c.before ?? c.after));
    return list(all.length > FIRST + 1 ? [...all.slice(0, FIRST), `${all.length - FIRST} more`] : all);
  };
  const open = (c: Change) => !asked.some((x) => overlapping(x, c));
  const more = now.filter((c) => open(c) && !own.some((x) => overlapping(x, c)));
  const less = own.filter((c) => open(c) && !same(valueAt(next, c.path), c.after) && !now.some((x) => overlapping(x, c)));
  return noted('commit differs', [
    ...(more.length ? [`Your commit ${rev} now also changes ${names(more)}, to fit what someone else stored.`] : []),
    ...(less.length ? [`Your commit ${rev} no longer has what it changed in ${names(less)}, because someone else changed or removed that after you both had it.`] : []),
  ]);
}

/** Labels for records about to go on top of a stored history. Stored labels stay as they are, and so does one that a baseline names. */
function relabel(mine: Revision[], stored: Revision[], cited: Set<string>): string[] {
  const all = [...stored];
  return [...mine].reverse().map((r) => {
    const rev = cited.has(r.rev) || numberOf(r.rev) >= numberOf(nextRevision(all)) ? r.rev : nextRevision(all);
    all.push({ ...r, rev });
    return rev;
  }).reverse();
}

/**
 * Combines unsaved work with a version someone else stored. Commit records are
 * never a matter of choice: all of them are kept, the stored ones first and
 * the unsaved ones on top, as if they had been made there. Each of those then
 * records what it changes in the stored design, so that every past version can
 * still be rebuilt. Where both committed a different value, the later commit
 * holds in the committed design, and `choose` settles the working copy; if the
 * stored value is kept there, going back to it is a pending change. Works on, and
 * gives, projects in stored form, so that a rename meets no edit of the same record. What is combined is the records, and
 * the conflicts name those.
 */
export function mergeProjects(before: Project, ours: Project, theirs: Project, choose: Record<string, 'local' | 'disk'> = {}): ProjectMerge {
  const { merged, conflicts, notes } = mergeNoted(before, ours, theirs, choose);
  return { merged, conflicts, notes: notes.filter((n) => !n.unsaid).map((n) => n.text) };
}

/** The same, with what each note is about, for `together`. `own` is our version with the IDs that it has in the merged one. */
export function mergeNoted(before: Project, ours: Project, theirs: Project, choose: Record<string, 'local' | 'disk'> = {}): { merged: Project; conflicts: Conflict[]; notes: MergeNote[]; own: StoredProject } {
  const made = combined(before, ours, theirs, choose);
  const { conflicts, notes } = made;
  const both = integrationBeside(made.merged, before, ours, theirs, notes);
  const [base, own, disk] = [before, ours, theirs].map((p) => designOfStored(kept(p)));
  const codes = withFreeCodes(kept(before), kept(theirs), both);
  // One may have taken a frame out of a definition while the other sent it once more.
  const lost: Note[] = [];
  const whole = withoutDescription(mended(designOfStored(codes.project), lost), [own, disk], lost);
  const say = inWords([whole, own, disk, base]);
  const missed = noted('left behind', leftBehind(base, own, disk, whole).map((x) => `${x.by ?? x.message} ${x.by ? 'sends' : 'uses'} ${x.to} now, which does not have what was changed in ${x.from} at the same time.`));
  const merged = opened(whole === designOfStored(codes.project) ? codes.project : { ...codes.project, ...whole });
  // One removed something, and the other made something new with it. Each is named, and Checks gives an error for it.
  const settled = conflicts.every((c) => choose[conflictId(c)]);
  const renumbered = made.own === kept(ours) ? own : designOfStored(made.own);
  const blocks = settled ? blocksBeside(kept(before), made.own, kept(theirs), merged) : [];
  // What a block names and that is gone is said there, with who did it.
  const inBlocks = (x: Found) => blocks.some((n) => n.about?.some((id) => id === x.record[1] || id.startsWith(`${x.record[1]}-`)) && n.about.some((id) => x.id === id || x.id.startsWith(`${id}-`)));
  const gone = settled ? newlyDangling(whole, own, disk) : [];
  const loose = gone.filter((x) => !inBlocks(x));
  // Nothing is new in a committed design that is the stored one.
  const early = settled && both.committed !== kept(theirs).committed ? newlyDangling(both.committed, own, disk, whole, ...[ours, theirs].map((p) => kept(p).committed)).filter((x) => !inBlocks(x)) : [];
  const wrong = wrongTogether(own, disk, whole, renumbered).filter((x) => !gone.length || !/which does not exist\.$/.test(x.text));
  const some = (xs: typeof wrong) => [...xs.slice(0, FIRST).map((x) => x.text), ...(xs.length > FIRST ? [`And ${xs.length - FIRST} more.`] : [])];
  const unfit = [...nowhereIn(loose), ...some(wrong)];
  // With another ID, what led nowhere in our version reads as something new. Of what the two did together, all counts, also what a save by itself does not ask about.
  const apart = (found: Found[], ...of: InstanceDesign[]) => { const were = new Set(found.length && renumbered !== own ? of.flatMap((d) => referencesOf(d, 'dangling')).map((x) => x.key) : []); return nowhereIn(found, (x) => !were.has(x.key)); };
  const caused = [...apart(loose, renumbered), ...some(wrong.filter((x) => x.caused))];
  const together = `Together the two versions do not fit yet, see Checks: ${unfit.join(' ')}`;
  // What had no place in one of the two versions alone is taken out here as well.
  const had = new Set(lost.length ? [renumbered, disk].flatMap((d) => { const alone: Note[] = []; withoutDescription(mended(d, alone), [], alone); return alone.map((n) => `${n.kind}/${n.record}`); }) : []);
  const told: MergeNote[] = [
    ...made.told, ...lost.map((n) => ({ kind: 'value lost' as const, text: n.text, caused: had.has(`${n.kind}/${n.record}`) ? [] : [say(n.text)] })), ...missed,
    ...blocks.map(({ about: _, ...n }) => n),
    ...(unfit.length || caused.length ? [{ kind: 'unfit' as const, text: together, caused: caused.map(say), ...(unfit.length ? {} : { unsaid: true as const }) }] : []),
  ];
  const inCommitted = (x: string) => `In the committed design, ${x} Commit the pending changes to end that.`;
  const [open, by] = [nowhereIn(early), apart(early, renumbered, made.own.committed)];
  told.push(...noted('unfit committed', open.map(inCommitted)).map((n, i) => ({ ...n, caused: i ? [] : by.map((x) => say(inCommitted(x))) })));
  if (!open.length && by.length) told.push({ kind: 'unfit committed', text: inCommitted(by.join(' ')), caused: by.map((x) => say(inCommitted(x))), unsaid: true });
  return { merged, conflicts, notes: [...notes, ...noted('new code', codes.notes), ...told.map((n) => ({ ...n, text: say(n.text) }))], own: made.own };
}

/** So many faults of the software blocks are asked about one by one. */
const BLOCKS_ASKED = 12;
/** What the two did to the software blocks together. Nothing where only one of them touched those, as the result is then what that person had. */
function blocksBeside(base: StoredProject, own: StoredProject, disk: StoredProject, merged: Project): (MergeNote & { about?: string[] })[] {
  const untouched = (a: InstanceDesign, b: InstanceDesign) => same(a.blocks, b.blocks) && same(a.blockTypes, b.blockTypes);
  const out: (MergeNote & { about?: string[] })[] = [];
  const take = (kind: 'blocks unfit' | 'blocks unfit committed', found: WrongTogether[], how: (text: string) => string = (x) => x, where = '') => {
    out.push(...found.slice(0, BLOCKS_ASKED).map((x) => ({ kind, text: how(x.text), block: where + x.key, about: x.about })));
    if (found.length > BLOCKS_ASKED) out.push({ kind, text: how(`And ${found.length - BLOCKS_ASKED} more in the software blocks, see Checks.`), block: where + found[BLOCKS_ASKED].key, about: found.slice(BLOCKS_ASKED).flatMap((x) => x.about) });
  };
  const beside = (...d: InstanceDesign[]) => !untouched(d[0], d[1]) && !untouched(d[0], d[2]);
  let asked: WrongTogether[] = [];
  if (beside(designOfStored(base), designOfStored(own), designOfStored(disk))) {
    const [mine, theirs] = [own, disk].map(opened);
    take('blocks unfit', (asked = blocksWrongTogether(mine, theirs, merged)));
    out.push(...noted('block order', orderOfTheOther(mine, theirs, merged)));
  }
  // What is committed can be released, also while the pending changes put it right.
  if (beside(base.committed, own.committed, disk.committed)) {
    const [mine, theirs, both] = [own, disk, kept(merged)].map((p) => opened({ ...p, ...p.committed }));
    const open = blocksWrongTogether(mine, theirs, both).filter((x) => !asked.some((y) => y.key === x.key));
    take('blocks unfit committed', open, (text) => `In the committed design: ${text} Commit the pending changes to end that.`, IN_COMMITTED);
  }
  return out;
}

/**
 * The release policy and the rule that is written along with it are one value where both people touched them: rules of one
 * and of the other make a policy that nobody chose.
 */
function policyUnit(base: StoredProject, ...both: StoredProject[]): string[][][] {
  const parts = ['releasePolicy', 'missingApprovals'] as const;
  const touched = both.every((p) => parts.some((k) => !same(p[k], base[k])));
  return touched && [base, ...both].some((p) => p.releasePolicy !== undefined) ? [parts.map((k) => [k])] : [];
}

/** Each list of names is one value: half of the names of one build and half of another are those of none. */
const listsOfNames = (...of: Pick<Project, 'symbolLists'>[]): string[][] => of.flatMap((p) => p.symbolLists ?? []).map((x) => ['symbolLists', x.id]);

/** Integration data in the form it is stored in. Whether it can be read at all is a matter of what is stored, not of what was here. */
function integrationBeside(merged: StoredProject, before: Project, ours: Project, theirs: Project, notes: MergeNote[]): StoredProject {
  const next: StoredProject = tidied({ ...merged, integrationNewer: theirs.integrationNewer });
  if (theirs.integrationNewer === undefined) {
    delete next.integrationNewer;
    // One deleted the endpoint, and the other gave it a list: nothing could show that list, or remove it.
    const left = next.symbolLists?.filter((x) => !allTargets(next).some((t) => t.id === x.id)) ?? [];
    if (!left.length) return next;
    notes.push({ kind: 'names lost', text: `The list of names of ${list(left.map((x) => recordName([before, ours, theirs], 'symbolLists', x.id)))} is not kept, because the endpoint was deleted at the same time.` });
    return tidied({ ...next, symbolLists: next.symbolLists!.filter((x) => !left.includes(x)) });
  }
  for (const key of INTEGRATION_KEYS) delete next[key];
  if (integrationChecksum(before) !== integrationChecksum(ours)) notes.push({ kind: 'integration lost', text: 'The stored integration data is now from a newer version of ICD Workbench. Your unsaved edits of software endpoints, signal bindings and configurations could not be combined with it, and are not kept.' });
  return next;
}

function combined(before: Project, ours: Project, theirs: Project, choose: Record<string, 'local' | 'disk'>): { merged: StoredProject; conflicts: Conflict[]; notes: MergeNote[]; told: MergeNote[]; own: StoredProject } {
  const [base, given, disk] = [before, ours, theirs].map(kept);
  const free = withFreeIds(base, given, disk);
  const signals = withFreeSignalIds(base, free.project, disk);
  const parts = withFreeParts(base, signals.project, disk);
  // Its commits are still those that led to its own design, so they are followed before anything is turned.
  const { turn, notes: turned } = beside(base, parts.project, disk, partIds(base, parts.project, disk));
  const [working, committedNow] = [turn(parts.project, base), turn(parts.project.committed, base.committed)];
  const local = working === parts.project && committedNow === parts.project.committed ? parts.project : { ...working, committed: committedNow };
  const one = oneValues(base, local, disk);
  const work = mergeWhole(withoutCommits(base), goneAsStored(withoutCommits(local), disk), withoutCommits(disk), choose, [...releasedBeside(base, local, disk), ...listsOfNames(base, disk), ...one.whole], [...sourceUnits(base, local, disk), ...one.units, ...policyUnit(base, local, disk)]);
  const places = placesMerged(base, local, disk, work.merged);
  const marks = { ...(disk.lastChanged ? { lastChanged: disk.lastChanged } : {}), ...(places.length ? { blockPlaces: places } : {}) };
  const own = parts.project;
  const notes: MergeNote[] = [...noted('new checksum', free.notes), ...noted('new ID', free.moved).map((n) => ({ ...n, unsaid: true as const })), ...noted('new ID', signals.notes), ...noted('new checksum', parts.notes), ...turned];
  const stored = new Set(disk.history.map(identityOf));
  const known = new Set(base.history.map(identityOf));
  const gone = missingFrom(base.history, disk.history);
  if (gone.length) notes.push({ kind: 'history gone', text: `The stored history no longer holds ${gone.join(', ')}.` });

  const mine = local.history.filter((r) => !stored.has(identityOf(r)) && !known.has(identityOf(r)));
  if (!mine.length && same(base.committed, local.committed)) {
    return { merged: { ...work.merged, ...marks, history: disk.history, committed: disk.committed }, conflicts: work.conflicts, notes, told: noted('answer', [...work.told, ...madeForAnother(local, disk, work.merged as StoredProject, work.conflicts, choose)]), own };
  }

  const released = local.baselines.filter((b) => !disk.baselines.some((x) => x.id === b.id && x.label === b.label));
  const labels = relabel(mine, disk.history, new Set(released.flatMap((b) => (b.revision ? [b.revision] : []))));
  mine.forEach((r, i) => {
    if (labels[i] !== r.rev) notes.push({ kind: 'new label', text: `Your commit ${r.rev} is now ${labels[i]}, because someone else stored theirs first.` });
    else if (disk.history.some((h) => h.rev === r.rev)) notes.push({ kind: 'new label', text: `Your commit ${r.rev} keeps its label because a baseline names it, though another ${r.rev} is stored.` });
  });

  const states = mine.length ? statesOf(parts.project, mine)?.map((d) => turn(d, base.committed)) : undefined;
  if (!states) {
    // The unsaved records do not explain the unsaved design, so there is nothing to work it out from: ask.
    const own = Object.fromEntries(Object.entries(choose).flatMap(([id, side]) => (id.startsWith('committed/') ? [[id.slice('committed/'.length), side]] : [])));
    const halves = oneValues(base.committed, local.committed, disk.committed);
    const { merged, conflicts: asked } = mergeWhole(base.committed, local.committed, disk.committed, own, halves.whole, [...sourceUnits(base.committed, local.committed, disk.committed), ...halves.units]);
    const early = <C extends { path: string[] }>(c: C): C => ({ ...c, path: ['committed', ...c.path] });
    const conflicts = asked.map((c) => ({ ...early(c), ...(c.also ? { also: c.also.map(early) } : {}) }));
    const history = [...mine.map((r, i) => ({ ...r, rev: labels[i] })), ...disk.history];
    return { merged: { ...work.merged, ...marks, committed: merged, history }, conflicts: [...work.conflicts, ...conflicts], notes, told: noted('answer', work.told), own: parts.project };
  }

  let committed = disk.committed;
  let history = disk.history;
  const side = sideOf(work);
  const told = noted('answer', [...work.told, ...madeForAnother(local, disk, work.merged as StoredProject, work.conflicts, choose)]);
  for (let i = mine.length - 1; i >= 0; i--) {
    const [from, to] = [states[mine.length - 1 - i], states[mine.length - i]];
    const parents = heads(history);
    const next = rebase(from, to, committed, side);
    const asMade = local === given && same(from, committed) && same(parents, mine[i].parents) && labels[i] === mine[i].rev;
    const changes = asMade ? mine[i].changes! : diff(committed, next);
    if (!asMade) told.push(...otherwise(labels[i], diff(from, to), changes, next, work));
    history = [asMade ? mine[i] : { ...mine[i], rev: labels[i], format: FORM, parents, changes, design: designSum(next) }, ...history];
    committed = next;
  }
  // A release keeps its own copy and its checksum, and an approval the checksum it was given for. The commit is another one now.
  mine.forEach((r, i) => {
    const now = history[i].design;
    if (!r.design || now === r.design) return;
    const names = released.filter((b) => b.checksum === r.design).map((b) => b.label);
    if (names.length) notes.push({ kind: 'release differs', text: `Your release ${list(names)} stays as you made it. Commit ${labels[i]} now holds what someone else stored as well, so it is not the same as the release any more.` });
    const roles = (local.approvalRecords ?? []).filter((a) => a.checksum === r.design && !disk.approvalRecords?.some((x) => same(x, a))).map((a) => a.role);
    if (roles.length) notes.push({ kind: 'release differs', text: `Your approval as ${list([...new Set(roles)])} was for what you had committed, and does not count for the two together.` });
  });
  // The order of these says nothing, so it is not left as a change to commit.
  const ordered = { ...work.merged, subscriptions: inOrderOf(committed.subscriptions, work.merged.subscriptions, 'subscriptions'), mappings: inOrderOf(committed.mappings, work.merged.mappings, 'mappings') };
  const merged: StoredProject = { ...ordered, ...marks, history, committed };
  const overruled = work.conflicts.filter((c) => choose[conflictId(c)] === 'disk' && !same(valueAt(committed, c.path), valueAt(disk.committed, c.path)));
  if (overruled.length) notes.push({ kind: 'answer', text: 'You kept a stored value over one you had committed. It is now a pending change, to commit with a message.' });
  return { merged, conflicts: work.conflicts, notes, told, own };
}

/** Records that were in one version of the history and are not in the next, by label. */
export const missingFrom = (before: Revision[], after: Revision[]): string[] => {
  const have = new Set(after.map(identityOf));
  return before.filter((r) => !have.has(identityOf(r))).map((r) => labelOf(before, r));
};
