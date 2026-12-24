import { stored } from '../../storage/names';
import type { Project } from '../model/types';
import { everCalled } from './changes';
import type { Renamable } from './rename';
import type { Route, Target } from './router';

/**
 * An address can hold a device or bus by a name it no longer has, or by its
 * ID. This finds what it is called now. A name that something has today always
 * means that. Nothing is guessed: what cannot be told stays as it is, and the
 * screen says that it is missing.
 */
export function currentName(p: Project, kind: Renamable, ref: string): string {
  const all = kind === 'devices' ? p.devices.map((d) => ({ name: d.id, id: d.uid, code: d.code })) : p.buses.map((b) => ({ name: b.name, id: b.id, code: b.code }));
  if (all.some((x) => x.name === ref)) return ref;
  const own = all.filter((x) => x.id === ref);
  if (own.length) return own.length === 1 ? own[0].name : ref;
  const called = everCalled(p);
  const once = all.filter((x) => x.code === ref || (x.id !== undefined && called.get(x.id)?.has(ref)));
  // Another one that had the name and is gone may be what was meant.
  const had = [...called].filter(([id, names]) => names.has(ref) && id.startsWith(kind === 'devices' ? 'ICD-DEV-' : 'ICD-BUS-'));
  return once.length === 1 && had.every(([id]) => id === once[0].id) ? once[0].name : ref;
}

const KINDS: Partial<Record<Route['screen'], Renamable[]>> = {
  devices: ['devices'], software: ['devices'], connectors: ['devices'], buses: ['buses'], analog: ['buses'], discretes: ['buses'], code: ['buses'],
  topology: ['devices', 'buses'], routing: ['devices', 'buses'],
};

/** The route with the names that things have now. The same route when nothing in it changes. */
export function currentRoute(p: Project, route: Route): Route {
  const resolve = (ref: string, kinds: Renamable[]) => kinds.map((k) => currentName(p, k, ref)).find((x) => x !== ref) ?? ref;
  const kinds = KINDS[route.screen] ?? [];
  // Software goes by "FCC-A~ICD-SIG-0611", and a finding about a port by "FCC-A CAN1".
  const [, head, rest] = /^([^~ ]*)([~ ].*)?$/s.exec(route.param ?? '') ?? [];
  const whole = route.param === undefined || kinds.some((k) => (k === 'devices' ? p.devices.some((d) => d.id === route.param) : p.buses.some((b) => b.name === route.param)));
  const param = whole || !kinds.length ? route.param : head === undefined ? resolve(route.param!, kinds) : resolve(head, kinds) + (rest ?? '');
  const target: Target | undefined = route.target && { ...route.target };
  for (const k of ['publisher', 'receiver'] as const) if (target?.[k]) target[k] = resolve(target[k], ['devices']);
  const same = param === route.param && target?.publisher === route.target?.publisher && target?.receiver === route.target?.receiver;
  return same ? route : { ...route, param, ...(target ? { target } : {}) };
}

/** The permanent ID of a device or bus, by its name. */
export const permanentId = (p: Project, kind: Renamable, name: string): string | undefined =>
  (kind === 'devices' ? p.devices.find((d) => d.id === name)?.uid : stored(p).buses.find((b) => b.name === name)?.id);
