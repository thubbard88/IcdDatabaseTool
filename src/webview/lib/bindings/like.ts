import type { Device, Project, SignalBinding } from '../../../core/model/types';
import { deviceById } from '../lookup';
import { list } from '../routing';
import { recordsBehind } from '../../../storage/records';
import { endpointsOf, sends, typeOf } from '../ports';
import { bindingsAt, signalBindingsOf, valueOf } from './bound';
import type { Column } from './columns';
import { inDesign, isBound, nameAt, pathUsers, spotsOf, written, type Made, type Spot } from './fill';
import { isObserver } from './edit';
import { bindingsInUse } from './follow';
import type { MappingField } from './ofSource';
import { placeRecords, type SignalPath } from './paths';
import { idOf } from './resolve/values';
import type { ValueRow } from './rows';
import { mappingFor } from '../sources';
import { signalVariables } from '../discreteVariables';

/**
 * Copy from a like LRU (docs/design/signal-bindings.md, section 12): the bindings of one target, from an LRU of the same
 * interface. A path is like another when it has the same signal, the same output or input of the interface, the same
 * frame of the shared encoding and a port of the same kind. Where that does not decide it, nothing is guessed, and a
 * sibling path is never taken: it is listed with the reason.
  */

const interfaceOfLru = (p: Project, d: Device | undefined) =>
  d?.interfaceRevision === undefined ? undefined : p.records?.interfaces.find((x) => x.revisions.some((r) => r.id === d.interfaceRevision));

/** The other LRUs of the interface of this one, or why there is none to copy from. */
export function likeLrus(p: Project, device: string): { lrus: string[]; why?: string } {
  const own = interfaceOfLru(p, deviceById(p, device));
  if (!own) return { lrus: [], why: `${device} has no description, so nothing says which of the values of another LRU are like its own.` };
  const lrus = p.devices.filter((d) => d.id !== device && interfaceOfLru(p, d) === own).map((d) => d.id);
  return lrus.length ? { lrus } : { lrus, why: `No other LRU has the description of ${device}.` };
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

/** The frame of the message definition that the frame of a path is. None for one that is not shared, or an analog channel. */
const sharedFrame = (p: Project, on: SignalPath): string | undefined =>
  recordsBehind(p).realizations.find((t) => t.id === on.transmission)?.frames.find((f) => f.id === on.frameId)?.of;

/**
 * The kind of the port of a path: of the one where it is received, or of those that send it. Between two LRUs of one type
 * that is the port of the type, else what the type says the port is, and where no type says anything its name.
 */
function portKind(p: Project, d: Device, on: SignalPath, sameType: boolean): string {
  const ports = on.port !== undefined
    ? d.ports.filter((x) => (x.id ?? x.name) === on.port)
    : endpointsOf(p, d).filter((e) => e.bus === on.bus && sends(e)).map((e) => d.ports[e.index ?? -1]).filter(Boolean);
  const kind = (x: Device['ports'][number]) => {
    if (sameType) return x.portId ?? x.name;
    const t = typeOf(p, d)?.ports.find((y) => y.id === x.portId);
    return t ? `${t.protocol} ${t.variant ?? ''}` : x.name;
  };
  return [...new Set(ports.map(kind))].sort().join('\n');
}

/** Whether two paths, of two LRUs, are the like of each other in all but their place in the interface. */
export function alikePaths(p: Project, a: Device, from: SignalPath, b: Device, to: SignalPath): boolean {
  const sameType = a.typeId === b.typeId;
  return sharedFrame(p, from) === sharedFrame(p, to) && portKind(p, a, from, sameType) === portKind(p, b, to, sameType);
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
  const mine = spotsOf(p, device);
  const [here, there] = [deviceById(p, device), deviceById(p, like)];
  const left: Left[] = [];
  const found: { from: Spot; path: string; to: Spot }[] = [];
  const verb = (row: ValueRow) => (row.role === 'Sends' ? 'send' : 'receive');
  const record = (x: Spot) => (inDesign(c) ? mappingFor(p, x.on) : bindingsAt(p, c.target, x.on)[0]);

  for (const from of spotsOf(p, like)) {
    const path = nameAt(p, c, from.on);
    if (!path) continue;
    const leave = (why: string) => left.push({ what: from.text, path, why });
    const many = inDesign(c) ? 0 : bindingsAt(p, c.target, from.on).length;
    if (many > 1) { leave(`Several fit: ${like} has ${many} bindings here, as after a Git merge. Remove all but one.`); continue; }
    const places = placesInInterface(p, from.row);
    if (!places.length) { leave(`At ${like} it is not part of the description, so nothing says what is like it.`); continue; }
    const same = mine.filter((x) => x.row.role === from.row.role && x.row.signal.id === from.row.signal.id);
    const placed = same.filter((x) => placesInInterface(p, x.row).some((y) => places.includes(y)));
    const fit = placed.filter((x) => alikePaths(p, there!, from.on, here!, x.on));
    if (!fit.length) {
      leave(!same.length ? `${device} does not ${verb(from.row)} it.`
        : !placed.length ? (from.row.role === 'Sends' ? `${device} sends it by another output of the description.` : `${device} does not receive it for the need ${list(places.map((x) => inputName(p, like, x)))}.`)
          : `${device} has no path like this one: none in the same frame with a port of the same kind.`);
    } else if (fit.length > 1) {
      const froms = new Set(fit.map((x) => x.row.from ?? 'itself'));
      leave(`Several fit: ${device} has it ${froms.size > 1 ? `from ${list([...froms])}` : `by ${list(fit.map((x) => x.where ?? x.on.bus))}`}.`);
    } else if (from.row.from !== fit[0].row.from && !otherSource) {
      leave(`Another source: ${like} has it from ${from.row.from}, ${device} from ${fit[0].row.from}.`);
    } else {
      found.push({ from, path, to: fit[0] });
    }
  }

  const made: Copy[] = [];
  for (const { from, path, to } of found) {
    const leave = (why: string) => left.push({ what: from.text, path, why });
    const others = found.filter((x) => x.to.on.key === to.on.key);
    if (others.length > 1) { leave(`Several fit ${to.text} at ${device}: ${list(others.map((x) => x.path))}.`); continue; }
    if (isBound(p, c, to.on)) { leave(`${device} has ${nameAt(p, c, to.on) || 'a binding'} already. It is left as it is.`); continue; }
    const next = find ? path.split(find).join(replace) : path;
    if (!next.trim()) { leave('The replacement leaves no name.'); continue; }
    const [had, got] = [record(to), record(from)];
    // A type that is stated already stays.
    const type = (c.fields.some((f) => f.key === 'type') ? had?.type || got?.type : '') || undefined;
    const b = got as SignalBinding | undefined;
    made.push({
      row: to.row, on: to.on, ...(to.where ? { where: to.where } : {}), was: path, path: next, type,
      unit: c.key === 'fsw' ? had?.unit || got?.unit || undefined : inDesign(c) ? undefined : b?.unit, conversion: inDesign(c) ? undefined : b?.conversion,
    });
  }

  // Names of the like LRU that are on no path of it: nothing says where they would go.
  const offName = (name: string, signalId: string, frameId: string | undefined) => left.push({
    what: p.signals.find((s) => s.id === signalId)?.name ?? signalId, path: name,
    why: frameId === undefined ? `It is not assigned to a path at ${like}.` : `It is set aside at ${like}: its path is not there.`,
  });
  if (there && inDesign(c)) {
    for (const { record: m } of placeRecords(p, signalVariables(p)).off) {
      const name = m.device === like ? m[c.fields[0].key as MappingField] : undefined;
      if (name) offName(name, m.signalId, m.frameId);
    }
  } else if (there) {
    const used = new Set(bindingsInUse(p));
    for (const { record: b } of placeRecords(p, signalBindingsOf(p)).off) {
      if (used.has(b) && b.target === c.target && b.device === idOf(there)) offName(b.path, b.signalId, b.frameId);
    }
  }

  // As the resolver has it: two values written into one path is an error. Several that are read from it is not.
  const users = pathUsers(p, c, device);
  const twice: Collision[] = [];
  const shared: Shared[] = [];
  for (const path of new Set(made.map((x) => x.path))) {
    const mineNow = made.filter((x) => x.path === path).map((x) => ({ who: `${device}, ${mine.find((y) => y.on.key === x.on!.key)!.text}`, writes: x.on!.subscriptionId !== undefined, one: x as unknown }));
    const all = [...(users.get(path) ?? []), ...mineNow];
    if (all.length < 2) continue;
    const who = [...new Set(all.map((u) => u.who))];
    const writers = new Set(all.filter((u) => u.writes).map((u) => u.one)).size;
    // A recorder uses a name once, whoever reads it.
    if (writers > 1 || isObserver(p, c.target)) twice.push({ path, who });
    else shared.push({ path, who, both: writers === 1 && all.some((u) => !u.writes) });
  }
  const without = mine.filter((x) => !isBound(p, c, x.on) && !made.some((y) => y.on!.key === x.on.key)).length;
  return { made, left, twice, shared, without };
}

/** The project with the copy made, in one edit. The same project where it is refused or there is nothing to copy. */
export function copied(p: Project, c: Column, asked: CopyAsked): { project: Project; done: number } {
  const { made, twice } = copyPlan(p, c, asked);
  return twice.length ? { project: p, done: 0 } : written(p, c, made);
}
