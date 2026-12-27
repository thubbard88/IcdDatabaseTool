import type { StoredProject } from './stored/storedProject';
import { NUMBERS } from './newNumbers';
import { checksum } from './sha256';

/**
 * Two people who each add a device, or a bus, can be given the same ID: hardly
 * ever since numbers are drawn at random, but one of them may use an earlier
 * version, which gives the next free one. When their work is combined, the one that is not stored yet gets another
 * one, everywhere it is written. Two with the same name are taken for the
 * same thing, and get the same ID. Projects are in stored form here.
 * `moved` says in words which LRUs and buses have another one now.
 */

/** Not inside a longer ID, and not in a text that only looks like one. */
const ID = /(?<!name:|[\w-])ICD-(DEV|BUS)-(\d{1,15})(?![\w-])/g;
/** A subscription is numbered by its message and its device, and a need for sources by its signal and its device, so they move with that. */
const SUBSCRIPTION = /(?<![\w-])(ICD-(?:SUB|SRC)-[\w.]+?-)(\d{1,15})(?![\w-])/g;
const idsIn = (text: string) => new Set([...text.matchAll(ID)].map((m) => m[0]));

const namesIn = (p: StoredProject) => new Map([...p.committed.devices, ...p.committed.buses, ...p.devices, ...p.buses].map((x) => [x.id, x.name?.toLowerCase()]));

/** `local`, with other IDs for what it added where `disk` gave the same ones to something else. The same project when there is nothing to change. */
export function withFreeIds(base: StoredProject, local: StoredProject, disk: StoredProject, from = NUMBERS): { project: StoredProject; notes: string[]; moved: string[] } {
  const kept = { project: local, notes: [], moved: [] };
  const known = new Set([base, base.committed].flatMap((d) => [...d.devices, ...d.buses]).map((x) => x.id));
  const [ours, theirs] = [namesIn(local), namesIn(disk)];
  // Quick to rule out, as nearly every merge can be.
  if (![...ours.keys()].some((id) => !known.has(id))) return kept;
  const [before, mine, stored] = [base, local, disk].map((p) => JSON.stringify(p));
  const [old, taken] = [idsIn(before), idsIn(stored)];
  const added = [...idsIn(mine)].filter((id) => !old.has(id));
  const all = new Set([...old, ...taken, ...added]);
  const fresh = (id: string) => { const next = from.source(id.slice(0, 8), all)(); all.add(next); return next; };
  const next = new Map<string, string>();
  for (const id of added) {
    const name = ours.get(id);
    const twin = name === undefined ? undefined : [...theirs].find(([x, n]) => n === name && !old.has(x) && x.slice(0, 8) === id.slice(0, 8))?.[0];
    if (twin === id) continue;
    if (twin) next.set(id, twin);
    else if (taken.has(id) || [...next.values()].includes(id)) next.set(id, fresh(id));
  }
  // An ID that another one of ours has moved to has to move as well.
  for (const id of added) if (!next.has(id) && [...next.values()].includes(id) && ours.get(id) !== theirs.get(id)) next.set(id, fresh(id));
  if (!next.size) return kept;
  const project = JSON.parse(mine.replace(ID, (id) => next.get(id) ?? id).replace(SUBSCRIPTION, (id, start: string, n: string) => { const to = next.get(`ICD-DEV-${n}`); return to ? start + to.slice('ICD-DEV-'.length) : id; })) as StoredProject;
  const notes: string[] = [];
  const baselines = project.baselines.map((b, i) => {
    if (JSON.stringify(b) === JSON.stringify(local.baselines[i]) || !b.format || !b.snapshot) return local.baselines[i];
    const sum = checksum(b.snapshot);
    notes.push(`Your release ${b.label}, which is not stored yet, has a new checksum, because an LRU or bus in it has another ID now.`);
    return { ...b, checksum: sum, ...(b.id && b.checksum ? { id: b.id.replace(b.checksum.slice(0, 12), sum.slice(0, 12)) } : {}) };
  });
  const moved = [...next].flatMap(([id, to]) => {
    const name = [...project.devices, ...project.buses].find((x) => x.id === to)?.name;
    // One that is the same LRU as the stored one has its ID, and nothing else changed.
    if (name === undefined || theirs.has(to)) return [];
    const what = id.startsWith('ICD-DEV-') ? 'LRU' : 'bus';
    return [`Your new ${what} ${name} now has the ID ${to}, because someone else stored another ${what} with ${id}. All that uses it follows.`];
  });
  return { project: { ...project, baselines }, notes, moved };
}
