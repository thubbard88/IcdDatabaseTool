import type { Device, Project, SignalBinding } from '../../model/types';
import { deviceById } from '../lookup';
import { list } from '../routing';
import { bindingsOf, valueOf } from './bound';
import type { Column } from './columns';
import { isBound, pathIn, pathUsers, written, type Made } from './fill';
import { setAside } from './follow';
import { idOf } from './resolve/values';
import { rowText, valueRows, type ValueRow } from './rows';

/**
 * Copy from a like LRU (docs/design/signal-bindings.md, sections 13 and 15, step 17): the bindings of one target, from an
 * LRU of the same interface. A value is like another when it has the same signal and the same output or input of the
 * interface. Where that does not decide it, nothing is guessed: it is listed with the reason.
 */

const interfaceOfLru = (p: Project, d: Device | undefined) =>
  d?.interfaceRevision === undefined ? undefined : p.records?.interfaces.find((x) => x.revisions.some((r) => r.id === d.interfaceRevision));

/** The other LRUs of the interface of this one, or why there is none to copy from. */
export function likeLrus(p: Project, device: string): { lrus: string[]; why?: string } {
  const own = interfaceOfLru(p, deviceById(p, device));
  if (!own) return { lrus: [], why: `${device} has no interface, so nothing says which of the values of another LRU are like its own.` };
  const lrus = p.devices.filter((d) => d.id !== device && interfaceOfLru(p, d) === own).map((d) => d.id);
  return lrus.length ? { lrus } : { lrus, why: `No other LRU has the interface of ${device}.` };
}

/** The outputs or inputs of the interface by which the value is sent or received, by ID. */
function placesInInterface(p: Project, row: ValueRow): string[] {
  const at = valueOf(p, row);
  if (row.role === 'Receives') {
    const input = p.records?.subscriptions.find((s) => s.id === at.subscriptionId)?.input;
    return input === undefined ? [] : [input];
  }
  return row.messages.flatMap((m) => p.records?.messages.find((x) => x.id === m.id)?.output ?? []);
}
const inputName = (p: Project, device: string, id: string) =>
  interfaceOfLru(p, deviceById(p, device))?.revisions.flatMap((r) => r.inputs).find((i) => i.id === id)?.name ?? id;

export interface CopyAsked {
  /** Names of LRUs: the one that gets the bindings, and the one they are from. */
  device: string;
  like: string;
  /** Text of the paths that is replaced, every time it is there. Empty: paths are copied as they are. */
  find: string;
  replace: string;
  /** Also copy where the same input has the signal from another source than at the like LRU. */
  otherSource: boolean;
}

export interface Copy extends Made { was: string }
export interface Left { what: string; path: string; why: string }
export interface Collision { path: string; who: string[] }
/** One path for several values that the resolver allows. `both`: it is read and written, which it warns of. */
export interface Shared extends Collision { both: boolean }
export interface CopyPlan {
  made: Copy[];
  left: Left[];
  /** Paths that two values would be written into, which is an error. With one, nothing is copied. */
  twice: Collision[];
  shared: Shared[];
  /** Values with nothing bound, for which the like LRU has nothing to give. */
  without: number;
}

export function copyPlan(p: Project, c: Column, { device, like, find, replace, otherSource }: CopyAsked): CopyPlan {
  const mine = valueRows(p, device);
  const left: Left[] = [];
  const found: { from: ValueRow; path: string; to: ValueRow }[] = [];
  const verb = (row: ValueRow) => (row.role === 'Sends' ? 'send' : 'receive');

  for (const from of valueRows(p, like)) {
    const path = pathIn(p, c, from);
    if (!path) continue;
    const leave = (why: string) => left.push({ what: rowText(from), path, why });
    if (bindingsOf(p, c.target, from).length > 1) { leave(`Several fit: ${like} has ${bindingsOf(p, c.target, from).length} bindings here, as after a Git merge. Remove all but one.`); continue; }
    const places = placesInInterface(p, from);
    if (!places.length) { leave(`At ${like} it is not part of the interface, so nothing says what is like it.`); continue; }
    const same = mine.filter((r) => r.role === from.role && r.signal.id === from.signal.id);
    const fit = same.filter((r) => placesInInterface(p, r).some((x) => places.includes(x)));
    if (!fit.length) {
      leave(!same.length ? `${device} does not ${verb(from)} it.`
        : from.role === 'Sends' ? `${device} sends it by another output of the interface.`
          : `${device} does not receive it at the input ${list(places.map((x) => inputName(p, like, x)))}.`);
    } else if (fit.length > 1) {
      leave(`Several fit: ${device} has it from ${list(fit.map((r) => r.from ?? 'itself'))}.`);
    } else if (from.from !== fit[0].from && !otherSource) {
      leave(`Another source: ${like} has it from ${from.from}, ${device} from ${fit[0].from}.`);
    } else {
      found.push({ from, path, to: fit[0] });
    }
  }

  const made: Copy[] = [];
  for (const { from, path, to } of found) {
    const leave = (why: string) => left.push({ what: rowText(from), path, why });
    const others = found.filter((x) => x.to.key === to.key);
    if (others.length > 1) { leave(`Several fit ${rowText(to)} at ${device}: ${list(others.map((x) => x.path))}.`); continue; }
    if (isBound(p, c, to)) { leave(`${device} has ${pathIn(p, c, to) || 'a binding'} already. It is left as it is.`); continue; }
    const next = find ? path.split(find).join(replace) : path;
    if (!next.trim()) { leave('The replacement leaves no path.'); continue; }
    const b: SignalBinding | undefined = bindingsOf(p, c.target, from)[0];
    // A type that is stated already stays.
    const type = (c.fields.some((f) => f.key === 'type') ? c.read(p, to, 'type') || c.read(p, from, 'type') : '') || undefined;
    made.push({ row: to, was: path, path: next, type, unit: c.key === 'fsw' ? c.read(p, to, 'unit') || c.read(p, from, 'unit') || undefined : b?.unit, conversion: b?.conversion });
  }

  // Those that the design has one name for, with another of the list.
  for (const x of written(p, c, made).skipped as Copy[]) {
    made.splice(made.indexOf(x), 1);
    left.push({ what: rowText(x.row), path: x.was, why: `${c.name} has one name for what ${device} sends and receives of this signal, and that is taken by the other.` });
  }

  const aside = setAside(p).filter((x) => x.binding.target === c.target && deviceById(p, like) && x.binding.device === idOf(deviceById(p, like)!));
  for (const { binding } of aside) {
    left.push({ what: p.signals.find((s) => s.id === binding.signalId)?.name ?? binding.signalId, path: binding.path, why: `It is set aside at ${like}: its value is not there.` });
  }

  // As the resolver has it: two values written into one path is an error. Several that are read from it is not.
  const users = pathUsers(p, c, device);
  const twice: Collision[] = [];
  const shared: Shared[] = [];
  for (const path of new Set(made.map((x) => x.path))) {
    const here = made.filter((x) => x.path === path).map((x) => ({ who: `${device}, ${rowText(x.row)}`, writes: x.row.role === 'Receives', one: x as unknown }));
    const all = [...(users.get(path) ?? []), ...here];
    if (all.length < 2) continue;
    const who = [...new Set(all.map((u) => u.who))];
    const writers = new Set(all.filter((u) => u.writes).map((u) => u.one)).size;
    if (writers > 1) twice.push({ path, who });
    else shared.push({ path, who, both: writers === 1 && all.some((u) => !u.writes) });
  }
  const without = mine.filter((r) => !isBound(p, c, r) && !made.some((x) => x.row.key === r.key)).length;
  return { made, left, twice, shared, without };
}

/** The project with the copy made, in one edit. The same project where it is refused or there is nothing to copy. */
export function copied(p: Project, c: Column, asked: CopyAsked): { project: Project; done: number } {
  const { made, twice } = copyPlan(p, c, asked);
  return twice.length ? { project: p, done: 0 } : written(p, c, made);
}
