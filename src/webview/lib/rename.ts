import { named, stored, withId } from '../../storage/names';
import { withFreshRecords } from '../../storage/records';
import type { Bus, Device, Project } from '../../core/model/types';
import { kindLabel, type Collection } from './changes';
import { diff, type Change } from './diff';

/**
 * Renaming a device or a bus. Everything refers to it by its ID, so this is
 * one edit to one value, and the new name shows wherever the old one did.
 */

export type Renamable = 'devices' | 'buses';
const NOUN: Record<Renamable, string> = { devices: 'LRU', buses: 'bus' };

const PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Why a text cannot be the name of any device or bus, or undefined when it can. */
export function nameTextProblem(name: string, kind: Renamable): string | undefined {
  if (!name) return `Give the ${NOUN[kind]} a name.`;
  if (!PATTERN.test(name)) return 'Use letters, digits, hyphens and underscores only, starting with a letter or digit.';
  // Roles are looked up by device name, so a name every object already has would be found where there is none.
  if (name in {}) return `${name} cannot be used as a name.`;
  if (/^ICD-[A-Z]+-\d+$/i.test(name)) return `${name} looks like an ID. Choose a name.`;
  return undefined;
}

const idOf = (p: Project, kind: Renamable, name: string) => (kind === 'devices' ? p.devices.find((d) => d.id === name)?.uid : p.buses.find((b) => b.name === name)?.id);

/** Where several have the name that is changed, a reference by it means the first, as everywhere. It is made to say so before. */
function apart(p: Project, kind: Renamable, id: string): Project {
  const from = kind === 'devices' ? p.devices.find((d) => d.uid === id)?.id : p.buses.find((b) => b.id === id)?.name;
  const later = <T,>(xs: T[], nameOf: (x: T) => string, other: (x: T) => T) => {
    const first = xs.findIndex((x) => nameOf(x) === from);
    return xs.some((x, i) => i > first && nameOf(x) === from) ? xs.map((x, i) => (i > first && nameOf(x) === from ? other(x) : x)) : xs;
  };
  const devices = kind === 'devices' ? later(p.devices, (d) => d.id, (d) => ({ ...d, id: withId(d.id, d.uid) })) : p.devices;
  const buses = kind === 'buses' ? later(p.buses, (b) => b.name, (b) => ({ ...b, name: withId(b.name, b.id) })) : p.buses;
  return devices === p.devices && buses === p.buses ? p : { ...p, devices, buses };
}

/** Without the records, which are by ID and whose names are in what is read. */
const plain = ({ records: _records, ...p }: Project) => p;

/** With the one name changed, in stored form. The code stays, so an older record without one is given its first name. */
function changed(p: Project, kind: Renamable, id: string, to: string): Project {
  // Read afresh: a record from before there was such a device may still hold its name in plain text, and would lose it now.
  const q = apart(p, kind, id);
  const s = withFreshRecords(stored(structuredClone(q)), q);
  const change = <T extends Device | Bus>(x: T): T => (x.id === id ? { ...x, name: to, code: x.code ?? x.name } : x);
  return kind === 'devices' ? { ...s, devices: s.devices.map(change) } : { ...s, buses: s.buses.map(change) };
}

/** Why a device or bus cannot be given this name, or undefined when it can. The name it has now is no problem. */
export function renameProblem(p: Project, kind: Renamable, from: string, name: string): string | undefined {
  const to = name.trim();
  if (to === from) return undefined;
  const bad = nameTextProblem(to, kind);
  if (bad) return bad;
  const id = idOf(p, kind, from);
  if (!id) return `${from} is not a ${NOUN[kind]} in this project.`;
  const twins: { id?: string }[] = kind === 'devices' ? p.devices.map((d) => ({ id: d.uid })) : p.buses;
  if (twins.filter((x) => x.id === id).length > 1) return `${id} is the ID of more than one ${NOUN[kind]}, so it is not certain which one is meant. Give one of them another ID in the data files first.`;
  const others = kind === 'devices' ? p.devices.filter((d) => d.id !== from).map((d) => d.id) : p.buses.filter((b) => b.name !== from).map((b) => b.name);
  const same = others.find((x) => x.toLowerCase() === to.toLowerCase());
  if (same) return `${kind === 'devices' ? 'An' : 'A'} ${NOUN[kind]} named ${same} already exists.`;
  // Something may use the name already without there being such a record, and would then be taken to mean this one.
  const next = changed(p, kind, id, to);
  const [caught] = diff(plain(next), plain(stored(structuredClone(named(next)))));
  return caught && `${place(p, caught)} already uses the name ${to} for something else. Change that first, or choose another name.`;
}

function place(p: Project, { path: [collection, id = ''] }: Change): string {
  const s = stored(p);
  const names = new Map([...s.devices, ...s.buses].map((x) => [x.id, x.name ?? x.id]));
  const key = id.split('|').map((x) => names.get(x) ?? x).join(' ');
  return `${kindLabel(collection as Collection)} ${key}`.trim();
}

/** Gives a device or bus another name. The same project when that cannot be done or changes nothing. */
export function rename(p: Project, kind: Renamable, from: string, name: string): Project {
  const to = name.trim();
  const id = idOf(p, kind, from);
  return !id || to === from || renameProblem(p, kind, from, to) ? p : named(changed(p, kind, id, to));
}

/** What a changed name means for the generated code, for whoever reviews it. Undefined when no name changed. */
export function renameNote(changes: Change[]): string | undefined {
  const c = changes.find((x) => (x.path[0] === 'devices' || x.path[0] === 'buses') && x.path.length === 3 && x.path[2] === 'name' && typeof x.before === 'string');
  if (!c) return undefined;
  return `${String(c.before)} is now called ${String(c.after)}. ${c.path[0] === 'buses' ? 'File names, types and functions in generated code that hold the old name change too, so software that uses them has to change with them.'
    : 'Comments in generated code change too, and so do names of analog inputs that hold the old name.'} IDs of requirements stay the same.`;
}
