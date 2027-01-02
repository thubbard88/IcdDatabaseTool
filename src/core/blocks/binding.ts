import { messagesWith, realizationById, roleOf } from '../lookup';
import type { BlockPort, Device, Discrete, DiscreteLink, Message, PortBinding, Project, Signal, SoftwareBlock } from '../model/types';
import { NUMBERS, type Numbers } from '../newNumbers';
import { once } from '../once';
import { publishersOf, signalById, subscribersOf } from '../routing';
import { mappingFor } from '../sources';
import { unbound } from './bindings';
import { blockIds } from '../usedIds';
import type { Result } from './edit';
import { blockById, blockOfPort, blockPath, blocksOf, portById } from './find';
import { rateOf, ratesDiffer, ratioOf } from './order';
import { pathsByMessage } from '../bindings/paths';

/**
 * Ports of root blocks and the signals of the ICD (#452): what a port can be bound to, the edit that binds it, and who
 * reads a port inside the software. checks/blockSignals.ts says what is wrong in a binding.
 */

export const uidOf = (d: Device): string => d.uid ?? d.id;
/** Each list is gone through once: a program has thousands of ports, and the checks run after every edit. */
const firstOf = <T>(items: [string, T][]): Map<string, T> => new Map(items.reverse());
const lrus = once((devices: Device[]) => firstOf(devices.map((d) => [uidOf(d), d])));
const discretes = once((links: readonly DiscreteLink[]) => firstOf(links.flatMap((l) => l.discretes.map((discrete): [string, { discrete: Discrete; from: string; to: string }] => [discrete.id, { discrete, from: l.from, to: l.to }]))));

export const lruByUid = (p: Project, uid: string): Device | undefined => lrus(p.devices).get(uid);
export const signalOf = (p: Project, id: string): Signal | undefined => signalById(p, id);
export const discreteOf = (p: Project, id: string) => discretes(p.discreteLinks).get(id);

/** The messages with the signal that the LRU receives (an in port) or sends (an out port). */
export const messagesFor = (p: Project, lru: Device, signalId: string, direction: 'in' | 'out'): Message[] =>
  messagesWith(p, signalId).filter((m) => roleOf(p, m.id, lru.id) === (direction === 'in' ? 'S' : 'P'));

/** The LRUs that a binding is for, by permanent ID: the one it names, or all of the block. */
export const lrusOf = (block: SoftwareBlock, b: PortBinding): string[] => (b.lru === undefined ? block.lrus ?? [] : [b.lru]);

/** The root block and the port of a port ID. Undefined where that is no port of a root block that can be bound. */
export function rootPort(p: Project, portId: string): { block: SoftwareBlock; port: BlockPort } | undefined {
  const block = blockById(p, blockOfPort(portId) ?? '');
  const port = portById(p, portId);
  return block && port && block.parent === undefined && !port.call && port.calls === undefined ? { block, port } : undefined;
}

/* ---------- What can be chosen ---------- */

export interface BindChoice {
  /** `signal` or `discrete`, and its ID. */
  signal?: string;
  discrete?: string;
  name: string;
  unit?: string;
  /** The software variable that an LRU has for the signal, where it has one. */
  variable?: string;
}

/** Whether a software variable, such as "nav.pitch" or "adc->pitch", has the name of the port. */
export const namesAgree = (variable: string, port: string): boolean => variable.split(/\.|->|::/).pop()!.replace(/\[\d*\]$/, '').trim() === port;

/** The software variable that an LRU has for a signal of a port, and the sentence where its name is another one. With a message, that of the signal in it. */
export function variableOf(p: Project, portId: string, lru: string, signalId: string, messageId?: string): { variable: string; differs?: string } | undefined {
  const found = rootPort(p, portId);
  const device = lruByUid(p, lru);
  if (!found || !device) return undefined;
  for (const m of messagesFor(p, device, signalId, found.port.direction)) {
    if (messageId !== undefined && m.id !== messageId) continue;
    const variable = mappingFor(p, device.id, signalId, m.id)?.variable?.trim();
    if (variable) return { variable, ...(namesAgree(variable, found.port.name) ? {} : { differs: `The variable in ${device.id} is ${variable}, and the port is ${found.port.name}.` }) };
  }
  return undefined;
}

/** The signals and discretes that the port can be: what the LRUs receive for an in port, and send for an out port. Without an LRU: those of all LRUs of the block. */
export function bindChoices(p: Project, portId: string, lru?: string): BindChoice[] {
  const found = rootPort(p, portId);
  if (!found) return [];
  const { block, port } = found;
  const devices = (lru === undefined ? block.lrus ?? [] : [lru]).flatMap((uid) => lruByUid(p, uid) ?? []);
  const signals = new Map<string, BindChoice>();
  const discretes = new Map<string, BindChoice>();
  for (const d of devices) {
    for (const m of p.messages.filter((x) => (port.direction === 'in' ? subscribersOf(p, x) : publishersOf(p, x)).includes(d.id))) {
      for (const id of m.signalIds) {
        const s = signalOf(p, id);
        if (!s || s.retiredBy || signals.has(id)) continue;
        const variable = variableOf(p, portId, uidOf(d), id)?.variable;
        signals.set(id, { signal: id, name: s.name, ...(s.unit ? { unit: s.unit } : {}), ...(variable ? { variable } : {}) });
      }
    }
    for (const l of p.discreteLinks) {
      if ((port.direction === 'in' ? l.to : l.from) !== d.id) continue;
      for (const x of l.discretes) discretes.set(x.id, { discrete: x.id, name: x.name });
    }
  }
  const byName = (a: BindChoice, b: BindChoice) => a.name.localeCompare(b.name);
  return [...[...signals.values()].sort(byName), ...[...discretes.values()].sort(byName)];
}

/* ---------- The edit ---------- */

export type BindTarget = { signal: string; message?: string } | { discrete: string };

/**
 * Says what of the ICD a port of a root block is, for one LRU or, without `lru`, for all. Without a target the binding is
 * taken away. Where the port had one binding for all and one LRU gets another, the others keep what they had. Whether the
 * signal fits is for Checks to say.
 */
export function setBinding(p: Project, portId: string, lru: string | undefined, target: BindTarget | undefined, from: Numbers = NUMBERS): Result {
  const port = portById(p, portId);
  const block = blockById(p, blockOfPort(portId) ?? '');
  if (!port || !block) return { refused: 'That port is not there any more.' };
  const old = port.icd ?? [];
  if (target) {
    if (block.parent !== undefined) return { refused: `Only a port of a root block can be bound to the ICD. Block ${block.name} is inside another block.` };
    if (port.call || port.calls !== undefined) return { refused: 'A call port has no signal.' };
    if (!block.lrus?.length) return { refused: `Block ${block.name} runs on no LRU. Say first which LRUs run it.` };
    if (lru !== undefined && !block.lrus.includes(lru)) return { refused: `Block ${block.name} does not run on that LRU.` };
    if ('discrete' in target) {
      if (!discreteOf(p, target.discrete)) return { refused: 'That discrete is not there any more.' };
    } else if (!signalOf(p, target.signal)) {
      return { refused: 'That signal is not there any more.' };
    } else if (target.message !== undefined && !p.messages.some((m) => m.id === target.message && m.signalIds.includes(target.signal))) {
      return { refused: 'That message does not carry the signal.' };
    }
  }
  const next = blockIds(p, from);
  const id = () => next(`${portId}-B`);
  const value = (x: PortBinding): BindTarget => (x.discrete !== undefined ? { discrete: x.discrete } : { signal: x.signal!, ...(x.message !== undefined ? { message: x.message } : {}) });
  const record = (entry: string, uid: string | undefined, t: BindTarget): PortBinding => ({
    id: entry, ...(uid === undefined ? {} : { lru: uid }),
    ...('discrete' in t ? { discrete: t.discrete } : { signal: t.signal, ...(t.message === undefined ? {} : { message: t.message }) }),
  });
  const mine = old.find((x) => x.lru === lru);
  let list: PortBinding[];
  if (lru === undefined) {
    list = target ? [record(mine?.id ?? id(), undefined, target)] : old.filter((x) => x.lru !== undefined);
  } else {
    const forAll = old.find((x) => x.lru === undefined);
    const others = (block.lrus ?? []).filter((uid) => uid !== lru && !old.some((x) => x.lru === uid));
    list = [
      ...old.filter((x) => x.lru !== undefined && x.lru !== lru),
      ...(forAll ? others.map((uid) => record(id(), uid, value(forAll))) : []),
      ...(target ? [record(mine?.id ?? id(), lru, target)] : []),
    ];
  }
  list.sort((a, b) => (a.id < b.id ? -1 : 1));
  if (JSON.stringify(list) === JSON.stringify(old)) return { project: p };
  const { icd: _old, ...rest } = port;
  const now: BlockPort = list.length ? { ...rest, icd: list } : unbound(rest);
  return { project: { ...p, blocks: blocksOf(p).map((b) => (b === block ? { ...b, ports: b.ports.map((x) => (x === port ? now : x)) } : b)) as Project['blocks'] } };
}

/**
 * Marks a bound in port of a root block as a rate change, as a line is marked: the blocks read the newest value that
 * arrived, although they run faster or slower than it arrives. Checks says a mark that is not needed.
 */
export function setRateChange(p: Project, portId: string, on: boolean): Result {
  const port = portById(p, portId);
  if (!port) return { refused: 'That port is not there any more.' };
  if (on && (port.direction !== 'in' || !rootPort(p, portId) || !port.icd?.length)) return { refused: 'Only an in port of a root block that is bound to the ICD takes this mark here. Of a line, it is set on the line.' };
  if (!!port.rateChange === on) return { project: p };
  const { rateChange: _old, ...rest } = port;
  const now: BlockPort = on ? { ...rest, rateChange: true } : rest;
  return { project: { ...p, blocks: blocksOf(p).map((b) => (b.ports.includes(port) ? { ...b, ports: b.ports.map((x) => (x === port ? now : x)) } : b)) as Project['blocks'] } };
}

/* ---------- How often a value arrives, and how often it is read ---------- */

export interface Rates {
  /** The frames that bring the signal to the LRU, each rate once, the slowest first. Empty: none is known. */
  arrives: number[];
  /** The rate of some way is not known. */
  open: boolean;
  /** The blocks that read the port, each with its rate. With none, the program itself. */
  read: { path?: string; rateHz?: number }[];
}

export function ratesAt(p: Project, portId: string, lru: Device, signalId: string, messageId?: string): Rates {
  const messages = messagesFor(p, lru, signalId, 'in').filter((m) => messageId === undefined || m.id === messageId);
  const frames = messages.flatMap((m) => pathsByMessage(p, lru.id, signalId, m.id).map((path) => realizationById(p, path.transmission)?.frames.find((f) => f.id === path.frameId)?.rateHz ?? 0));
  const arrives = [...new Set(frames.filter((r) => r > 0))].sort((a, b) => a - b);
  const readers = readersOf(p, portId);
  return { arrives, open: !arrives.length || frames.some((r) => !(r > 0)), read: readers.length ? readers.map((r) => ({ path: r.path, rateHz: r.rateHz })) : [{ rateHz: rateOf(p, blockOfPort(portId) ?? '') }] };
}

/** The word at a marked port, as on a line: `hold` where a block reads faster than the value arrives by its slowest way, `sample` where one reads slower than it arrives by its fastest. */
export function rateWord(p: Project, portId: string): 'hold' | 'sample' | undefined {
  const found = rootPort(p, portId);
  if (!found || found.port.direction !== 'in' || !found.port.rateChange) return undefined;
  let word: 'sample' | undefined;
  for (const b of found.port.icd ?? []) {
    for (const uid of lrusOf(found.block, b)) {
      const lru = lruByUid(p, uid);
      if (!lru || b.signal === undefined) continue;
      const { arrives, read } = ratesAt(p, portId, lru, b.signal, b.message);
      if (!arrives.length) continue;
      const [slowest, fastest] = [arrives[0], arrives[arrives.length - 1]];
      for (const { rateHz } of read) {
        if (rateHz === undefined) continue;
        if (rateHz > slowest && ratesDiffer(rateHz, slowest)) return 'hold';
        if (rateHz < fastest && ratesDiffer(rateHz, fastest)) word = 'sample';
      }
    }
  }
  return word;
}

/** The names of what the port is in the ICD, for the diagram: each with the ID to open it. */
export function icdNames(p: Project, port: BlockPort): { name: string; signal?: string; discrete?: string }[] {
  const out = new Map<string, { name: string; signal?: string; discrete?: string }>();
  for (const x of port.icd ?? []) {
    if (x.signal !== undefined) out.set(x.signal, { name: signalOf(p, x.signal)?.name ?? 'a signal that is gone', signal: x.signal });
    else if (x.discrete !== undefined) out.set(x.discrete, { name: discreteOf(p, x.discrete)?.discrete.name ?? 'a discrete that is gone', discrete: x.discrete });
  }
  return [...out.values()];
}

/* ---------- Who reads a port ---------- */

export interface Reader {
  /** The leaf block that reads the value. */
  block: string;
  /** "exec.nav.filter" */
  path: string;
  rateHz?: number;
  /**
   * The longest time, in seconds, from the value being at the port until this block has read it: one step of the block, and
   * one of the parent for each delay on the way. Absent where a rate on the way is not known.
   */
  delaySec?: number;
}

/** The ports that a line from each port leads to, and the block of each. */
const consumers = once((blocks: SoftwareBlock[]) => {
  const out = new Map<string, { block: SoftwareBlock; port: BlockPort }[]>();
  for (const block of blocks) {
    for (const port of block.ports) {
      if (port.from === undefined) continue;
      const held = out.get(port.from);
      if (held) held.push({ block, port }); else out.set(port.from, [{ block, port }]);
    }
  }
  return out;
});

/** The period of one step of a block, in seconds. Undefined where its rate is not set, or does not fit that of the block around it. */
function periodOf(p: Project, blockId: string): number | undefined {
  const rate = rateOf(p, blockId);
  if (rate === undefined || (blockById(p, blockId)?.parent !== undefined && ratioOf(p, blockId) === undefined)) return undefined;
  return 1 / rate;
}

/** The leaf blocks that read an in port of a root block, through parents and through code blocks that hand a value on. */
export function readersOf(p: Project, portId: string): Reader[] {
  const next = consumers(blocksOf(p));
  const found = new Map<string, Reader>();
  const seen = new Set<string>();
  const add = (block: SoftwareBlock, waited: number | undefined) => {
    const own = periodOf(p, block.id);
    const delaySec = own === undefined || waited === undefined ? undefined : own + waited;
    const old = found.get(block.id);
    // Of two ways into one block the slower one counts, and one that is not known before all.
    if (old && (old.delaySec === undefined || (delaySec !== undefined && delaySec <= old.delaySec))) return;
    const rate = rateOf(p, block.id);
    found.set(block.id, { block: block.id, path: blockPath(p, block.id).join('.') || block.name, ...(rate === undefined ? {} : { rateHz: rate }), ...(delaySec === undefined ? {} : { delaySec }) });
  };
  const left: { from: string; waited: number | undefined }[] = [{ from: portId, waited: 0 }];
  const start = blockById(p, blockOfPort(portId) ?? '');
  // A root block that holds no others reads its ports itself.
  if (start && start.kind !== 'parent' && portById(p, portId)?.direction === 'in') {
    add(start, 0);
    for (const out of start.ports.filter((x) => x.passesOn === portId)) left.push({ from: out.id, waited: 0 });
  }
  while (left.length) {
    const here = left.pop()!;
    for (const { block, port } of next.get(here.from) ?? []) {
      // A port has one line, so there is one way to it. This also ends a circle.
      if (seen.has(port.id)) continue;
      seen.add(port.id);
      let waited = here.waited;
      if (port.delayed && block.parent !== undefined) {
        const step = periodOf(p, block.parent);
        waited = step === undefined || waited === undefined ? undefined : waited + step;
      }
      if (block.kind === 'parent') { left.push({ from: port.id, waited }); continue; }
      if (port.direction === 'out') continue;
      add(block, waited);
      for (const out of block.ports.filter((x) => x.passesOn === port.id)) left.push({ from: out.id, waited });
    }
  }
  return [...found.values()].sort((a, b) => a.path.localeCompare(b.path));
}
