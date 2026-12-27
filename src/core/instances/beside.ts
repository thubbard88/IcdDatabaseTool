import { nextLabel } from './labels';
import { revisionSum, type AnyRevision } from './edit';
import { recordProblems } from '../stored/validate';
import { instanceFindings } from './findings';
import { usesInstances } from './shown';
import { canonical } from '../sha256';
import type { InstanceDesign, NewId } from './types';

/**
 * What two people did to the same definitions and interfaces beside each other. A merge of values alone would put an edit
 * into what the other released, or leave two revisions with one label.
 */

type Shared = Pick<InstanceDesign, 'definitions' | 'interfaces'>;
type Owner = { id: string; revisions: AnyRevision[] };
const KINDS = ['definitions', 'interfaces'] as const;
const ownersOf = (d: Shared, kind: (typeof KINDS)[number]) => d[kind] as Owner[];
/** By ID, to look one up for each of many. Of two with one ID it is the first, as a search would find. */
const ownersById = (d: Shared, kind: (typeof KINDS)[number]): Map<string, Owner> => new Map([...ownersOf(d, kind)].reverse().map((x) => [x.id, x]));
const content = ({ id: _i, label: _l, state: _s, released: _r, basedOn: _b, origin: _from, ...x }: AnyRevision) => canonical(x);
const called = (r: AnyRevision) => `${r.name} ${r.label}`;

export interface Beside {
  /** One version of our own work, made fit to go on top of what is stored. `was` is what that version was made on. */
  turn<D extends Shared>(d: D, was: Shared): D;
  notes: string[];
}

/**
 * How `local` has to change before it is merged into `disk`:
 * - A revision that was released there meanwhile stays as it was released. Our edits of it go into a new working revision,
 *   which nobody uses yet.
 * - Two new revisions of one definition with the same label: ours gets the next one.
 */
export function beside(base: Shared, local: Shared & { committed: Shared }, disk: Shared & { committed: Shared }, newId: NewId): Beside {
  const notes: string[] = [];
  const turns: { kind: (typeof KINDS)[number]; owner: string; work: (x: Owner, was: Owner | undefined) => Owner }[] = [];
  const gone: { kind: (typeof KINDS)[number]; owner: Owner; release: string }[] = [];
  for (const kind of KINDS) {
    const [was, own, committed] = [base, local, local.committed].map((d) => ownersById(d, kind));
    for (const theirs of ownersOf(disk, kind)) {
      const [before, mine, early] = [was, own, committed].map((x) => x.get(theirs.id));
      const taken = [...theirs.revisions, ...(before?.revisions ?? []), ...(mine?.revisions ?? []), ...(early?.revisions ?? [])].map((r) => ({ label: r.label }));
      const label = (from: string) => { const next = nextLabel(taken, from); taken.push({ label: next }); return next; };

      for (const r of theirs.revisions) {
        const old = before?.revisions.find((x) => x.id === r.id);
        if (r.state !== 'released' || !old || old.state === 'released') continue;
        const known = new Set([content(old), content(r)]);
        const by = r.released ? ` by ${r.released.by}` : '';
        if (!mine?.revisions.some((x) => x.id === r.id)) {
          gone.push({ kind, owner: before!, release: r.id });
          notes.push(`${called(r)} was released${by} meanwhile, so it stays, though you removed it.`);
        }
        const changed = [mine, early].flatMap((x) => x?.revisions.filter((y) => y.id === r.id && !known.has(content(y))) ?? []);
        const fresh = changed.length ? { id: newId('revision', theirs.id), label: label(r.label) } : undefined;
        if (fresh) notes.push(`${called(r)} was released${by} meanwhile, so it stays as it was released. Your edits of it are in ${changed[0].name} ${fresh.label}, which no LRU uses yet.`);
        const own = mine?.revisions.find((x) => x.id === r.id);
        if (!fresh && own?.state === 'released' && content(own) !== content(r)) notes.push(`You and someone else both released ${called(r)}. The other one${by} was stored first and is not the same, so that one stays. Look at whether it is what you want.`);
        turns.push({ kind, owner: theirs.id, work: (x, was) => {
          const at = x.revisions.findIndex((y) => y.id === r.id);
          const own = x.revisions[at];
          // Where the version we started from does not have it, ours came with it, and is the one that is stored now.
          const instead = was?.revisions.find((y) => y.id === r.id) ?? r;
          if (at < 0 || own === instead) return x;
          const { released: _released, ...edited } = own;
          const extra = fresh && !known.has(content(own)) ? [{ ...edited, ...fresh, state: 'working' as const, basedOn: r.id }] : [];
          return { ...x, revisions: [...x.revisions.slice(0, at), instead, ...x.revisions.slice(at + 1), ...extra] };
        } });
      }

      // Two new records with one number are not one record: which of them stays is asked.
      if (!before) continue;
      const isNew = (x: AnyRevision) => !before.revisions.some((y) => y.id === x.id);
      for (const r of [...(mine?.revisions ?? []), ...(early?.revisions.filter((x) => !mine?.revisions.some((y) => y.id === x.id)) ?? [])].filter(isNew)) {
        if (!theirs.revisions.some((x) => x.id !== r.id && isNew(x) && x.label === r.label)) continue;
        const to = label(r.label);
        notes.push(`Your ${called(r)} is ${to} now, because someone else stored a ${r.label} first.`);
        turns.push({ kind, owner: theirs.id, work: (x) => ({ ...x, revisions: x.revisions.map((y) => {
          if (y.id !== r.id || y.label !== r.label) return y;
          const next = { ...y, label: to };
          return next.released ? { ...next, released: { ...next.released, checksum: revisionSum(next) } } : next;
        }) }) });
      }
    }
  }
  return {
    notes,
    turn: <D extends Shared>(d: D, was: Shared): D => {
      const next = { ...d };
      for (const kind of KINDS) {
        const mine = turns.filter((t) => t.kind === kind);
        let owners = ownersOf(d, kind);
        if (mine.length) {
          const turned = owners.map((x) => mine.reduce((y, t) => (t.owner === y.id ? t.work(y, ownersOf(was, kind).find((z) => z.id === y.id)) : y), x));
          if (turned.some((x, i) => x !== owners[i])) owners = turned;
        }
        for (const g of gone) {
          const had = g.kind === kind ? ownersOf(was, kind).find((x) => x.id === g.owner.id) : undefined;
          const at = had?.revisions.findIndex((r) => r.id === g.release) ?? -1;
          if (!had || at < 0 || owners.find((x) => x.id === had.id)?.revisions.some((r) => r.id === g.release)) continue;
          owners = owners.some((x) => x.id === had.id)
            ? owners.map((x) => (x.id === had.id ? { ...x, revisions: [...x.revisions.slice(0, at), had.revisions[at], ...x.revisions.slice(at)] } : x))
            : [...owners, { ...had, revisions: [had.revisions[at]] }];
        }
        if (owners !== ownersOf(d, kind)) (next as Record<string, unknown>)[kind] = owners;
      }
      return KINDS.some((k) => next[k] !== d[k]) ? next : d;
    },
  };
}

/**
 * The revisions that one side released and the other changed. Each is one value then: a release covers all of it, so
 * there is no taking half from each.
 */
export function releasedBeside(base: Shared, local: Shared, disk: Shared): string[][] {
  return KINDS.flatMap((kind) => {
    const sides = [local, disk].map((d) => ownersById(d, kind));
    return ownersOf(base, kind).flatMap((x) => x.revisions.filter((r) => {
      if (r.state === 'released') return false;
      const both = sides.map((owners) => owners.get(x.id)?.revisions.find((y) => y.id === r.id));
      return both.every((y) => y && canonical(y) !== canonical(r)) && both.some((y) => y!.state === 'released');
    }).map((r) => [kind, x.id, 'revisions', r.id]));
  });
}

/**
 * What is wrong with the two together and with neither alone, such as a receiver of an LRU that the other removed. Also
 * what Checks says by a rule of before, which `instanceFindings` marks as known.
 */
export function wrongTogether(local: InstanceDesign, disk: InstanceDesign, merged: InstanceDesign): string[] {
  const wrong = (d: InstanceDesign) => [...instanceFindings(d).filter((f) => f.level === 'Error').map((f) => ({ key: `${f.rule}/${f.about}`, text: f.text })), ...recordProblems(d).map((x) => ({ key: `${x.item}/${x.text}`, text: x.text }))];
  const now = usesInstances(merged) ? wrong(merged) : [];
  if (!now.length) return [];
  const known = new Set([local, disk].flatMap((d) => wrong(d).map((x) => `${x.key}/${x.text}`)));
  return [...new Set(now.filter((x) => !known.has(`${x.key}/${x.text}`)).map((x) => x.text))];
}

/** An LRU that went on to another revision, while the other person changed the one it had: it does not get that change. */
export function leftBehind(base: InstanceDesign, local: InstanceDesign, disk: InstanceDesign, merged: InstanceDesign): { message: string; by?: string; from: string; to: string }[] {
  const revisions = (d: InstanceDesign) => new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  const [was, mine, theirs, now] = [base, local, disk, merged].map(revisions);
  const moved = (d: InstanceDesign) => new Map(d.messages.map((m) => [m.id, m.definition]));
  const [ours, others, after] = [local, disk, merged].map(moved);
  const changed = (d: typeof was, id: string) => { const [a, b] = [was.get(id), d.get(id)]; return !!a && !!b && content(a) !== content(b); };
  return base.messages.flatMap((m) => {
    const to = after.get(m.id);
    if (to === undefined || to === m.definition || !now.has(to)) return [];
    const missed = (ours.get(m.id) !== m.definition && changed(theirs, m.definition)) || (others.get(m.id) !== m.definition && changed(mine, m.definition));
    return missed ? [{ message: m.id, by: merged.messages.find((x) => x.id === m.id)?.publisher, from: m.definition, to }] : [];
  });
}
