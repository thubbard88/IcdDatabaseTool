import type { Project } from './model/types';
import { everCalled } from './changes';
import type { Renamable } from './rename';
import type { Route, Target } from '../webview/lib/router';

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

/** The parts of a target that can be a name. */
const DEVICES = ['publisher', 'receiver', 'device', 'near'] as const;
const NAMED = [...DEVICES, 'bus'] as const;

/** The route with the names that things have now. The same route when nothing in it changes. */
export function currentRoute(p: Project, route: Route): Route {
  const resolve = (ref: string, kinds: Renamable[]) => kinds.map((k) => currentName(p, k, ref)).find((x) => x !== ref) ?? ref;
  const kinds = KINDS[route.screen] ?? [];
  // Software goes by "FCC-A~ICD-SIG-0611", and a finding about a port by "FCC-A CAN1".
  const [, head, rest] = /^([^~ ]*)([~ ].*)?$/s.exec(route.param ?? '') ?? [];
  const whole = route.param === undefined || kinds.some((k) => (k === 'devices' ? p.devices.some((d) => d.id === route.param) : p.buses.some((b) => b.name === route.param)));
  const param = whole || !kinds.length ? route.param : head === undefined ? resolve(route.param!, kinds) : resolve(head, kinds) + (rest ?? '');
  const target: Target | undefined = route.target && { ...route.target };
  for (const k of DEVICES) if (target?.[k]) target[k] = resolve(target[k], ['devices']);
  if (target?.bus) target.bus = resolve(target.bus, ['buses']);
  const same = param === route.param && NAMED.every((k) => target?.[k] === route.target?.[k]);
  return same ? route : { ...route, param, ...(target ? { target } : {}) };
}

/**
 * The route with permanent IDs in place of names: the way to remember a page. The names in it are what things are
 * called now, so take it while the page is open. The same route when it names no device or bus.
 */
export function pinnedRoute(p: Project, route: Route): Route {
  const device = (name: string) => p.devices.find((d) => d.id === name)?.uid;
  const idOf = (name: string, kinds: Renamable[]) => {
    const ids = kinds.map((k) => (k === 'devices' ? device(name) : p.buses.find((b) => b.name === name)?.id)).filter((x) => x !== undefined);
    // A device and a bus can share a name. Then it stays, as the ID would settle which one was meant.
    return ids.length === 1 ? ids[0] : undefined;
  };
  const kinds = KINDS[route.screen] ?? [];
  let { param } = route;
  if (param !== undefined && kinds.length) {
    // The two forms currentRoute() knows: "FCC-A~ICD-SIG-0611" and "FCC-A CAN1".
    const cut = [param.length, param.indexOf('~'), param.indexOf(' ')].filter((i) => i >= 0);
    for (const i of cut) {
      const id = idOf(param.slice(0, i), kinds);
      if (id === undefined) continue;
      param = id + param.slice(i);
      break;
    }
  }
  const target: Target | undefined = route.target && { ...route.target };
  for (const k of DEVICES) if (target?.[k]) target[k] = device(target[k]) ?? target[k];
  if (target?.bus) target.bus = idOf(target.bus, ['buses']) ?? target.bus;
  const same = param === route.param && NAMED.every((k) => target?.[k] === route.target?.[k]);
  return same ? route : { ...route, param, ...(target ? { target } : {}) };
}
