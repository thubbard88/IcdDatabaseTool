import type { Design, SoftwareBlock } from '../model/types';
import { once } from '../once';
import { blockById, blockOfPort, blocksOf, portById } from './find';
import { elementById, lineAt } from './types';

/**
 * The names of the signals, and how they go downstream (section 5 of docs/design/software-blocks.md). The producer is a code,
 * chart or logic block, or an in port of a root block. A parent hands every signal on, and a code block does through an out port
 * with `passesOn`. Nothing is stored downstream, so a new name of the producer is seen everywhere.
 */

export interface SignalName {
  name: string;
  /** The line does not start at the producer itself. Such a name is shown as <name>. */
  upstream: boolean;
  /** The ID of the port whose name it is. Inside a logic block it can be the ID of an element that has a name. */
  producer: string;
}

type WithBlocks = Pick<Design, 'blocks'>;

const kept = once((_blocks: SoftwareBlock[]) => ({
  /** By line. Null: the line has no name. */
  names: new Map<string, SignalName | null>(),
  /** By the port that a line comes from: the port that produces its signal. Null: nothing does. */
  producers: new Map<string, string | null>(),
  /** By port: how many `delayed` in ports the signal went through to get there. */
  delays: new Map<string, number>(),
}));

/** The port that the signal of this port comes from. PRODUCER: it is made here. */
const PRODUCER = Symbol('producer');
function before(p: WithBlocks, portId: string): string | typeof PRODUCER | undefined {
  const port = portById(p, portId);
  const block = blockById(p, blockOfPort(portId) ?? '');
  if (!port || !block || port.call || port.calls !== undefined) return undefined;
  if (port.direction === 'in') return block.parent === undefined ? PRODUCER : port.from;
  if (block.kind === 'parent') return port.from;
  if (block.kind !== 'code' || port.passesOn === undefined) return PRODUCER;
  return block.ports.some((x) => x.id === port.passesOn && x.direction === 'in') ? port.passesOn : undefined;
}

/** Undefined where nothing produces the signal: a port on the way has no line, or the way goes round in a circle. */
function producerOf(p: WithBlocks, portId: string): string | undefined {
  const { producers } = kept(blocksOf(p));
  const way = new Set<string>();
  let found: string | null = null;
  for (let at: string | undefined = portId; at !== undefined && !way.has(at);) {
    const known = producers.get(at);
    if (known !== undefined) { found = known; break; }
    way.add(at);
    const next: string | typeof PRODUCER | undefined = before(p, at);
    if (next === PRODUCER) { found = at; break; }
    at = next;
  }
  for (const id of way) producers.set(id, found);
  return found ?? undefined;
}

/**
 * How many `delayed` in ports the signal of a port went through from its producer, that port included. Two lines with one name
 * and one producer can still carry two values: that of this step, and one of a step before.
 */
export function delaysBefore(p: WithBlocks, portId: string): number {
  const { delays } = kept(blocksOf(p));
  const way: string[] = [];
  const seen = new Set<string>();
  let count = 0;
  for (let at: string | undefined = portId; at !== undefined && !seen.has(at);) {
    const known = delays.get(at);
    if (known !== undefined) { count = known; break; }
    seen.add(at);
    way.push(at);
    const next: string | typeof PRODUCER | undefined = before(p, at);
    at = next === PRODUCER ? undefined : next;
  }
  for (let i = way.length - 1; i >= 0; i--) {
    const port = portById(p, way[i]);
    if (port?.direction === 'in' && port.delayed) count++;
    delays.set(way[i], count);
  }
  return count;
}

/**
 * The circles in which ports only hand a value on, so that nothing makes it. A `delayed` port does not end one, as it hands on
 * too. Each is a list of port IDs, sorted, the circles by their first.
 */
export function handedRound(p: WithBlocks): string[][] {
  const out: string[][] = [];
  const done = new Set<string>();
  for (const b of blocksOf(p)) {
    for (const x of b.ports) {
      const way: string[] = [];
      const here = new Set<string>();
      let at: string | typeof PRODUCER | undefined = x.id;
      while (typeof at === 'string' && !done.has(at) && !here.has(at)) { here.add(at); way.push(at); at = before(p, at); }
      if (typeof at === 'string' && here.has(at)) out.push(way.slice(way.indexOf(at)).sort());
      way.forEach((id) => done.add(id));
    }
  }
  return out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

function work(p: WithBlocks, lineId: string): SignalName | undefined {
  const line = lineAt(p, lineId);
  // A call has no signal.
  if (!line || line.call) return undefined;
  const element = elementById(p, line.from);
  if (element) {
    // What an element gives to an out port is the variable of that port.
    const out = portById(p, line.to);
    if (out) return { name: out.name, upstream: false, producer: out.id };
    return element.name === undefined ? undefined : { name: element.name, upstream: false, producer: element.id };
  }
  const producer = producerOf(p, line.from);
  if (producer === undefined) return undefined;
  return { name: portById(p, producer)!.name, upstream: line.from !== producer, producer };
}

/** The variable name on a line. Undefined for a call line, and where nothing produces the signal. */
export function nameOf(p: WithBlocks, lineId: string): SignalName | undefined {
  const { names } = kept(blocksOf(p));
  let found = names.get(lineId);
  if (found === undefined) { found = work(p, lineId) ?? null; names.set(lineId, found); }
  return found ?? undefined;
}
