import { FORM } from '../../storage/names';
import type { Project } from '../model/types';
import { checksum } from './sha256';

/**
 * Two people who each add a device, or a bus, are both given the next free
 * ID. When their work is combined, the one that is not stored yet gets another
 * one, everywhere it is written. Two with the same name are taken for the
 * same thing, and get the same ID. Projects are in stored form here.
 */

/** Not inside a longer ID, and not in a text that only looks like one. */
const ID = /(?<!name:|[\w-])ICD-(DEV|BUS)-(\d{1,15})(?![\w-])/g;
const idsIn = (text: string) => new Set([...text.matchAll(ID)].map((m) => m[0]));

const namesIn = (p: Project) => new Map([...p.committed.devices, ...p.committed.buses, ...p.devices, ...p.buses].map((x) => [x.id, x.name?.toLowerCase()]));

/** `local`, with other IDs for what it added where `disk` gave the same ones to something else. The same project when there is nothing to change. */
export function withFreeIds(base: Project, local: Project, disk: Project): { project: Project; notes: string[] } {
  const kept = { project: local, notes: [] };
  const known = new Set([base, base.committed].flatMap((d) => [...d.devices, ...d.buses]).map((x) => x.id));
  const [ours, theirs] = [namesIn(local), namesIn(disk)];
  // Quick to rule out, as nearly every merge can be.
  if (![...ours.keys()].some((id) => !known.has(id))) return kept;
  const [before, mine, stored] = [base, local, disk].map((p) => JSON.stringify(p));
  const [old, taken] = [idsIn(before), idsIn(stored)];
  const added = [...idsIn(mine)].filter((id) => !old.has(id));
  const free: Record<string, number> = {};
  for (const id of [...old, ...taken, ...added]) free[id.slice(4, 7)] = Math.max(free[id.slice(4, 7)] ?? 0, Number(id.slice(8)));
  const next = new Map<string, string>();
  for (const id of added) {
    const name = ours.get(id);
    const twin = name === undefined ? undefined : [...theirs].find(([x, n]) => n === name && !old.has(x) && x.slice(0, 8) === id.slice(0, 8))?.[0];
    if (twin === id) continue;
    if (twin) next.set(id, twin);
    else if (taken.has(id) || [...next.values()].includes(id)) next.set(id, id.slice(0, 8) + String(++free[id.slice(4, 7)]).padStart(4, '0'));
  }
  // An ID that another one of ours has moved to has to move as well.
  for (const id of added) if (!next.has(id) && [...next.values()].includes(id) && ours.get(id) !== theirs.get(id)) next.set(id, id.slice(0, 8) + String(++free[id.slice(4, 7)]).padStart(4, '0'));
  if (!next.size) return kept;
  const project = JSON.parse(mine.replace(ID, (id) => next.get(id) ?? id)) as Project;
  const notes: string[] = [];
  const baselines = project.baselines.map((b, i) => {
    if (JSON.stringify(b) === JSON.stringify(local.baselines[i]) || b.format !== FORM || !b.snapshot) return local.baselines[i];
    const sum = checksum(b.snapshot);
    notes.push(`Your release ${b.label}, which is not stored yet, has a new checksum, because a device or bus in it has another ID now.`);
    return { ...b, checksum: sum, ...(b.id && b.checksum ? { id: b.id.replace(b.checksum.slice(0, 12), sum.slice(0, 12)) } : {}) };
  });
  return { project: { ...project, baselines }, notes };
}
