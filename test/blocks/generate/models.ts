import type { BlockPort, DataType, Project, SoftwareBlock } from '../../../src/core/model/types';
import { block, blockId, drawn, in_, of, out, portId, program, signature } from './programs';

/**
 * Random programs of parent, code, chart and logic blocks: lines with and without a delay, three rates with start steps,
 * parents inside parents, values that are handed on, and calls, also across parents and from and to outside. Every value
 * is a 32 bit number or a boolean, or three of them, so that the reference and the C++ can be compared to the bit. No program has an
 * order that the data does not give, and none has a loop without a delay.
 */

export interface Random { below(n: number): number; chance(percent: number): boolean; pick<T>(xs: readonly T[]): T }

export function random(seed: number): Random {
  let s = (seed * 2654435761 + 12345) >>> 0;
  const below = (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
  return { below, chance: (percent) => below(100) < percent, pick: (xs) => xs[below(xs.length)] };
}

const ROOT_RATE = 400;
const number = () => of('uint32');
const vector = () => of('uint32', { length: 3 });
/** What a line has to agree in. A logic block gives only booleans. */
const shape = (t: DataType) => `${t.base} ${t.length ?? 1}`;
const call = () => signature([['x', number(), 'in']], number());

type Spec = Parameters<typeof block>[3][number];

/** What a line in one parent can come from. */
interface From { id: string; type: DataType; ratio: number; /** Place of its block among those beside it. -1: a port of the parent. */ at: number }
/** A call that a block can reach: the port to draw the call line to, and the name of the function. */
interface Provider { to: string; name: string }

interface Draft { n: number; name: string; kind: SoftwareBlock['kind']; ports: Spec[]; more: Partial<SoftwareBlock>; ratio: number }

export function models(seeds: number[]): { p: Project; roots: string[] }  {
  const blocks: SoftwareBlock[] = [];
  const roots: string[] = [];
  let n = 0;
  for (const [model, seed] of seeds.entries()) {
    const r = random(seed);
    let names = 0;
    const named = (start: string) => `${start}${++names}`;
    const typed = () => { const t = r.chance(25) ? vector() : number(); return r.chance(15) ? { ...t, base: 'bool' } : t; };
    const initial = (type: DataType): Partial<BlockPort> => (r.chance(40) ? { initial: type.base === 'bool' ? 'true' : String(1 + r.below(9)) } : {});
    const made = (kind: string): DataType => { const t = typed(); return kind === 'logic' ? { ...t, base: 'bool' } : t; };
    const idOf = (d: Draft, x: Spec) => portId(d.n, d.ports.indexOf(x) + 1);
    const add = (d: Draft, x: Spec) => { d.ports.push(x); return idOf(d, x); };

    const drafts: Draft[] = [];
    /** Fills a parent. `outer` are calls that a port of the parent leads out to, `here` those of the parent itself. Gives the calls that it offers to those around it. */
    const fill = (parent: Draft, depth: number, rate: number, outer: { name: string; open: () => string }[], here: Provider[]): Provider[] => {
      const children: Draft[] = [];
      const own: Provider[] = [];
      const passed = new Map<string, string>();
      /** The calls of this level: those from outside, which need a port of the parent, and those of the blocks inside. */
      const reach = (): { name: string; open: () => string }[] => [
        ...outer.map((x) => ({ name: x.name, open: () => { let id = passed.get(x.name); if (!id) passed.set(x.name, (id = add(parent, out(named('v'), undefined, { call: call(), calls: x.open() })))); return id; } })),
        ...[...here, ...own].map((x) => ({ name: x.name, open: () => x.to })),
      ];
      const count = 2 + r.below(depth ? 3 : 5);
      for (let i = 0; i < count; i++) {
        const kind = r.pick(depth < 2 ? ['function', 'class', 'chart', 'logic', 'parent', 'parent'] : ['function', 'class', 'class', 'chart', 'logic']);
        const ratio = r.pick([1, 1, 1, 2, 4]);
        const d: Draft = {
          n: ++n, name: named('b'), ratio, ports: [],
          kind: kind === 'function' || kind === 'class' ? 'code' : (kind as SoftwareBlock['kind']),
          more: {
            parent: blockId(parent.n),
            ...(ratio > 1 && { rateHz: rate / ratio, ...(r.chance(60) && { startStep: 1 + r.below(ratio) }) }),
            ...((kind === 'function' || kind === 'class') && { source: { form: kind } }),
          },
        };
        children.push(d);
        drafts.push(d);
        for (let k = r.below(4); k > 0; k--) d.ports.push(in_(named('a'), typed()));
        if (kind === 'class' && r.chance(50)) {
          const name = named('g');
          own.push({ to: add(d, in_(name, undefined, { call: call() })), name });
        }
      }
      // Inner parents are filled when the calls of this level are known.
      for (const d of children) {
        if (d.kind !== 'parent') continue;
        for (const x of fill(d, depth + 1, rate / d.ratio, reach(), [])) own.push({ to: add(d, in_(named('h'), undefined, { call: call(), calls: x.to })), name: x.name });
      }
      for (const d of children) {
        if (d.kind === 'parent') continue;
        if (d.kind === 'code') {
          for (const x of reach()) if (!d.ports.some((y) => y.call && y.name === x.name) && r.chance(25)) d.ports.push(out(named('v'), undefined, { call: call(), calls: x.open() }));
          const taken = d.ports.filter((x) => x.direction === 'in' && x.type);
          if (taken.length && r.chance(40)) { const x = r.pick(taken); d.ports.push(out(named('w'), { ...x.type! }, { passesOn: idOf(d, x) })); }
        }
        for (let k = 1 + r.below(2); k > 0; k--) { const type = made(d.kind); d.ports.push(out(named('s'), type, initial(type))); }
      }

      const own_ins = parent.ports.filter((x) => x.direction === 'in' && x.type);
      const sources: From[] = [
        ...own_ins.map((x) => ({ id: idOf(parent, x), type: x.type!, ratio: 1, at: -1 })),
        ...children.flatMap((d, at) => d.ports.filter((x) => x.direction === 'out' && x.type).map((x) => ({ id: idOf(d, x), type: x.type!, ratio: d.ratio, at }))),
      ];
      children.forEach((d, at) => {
        for (const x of d.ports) {
          if (x.direction !== 'in' || !x.type) continue;
          const fits = sources.filter((s) => shape(s.type) === shape(x.type!));
          if (!fits.length || r.chance(10)) { Object.assign(x, { optional: true }, initial(x.type)); continue; }
          const source = r.pick(fits);
          Object.assign(x, { from: source.id }, source.at >= at || r.chance(20) ? { delayed: true } : {}, source.ratio !== d.ratio ? { rateChange: true } : {});
        }
      });
      // What the parent gives out.
      {
        for (let k = 1 + r.below(3); k > 0 && sources.length; k--) {
          // Now and then a port that only hands on what comes in.
          const through = sources.filter((s) => s.at < 0);
          const source = through.length && r.chance(15) ? r.pick(through) : r.pick(sources);
          parent.ports.push(out(named('o'), { ...source.type }, { from: source.id, ...(source.ratio !== 1 && { rateChange: true }) }));
        }
      }
      return own;
    };

    const root: Draft = { n: ++n, name: `m${model}`, kind: 'parent', ports: [], more: { rateHz: ROOT_RATE }, ratio: 1 };
    drafts.push(root);
    for (let k = 1 + r.below(3); k > 0; k--) { const type = typed(); root.ports.push(in_(named('i'), type, initial(type))); }
    // A call that leaves the program.
    const leaves: Provider[] = [];
    if (r.chance(50)) {
      const name = named('x');
      leaves.push({ to: add(root, out(name, undefined, { call: call() })), name });
    }
    for (const x of fill(root, 0, ROOT_RATE, [], leaves)) if (r.chance(50)) root.ports.push(in_(named('e'), undefined, { call: call(), calls: x.to }));
    roots.push(blockId(root.n));
    blocks.push(...drafts.map((d) => drawn(block(d.n, d.name, d.kind, d.ports, d.more))));
  }
  return { p: program(blocks), roots };
}
