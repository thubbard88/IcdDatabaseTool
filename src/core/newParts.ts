import type { StoredProject } from './stored/storedProject';
import { revisionSum, type AnyRevision } from './instances/edit';
import { partsOf } from './instances/hardware';
import type { InstanceDesign, InterfaceContent } from './instances/types';
import { list } from './routing';
import { canonical, checksum } from './sha256';

/**
 * Parts are numbered within their record: the revisions, encodings, frames, inputs, outputs and hardware of a definition or an
 * interface, and the frames of a transmission. So two people who each add one to the same record give it the same ID.
 * When their work is combined, ours gets the next free one, everywhere it is written, and both are kept. One that is stored
 * already under the ID that it got then, as the answer to that save never came, gets that ID, and is there once.
 */
const PART = /(?<![\w-])ICD-(?:(?:DEF|IFC)-[\w.]+(?:-[REOIFHMW]\d+)+|PHY-[\w.]+-F\d+)(?![\w-])/g;
const idsIn = (text: string) => new Set([...text.matchAll(PART)].map((m) => m[0]));

const hardware = ({ hardware: h }: InterfaceContent): { id: string }[] => partsOf(h).flatMap((x) => [x, ...('modes' in x ? x.modes : []), ...('wires' in x ? x.wires : [])]);
/** Each part by its ID. One that is in several revisions can say several things. */
function eachPart(designs: InstanceDesign[], add: (x: { id: string }) => void): void {
  for (const d of designs) {
    for (const r of d.definitions.flatMap((x) => x.revisions)) { add(r); for (const e of r.encodings) { add(e); e.frames.forEach(add); } }
    for (const r of d.interfaces.flatMap((x) => x.revisions)) { add(r); r.outputs.forEach(add); r.inputs.forEach(add); hardware(r).forEach(add); }
    for (const r of d.realizations) r.frames.forEach(add);
  }
}
/** What the parts say that are not among `old`. */
function saidIn(old: ReadonlySet<string>, ...designs: InstanceDesign[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  eachPart(designs, (x) => { if (!old.has(x.id)) out.set(x.id, (out.get(x.id) ?? new Set()).add(canonical(x))); });
  return out;
}
const isRevision = (id: string) => /-R\d+$/.test(id);
/** A part without its own number. */
const startOf = (id: string) => id.replace(/\d+$/, '');
const alike = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/** `local`, with other IDs for the parts it added where `disk` gave the same ones to something else. The same project when there is nothing to change. */
export function withFreeParts(base: StoredProject, local: StoredProject, disk: StoredProject): { project: StoredProject; notes: string[] } {
  // Quick to rule out: what is not touched on both sides is the same object, or reads the same.
  const old = new Set<string>();
  eachPart([base, base.committed], (x) => old.add(x.id));
  const added = (p: StoredProject) => saidIn(old, p, p.committed);
  const theirs = added(disk);
  if (!theirs.size || ![...added(local).keys()].some((id) => theirs.has(id))) return { project: local, notes: [] };

  const known = idsIn(JSON.stringify(base));
  const taken = new Set([base, local, disk].flatMap((p) => [...idsIn(JSON.stringify(p))]));
  /** What a part says, whatever it and other new parts are numbered, and a revision whatever its label is. */
  const shapeOf = (id: string, says: Set<string>): string => [...says].map((x) => {
    const text = x.replace(PART, (part) => (known.has(part) ? part : 'new'));
    return isRevision(id) ? canonical({ ...(JSON.parse(text) as object), label: '' }) : text;
  }).sort().join('\n');
  const shapes = new Map<string, string>();
  const theirShape = (id: string) => { const had = shapes.get(id) ?? shapeOf(id, theirs.get(id)!); shapes.set(id, had); return had; };
  const labelsOf = (says: Set<string>) => [...says].map((x) => (JSON.parse(x) as { label?: string }).label);
  /** Stored already, with another label, as somebody else had taken the one that it had here. `beside` gives it that one. */
  const relabelled = (id: string, says: Set<string>) => isRevision(id) && shapeOf(id, says) === theirShape(id)
    && [...theirs].some(([x, said]) => x !== id && !known.has(x) && startOf(x) === startOf(id) && labelsOf(said).some((l) => labelsOf(says).includes(l)));
  let project = local;
  const notes: string[] = [];
  /** Another new one of theirs beside the one with our ID can be ours, stored before and edited here since. Nobody but its author can tell. */
  const perhapsOurs = (id: string, had: ReadonlyMap<string, unknown>) => [...theirs.keys()].filter((x) => x !== id && !known.has(x) && !had.has(x) && startOf(x) === startOf(id));
  // Giving one another ID changes whatever names it, so that this may no longer be what the other person has.
  for (;;) {
    const ours = added(project);
    const clashes = [...ours].filter(([id, says]) => !known.has(id) && theirs.has(id) && !alike(says, theirs.get(id)!) && !relabelled(id, says))
      // What is within another goes along with it.
      .sort(([a], [b]) => a.length - b.length);
    /** What it is called there, when it is stored already. */
    const there = (id: string, says: Set<string>) => { const shape = shapeOf(id, says); return [...theirs.keys()].find((x) => x !== id && !known.has(x) && !ours.has(x) && startOf(x) === startOf(id) && theirShape(x) === shape); };
    const already = clashes.flatMap(([id, says]) => { const x = there(id, says); return x === undefined ? [] : [[id, x] as const]; })[0];
    const clash = already?.[0] ?? clashes[0]?.[0];
    if (clash === undefined) break;
    const start = startOf(clash);
    let n = 1;
    while (taken.has(`${start}${n}`)) n += 1;
    const to = already?.[1] ?? `${start}${n}`;
    const others = already ? [] : perhapsOurs(clash, ours);
    if (others.length) notes.push(`Your new part ${clash} has the ID ${to} now, beside ${list(others)}, which ${others.length > 1 ? 'are' : 'is'} stored and new as well. If one of them is an earlier version of yours, remove it.`);
    taken.add(to);
    const text = JSON.stringify(project).replace(new RegExp(`(?<![\\w-])${clash.replace(/\./g, '\\.')}(?![\\w])`, 'g'), to);
    for (const id of idsIn(text)) taken.add(id);
    project = JSON.parse(text) as StoredProject;
  }
  if (project === local) return { project, notes };
  const valid = new Set([local, local.committed].flatMap((d) => [...d.definitions, ...d.interfaces].flatMap((x) => (x.revisions as AnyRevision[]).flatMap((r) => (r.released?.checksum === revisionSum(r) ? [r.released.checksum] : [])))));
  // The checksum of a release covers the IDs. It stands in the commits as well.
  const sums = new Map([project, project.committed].flatMap((d) => [...d.definitions, ...d.interfaces].flatMap((x) => x.revisions as AnyRevision[])).flatMap((r) => {
    const sum = r.released && revisionSum(r);
    return sum === undefined || sum === r.released!.checksum || !valid.has(r.released!.checksum) ? [] : [[r.released!.checksum, sum] as const];
  }));
  if (sums.size) project = JSON.parse(JSON.stringify(project).replace(/(?<=")[0-9a-f]{64}(?=")/g, (x) => sums.get(x) ?? x)) as StoredProject;
  const baselines = project.baselines.map((b, i) => {
    if (canonical(b) === canonical(local.baselines[i]) || !b.snapshot) return local.baselines[i];
    const sum = checksum(b.snapshot);
    notes.push(`Your release ${b.label}, which is not stored yet, has a new checksum, because a part of a definition in it has another ID now.`);
    return { ...b, checksum: sum, ...(b.id && b.checksum ? { id: b.id.replace(b.checksum.slice(0, 12), sum.slice(0, 12)) } : {}) };
  });
  return { project: { ...project, baselines }, notes };
}
