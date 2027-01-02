import type { BlockPort, Project, SoftwareBlock } from '../../../src/core/model/types';

/**
 * Runs a model step by step, written from the words of sections 5 and 6 of docs/design/software-blocks.md and from nothing
 * of the generator: the measure for the generated C++. What the blocks without parts inside do is made up, and test/blocks/
 * generate/standIns.ts writes the same as C++ hand code: every block mixes what it reads into a number, one that has a
 * state keeps it, and every call is made and written down.
 */

const mix = (h: number, x: number): number => (Math.imul(h, 31) + x) >>> 0;

/** Where a block starts: a number of its own. */
export const seedOf = (b: SoftwareBlock): number => Number(b.id.slice(-6)) >>> 0;
export const isVector = (x: BlockPort): boolean => x.type?.length !== undefined;
const words = (x: BlockPort): number => x.type?.length ?? 1;
const filled = (x: BlockPort, initial: string | undefined): number[] => Array.from({ length: words(x) }, () => (initial === 'true' ? 1 : Number(initial ?? 0)));

export interface Reference {
  init(): void;
  step(inputs: Record<string, number[]>): Record<string, number[]>;
  /** A call from outside, by the name of the port of the root. */
  call(name: string, x: number): void;
}

export function reference(p: Project, rootId: string, log: (line: string) => void): Reference {
  const byId = new Map(p.blocks!.map((b) => [b.id, b]));
  const ports = new Map(p.blocks!.flatMap((b) => b.ports.map((x) => [x.id, x] as const)));
  const ownerOf = (portId: string) => byId.get(portId.slice(0, portId.indexOf('-P')))!;
  const inside = (b: SoftwareBlock) => p.blocks!.filter((c) => c.parent === b.id).sort((a, c) => (a.id < c.id ? -1 : 1));
  const ordered = (b: SoftwareBlock) => b.ports.slice().sort((a, c) => a.place - c.place);
  const ratio = (b: SoftwareBlock, parent: SoftwareBlock): number => (b.rateHz === undefined ? 1 : Math.round(rate(parent) / b.rateHz));
  const rate = (b: SoftwareBlock): number => b.rateHz ?? rate(byId.get(b.parent!)!);

  /** The port that made the signal of a port: its first value is that of the signal. */
  const producer = (portId: string): BlockPort => {
    const x = ports.get(portId)!;
    const b = ownerOf(portId);
    if (x.direction === 'in') return b.parent === undefined || x.from === undefined ? x : producer(x.from);
    if (b.kind === 'parent') return producer(x.from!);
    return x.passesOn !== undefined ? producer(x.passesOn) : x;
  };

  /** Lines without a delay put the producer first; of those that are ready, the lowest ID goes first. */
  const orderOf = (parent: SoftwareBlock): SoftwareBlock[] => {
    const all = inside(parent);
    const before = new Map(all.map((b) => [b.id, new Set(b.ports.filter((x) => x.direction === 'in' && !x.call && x.from !== undefined && !x.delayed).map((x) => ownerOf(x.from!).id).filter((id) => id !== parent.id))]));
    const placed: SoftwareBlock[] = [];
    const done = new Set<string>();
    while (placed.length < all.length) {
      const next = all.find((b) => !done.has(b.id) && [...before.get(b.id)!].every((id) => done.has(id)));
      if (!next) throw new Error(`A loop in ${parent.name}.`);
      placed.push(next);
      done.add(next.id);
    }
    return placed;
  };

  interface Instance {
    b: SoftwareBlock;
    order: Instance[];
    /** What its out ports hold. */
    out: Map<string, number[]>;
    /** For a parent: the values of the last step, by the delayed port that reads them; the counters of the blocks inside. */
    last: Map<string, number[]>;
    counters: Map<string, number>;
    state: number;
    /** What came in at the call that runs now. */
    args: Map<string, number[]>;
  }

  const all = new Map<string, Instance>();
  const make = (b: SoftwareBlock): Instance => {
    const it: Instance = { b, order: [], out: new Map(), last: new Map(), counters: new Map(), state: 0, args: new Map() };
    all.set(b.id, it);
    if (b.kind === 'parent') it.order = orderOf(b).map(make);
    return it;
  };
  const root = make(byId.get(rootId)!);

  /** Whether an out port of a parent only hands on, without a delay on the way, and from which of its in ports. */
  const through = (parent: SoftwareBlock, from: string): BlockPort | undefined => {
    const x = ports.get(from)!;
    const b = ownerOf(from);
    if (b.id === parent.id) return x;
    const q = b.kind === 'parent' ? through(b, x.from!) : x.passesOn !== undefined ? ports.get(x.passesOn) : undefined;
    if (!q || q.delayed || q.from === undefined) return undefined;
    return through(parent, q.from);
  };

  /** The value that a line from `from` gives inside a parent, at this moment. */
  const read = (scope: Instance, from: string): number[] => {
    const x = ports.get(from)!;
    const b = ownerOf(from);
    if (b.id === scope.b.id) return scope.args.get(from)!;
    if (b.kind === 'code' && x.passesOn !== undefined) return valueAt(scope, ports.get(x.passesOn)!);
    if (b.kind === 'parent') {
      const q = through(b, x.from!);
      if (q) return valueAt(scope, q);
    }
    return all.get(b.id)!.out.get(from)!;
  };
  /** What a port gets that a line of this parent feeds, or nothing feeds. */
  const valueAt = (scope: Instance, q: BlockPort): number[] => {
    if (q.from === undefined) return filled(q, q.initial);
    return q.delayed ? scope.last.get(q.id)! : read(scope, q.from);
  };
  /** The delayed ports whose lines are in this parent: in ports of the blocks inside. */
  const delayed = (it: Instance) => it.order.flatMap((c) => c.b.ports.filter((x) => x.delayed && x.from !== undefined));

  const init = (it: Instance): void => {
    it.state = 0;
    for (const x of it.b.ports) if (x.direction === 'out' && !x.call && x.passesOn === undefined) it.out.set(x.id, filled(x.type ? x : producer(x.id), producer(x.id).initial));
    for (const q of delayed(it)) it.last.set(q.id, filled(q, producer(q.from!).initial));
    for (const c of it.order) it.counters.set(c.b.id, (c.b.startStep ?? 1) - 1);
    for (const c of it.order) init(c);
  };

  /** The block that provides what a call port calls. */
  const provider = (x: BlockPort): { at: Instance; port: BlockPort } => {
    let port = x;
    while (port.calls !== undefined) port = ports.get(port.calls)!;
    return { at: all.get(ownerOf(port.id).id)!, port };
  };
  const call = (x: BlockPort, value: number): number => {
    const { at, port } = provider(x);
    if (at === root) {
      // Out of the program: the hand code outside, which the test starts anew with init too.
      root.state = (Math.imul(root.state, 3) + value) >>> 0;
      log(`${port.name} ${value}`);
      return root.state;
    }
    at.state = (Math.imul(at.state, 5) + value) >>> 0;
    log(`${at.b.name}.${port.name} ${value}`);
    return (at.state + 1) >>> 0;
  };

  const leaf = (it: Instance): void => {
    const b = it.b;
    let h = seedOf(b);
    const read: number[] = [];
    for (const x of ordered(b)) if (x.direction === 'in' && !x.call) for (const v of it.args.get(x.id)!) { h = mix(h, v); read.push(v); }
    log([b.name, ...read].join(' '));
    for (const x of ordered(b)) if (x.direction === 'out' && x.call) h = mix(h, call(x, h % 1000));
    if (b.source?.form !== 'function') {
      it.state = (Math.imul(it.state, 7) + h) >>> 0;
      h = (h + it.state) >>> 0;
    }
    ordered(b).filter((x) => x.direction === 'out' && !x.call && x.passesOn === undefined).forEach((x, k) => {
      // Every port but the first is written only now and then: what it holds has to stay.
      if (k === 0 || h % 2) it.out.set(x.id, Array.from({ length: words(x) }, (_, i) => (x.type!.base === 'bool' ? (h + k + i) % 2 : (h + k + i) >>> 0)));
    });
  };

  const run = (it: Instance): void => {
    for (const c of it.order) {
      let counter = it.counters.get(c.b.id)!;
      if (counter === 0) {
        for (const x of c.b.ports) if (x.direction === 'in' && !x.call) c.args.set(x.id, valueAt(it, x).slice());
        if (c.b.kind === 'parent') run(c);
        else leaf(c);
        counter = ratio(c.b, it.b);
      }
      it.counters.set(c.b.id, counter - 1);
    }
    for (const x of it.b.ports) if (x.direction === 'out' && !x.call && !through(it.b, x.from!)) it.out.set(x.id, valueAt(it, x).slice());
    // All of them are read before one is renewed.
    const next = delayed(it).map((q) => [q.id, read(it, q.from!).slice()] as const);
    for (const [id, value] of next) it.last.set(id, value);
  };

  return {
    init: () => init(root),
    step: (inputs) => {
      for (const x of root.b.ports) if (x.direction === 'in' && !x.call) root.args.set(x.id, inputs[x.name]);
      run(root);
      return Object.fromEntries(root.b.ports.filter((x) => x.direction === 'out' && !x.call).map((x) => [x.name, through(root.b, x.from!) ? valueAt(root, x) : root.out.get(x.id)!]));
    },
    call: (name, value) => { log(`${name} gave ${call(root.b.ports.find((x) => x.name === name)!, value)}`); },
  };
}
