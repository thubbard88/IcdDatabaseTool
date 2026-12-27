import type { Bus, Design, Device, Project } from '../../model/types';
import type { InstanceDesign } from '../../model/instances';

/** What is read of a project here is the same in memory and as it is kept. */
type Coded = Pick<Project, 'devices' | 'buses' | 'requirementIds' | 'baselines' | 'history' | 'removedIds'> & { committed?: Pick<Design | InstanceDesign, 'devices' | 'buses' | 'requirementIds'> };

/**
 * What requirement IDs call a device or a bus. It takes the place of a permanent number, because people can read it, so it
 * has to be as permanent: once given to one device, never to another, also when the first is gone.
 */

/** Put before the ID of a device or bus that is gone, in `removedIds`: what follows is its code. */
export const CODE = 'code/';

/** The form in an ID: capitals, digits and hyphens, whatever the name has. */
export const tag = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');

type Kind = 'devices' | 'buses';
const PREFIX: Record<Kind, string> = { devices: 'ICD-DEV-', buses: 'ICD-BUS-' };
/** For a name without a single letter or digit that can be in an ID. */
const NAMELESS: Record<Kind, string> = { devices: 'LRU', buses: 'BUS' };

const textOf = (v: unknown, k: string): string | undefined => { const x = (v as Record<string, unknown> | null | undefined)?.[k]; return typeof x === 'string' ? x : undefined; };
/** The code of a device or bus in any form: with its name as the ID, stored, or from before there were codes. */
const codeOf = (kind: Kind, x: unknown) => textOf(x, 'code') ?? textOf(x, 'name') ?? (kind === 'devices' ? textOf(x, 'id') : undefined);

/** Every code there ever was, as it is in IDs. */
function usedCodes(p: Coded, kind: Kind): Set<string> {
  const designs: Partial<Pick<Design, 'devices' | 'buses' | 'requirementIds'>>[] = [p, p.committed ?? {}, ...p.baselines.flatMap((b) => (b.snapshot ? [b.snapshot] : []))];
  const codes: (string | undefined)[] = designs.flatMap((d) => [
    // One of the project itself that has no code yet is still to be given one.
    ...(d[kind] ?? []).map((x: Device | Bus) => (d === p ? x.code : codeOf(kind, x))),
    ...Object.entries(d.requirementIds?.codes ?? {}).filter(([id]) => id.startsWith(PREFIX[kind])).map(([, code]) => code),
  ]);
  for (const h of p.history) for (const { path, before, after } of h.changes ?? []) {
    if (path[0] === 'requirementIds') for (const v of [before, after]) for (const code of Object.values((v as Design['requirementIds'])?.codes ?? {})) codes.push(code);
    if (path[0] !== kind) continue;
    // A whole record that came or went, the whole list, or the code by itself.
    for (const v of [before, after]) {
      if (path.length === 3 && path[2] === 'code' && typeof v === 'string') codes.push(v);
      else if (path.length < 3) for (const x of Array.isArray(v) ? v : [v]) codes.push(codeOf(kind, x));
    }
  }
  for (const [id, code] of Object.entries(p.removedIds ?? {})) if (id.startsWith(CODE + PREFIX[kind])) codes.push(code);
  return new Set(codes.flatMap((x) => (x === undefined ? [] : [tag(x)])));
}

/** Gives out codes that no device, or no bus, of this project ever had: the name itself where that can be. */
export function freeCode(p: Coded, kind: Kind): (name: string) => string {
  const used = usedCodes(p, kind);
  return (name) => {
    const own = tag(name) ? name : NAMELESS[kind];
    let code = own;
    for (let n = 2; used.has(tag(code)); n++) code = `${own}-${n}`;
    used.add(tag(code));
    return code;
  };
}

/**
 * Two people can each add a device whose name gives the same code. When their work is combined, the one that is stored
 * keeps it, as its IDs may be in use, and the other gets another code. Projects are in stored form here.
 */
export function withFreeCodes<P extends Coded>(base: Coded, disk: Coded, merged: P): { project: P; notes: string[] } {
  if (!merged.requirementIds) return { project: merged, notes: [] };
  const notes: string[] = [];
  const free = <T extends Device | Bus>(kind: Kind, xs: T[]): T[] => {
    const [old, stored] = [base, disk].map((p) => new Set((p[kind] as T[]).map((x) => x.id)));
    if (xs.every((x) => old.has(x.id))) return xs;
    const rank = (x: T) => (old.has(x.id) ? 0 : stored.has(x.id) ? 1 : 2);
    const [taken, seen, code] = [usedCodes(disk, kind), new Set<string>(), freeCode(merged, kind)];
    const next = new Map<string, string>();
    for (const x of [...xs].sort((a, b) => rank(a) - rank(b))) {
      const own = calledInIds(merged, x);
      if (x.code !== undefined && rank(x) > 0 && (seen.has(own) || (rank(x) === 2 && taken.has(own)))) {
        next.set(x.id, code(x.name ?? x.id));
        notes.push(`Requirement IDs call ${x.name ?? x.id} ${tag(next.get(x.id)!)} from now on, because someone else stored ${own} for another ${kind === 'devices' ? 'device' : 'bus'} first.`);
      } else seen.add(own);
    }
    return next.size ? xs.map((x) => (next.has(x.id) ? { ...x, code: next.get(x.id)! } : x)) : xs;
  };
  const [devices, buses] = [free('devices', merged.devices), free('buses', merged.buses)];
  return { project: notes.length ? { ...merged, devices, buses } : merged, notes };
}

type Known = { id?: string; uid?: string; name?: string; code?: string };
/** What requirement IDs call this device or bus. */
export const calledInIds = (d: Pick<Design, 'requirementIds'>, x: Known): string => {
  const id = x.uid ?? x.id;
  return (id !== undefined && d.requirementIds?.codes?.[id]) || tag(x.code ?? x.name ?? x.id ?? '');
};

/**
 * Codes for those that cannot be told from another one by theirs, as FCC-A and FCC_A. Worked out once, when a project
 * changes to IDs made of permanent ones; every code given after that is free from the start. The lowest ID keeps its own.
 */
export function codesToTellApart(p: Project): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kind of ['devices', 'buses'] as const) {
    const all = p[kind].map((x: Device | Bus) => ({ id: 'uid' in x && x.uid ? x.uid : x.id, code: x.code ?? (kind === 'buses' ? (x as Bus).name : x.id) }));
    const used = new Set(all.map((x) => tag(x.code)));
    const seen = new Set<string>();
    for (const { id, code } of [...all].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))) {
      const own = tag(code);
      if (own && !seen.has(own)) { seen.add(own); continue; }
      let next = own || NAMELESS[kind];
      for (let n = own ? 2 : 1; used.has(next); n++) next = `${own || NAMELESS[kind]}-${n}`;
      used.add(next);
      out[id] = next;
    }
  }
  return out;
}
