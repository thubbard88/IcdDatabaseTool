import { describe, expect, it } from 'vitest';
import type { Project, SoftwareBlock } from '../../src/core/model/types';
import { resolvedOrder } from '../../src/core/blocks/order';
import { runChecks } from '../../src/core/checks';
import { block, blockId, in_, of, out, portId, program, signature } from './generate/programs';

/**
 * The warning of a call before its provider (#454), against a small program that only runs the blocks. It counts steps as the
 * calling code does, one counter for each parent, and notes each call in whose step the provider still has to run.
 */

const call = signature([]);
type Ports = Parameters<typeof block>[3];

/** Numbers that look random and are the same at each run. */
function numbers(seed: number) {
  let x = seed * 2654435761 >>> 0;
  return (below: number) => { x = (x + 0x6d2b79f5) >>> 0; let t = Math.imul(x ^ (x >>> 15), x | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) % below; };
}

interface Made { p: Project; calls: { caller: string; provider: string; line: string }[] }

/** A root, a few parents in parents, and class blocks that call each other through them, with data lines beside each other. */
function made(seed: number): Made {
  const any = numbers(seed);
  const parents = 1 + any(5);
  const count = parents + 2 + any(6);
  const all: { n: number; parent?: number; rate: number; ports: Ports; more: Partial<SoftwareBlock> }[] = [];
  for (let n = 1; n <= count; n++) {
    const parent = n === 1 ? undefined : 1 + any(Math.min(n - 1, parents));
    const outer = parent === undefined ? 0 : all[parent - 1].rate;
    const ratio = parent === undefined || any(2) ? 1 : [1, 2, 3, 4][any(4)];
    const rate = parent === undefined ? 14400 : outer / ratio;
    all.push({ n, parent, rate, ports: [], more: {
      ...(parent === undefined ? { rateHz: rate } : { parent: blockId(parent) }), ...(ratio > 1 && { rateHz: rate, ...(any(2) && { startStep: 1 + any(ratio) }) }),
      ...(any(3) === 0 && { order: 1 + any(4) }), ...(n > parents && { source: { form: 'class' as const } }),
    } });
  }
  const add = (n: number, port: Ports[number]): string => portId(n, all[n - 1].ports.push(port));
  const wayOf = (n: number): number[] => { const way = [n]; for (let at = all[n - 1].parent; at !== undefined; at = all[at - 1].parent) way.unshift(at); return way; };
  const leaf = () => parents + 1 + any(count - parents);
  const calls: Made['calls'] = [];
  for (let i = 1 + any(4); i > 0; i--) {
    const [a, b] = [leaf(), leaf()];
    if (a === b) continue;
    const [from, to] = [wayOf(a), wayOf(b)];
    const split = from.findIndex((x, j) => x !== to[j]);
    // From the provider outwards, over to the other side, and inwards to the caller.
    let at = add(b, in_(`c${i}`, undefined, { call }));
    for (const x of to.slice(split, -1).reverse()) at = add(x, in_(`c${i}`, undefined, { call, calls: at }));
    let line = '';
    for (const [j, x] of from.slice(split).entries()) { at = add(x, out(`c${i}`, undefined, { call, calls: at })); if (!j) line = at; }
    calls.push({ caller: blockId(a), provider: blockId(b), line });
  }
  for (let i = any(5); i > 0; i--) {
    // Between two blocks of one parent. Some lead round, and some are delayed.
    const [a, b] = [leaf(), leaf()];
    if (a === b || all[a - 1].parent !== all[b - 1].parent) continue;
    add(b, in_(`d${i}`, of('int32'), { from: add(a, out(`d${i}`, of('int32'))), rateChange: true, ...(any(2) && { delayed: true }) }));
  }
  return { p: program(all.map((x) => block(x.n, `b${x.n}`, x.n <= parents ? 'parent' : 'code', x.ports, x.more))), calls };
}

/** The lines through which a call comes before its provider in some step, by running the program. */
function early({ p, calls }: Made): Set<string> {
  const byId = new Map(p.blocks!.map((b) => [b.id, b]));
  const rate = (b: SoftwareBlock): number => b.rateHz ?? rate(byId.get(b.parent!)!);
  const counts = new Map<string, number>();
  const ran: string[] = [];
  const step = (b: SoftwareBlock): void => {
    ran.push(b.id);
    if (b.kind !== 'parent') return;
    const n = counts.get(b.id) ?? 0;
    counts.set(b.id, n + 1);
    for (const id of resolvedOrder(p, b.id).order) {
      const inner = byId.get(id)!;
      const every = Math.round(rate(b) / rate(inner));
      if (n % every === (inner.startStep ?? 1) - 1) step(inner);
    }
  };
  const found = new Set<string>();
  // Five levels of at most 4, and of 3 where that gives more: after this many steps everything comes again.
  for (let i = 0; i < 1800; i++) {
    ran.length = 0;
    step(byId.get(blockId(1))!);
    for (const c of calls) { const [a, b] = [ran.indexOf(c.caller), ran.indexOf(c.provider)]; if (a >= 0 && b > a) found.add(c.line); }
  }
  return found;
}

/** Who has set the order of both has seen which runs first, and gets no warning. */
const bothSet = ({ p }: Made, line: string): boolean => {
  const from = p.blocks!.find((b) => b.ports.some((x) => x.id === line))!;
  const to = p.blocks!.find((b) => b.ports.some((x) => x.id === from.ports.find((y) => y.id === line)!.calls))!;
  return from.order !== undefined && to.order !== undefined && from.order !== to.order;
};

/** The program after what the warning says was done: both have an order, and the provider the lower one. */
function mended(p: Project, line: string): Project {
  const from = p.blocks!.find((b) => b.ports.some((x) => x.id === line))!;
  const to = p.blocks!.find((b) => b.ports.some((x) => x.id === from.ports.find((y) => y.id === line)!.calls))!;
  const own = from.order !== undefined && from.order > 1 ? from.order : 50;
  return { ...p, blocks: p.blocks!.map((b) => (b === from ? { ...b, order: own } : b === to ? { ...b, order: own - 1 } : b)) };
}

describe('a call before its provider, in random programs', () => {
  it('is warned of exactly where a run of the program shows it', { timeout: 120_000 }, () => {
    const seen = { warned: 0, late: 0, set: 0 };
    for (let seed = 1; seed <= 600; seed++) {
      const m = made(seed);
      const warnings = (p: Project) => runChecks(p).findings.filter((f) => f.rule === 'block-call' && f.text.includes('has run in the same step')).map((f) => ({ line: f.targets[0].target!.item as string, text: f.text }));
      const found = warnings(m.p).map((x) => x.line).sort();
      // What the sentence says to do ends the warning.
      for (const x of warnings(m.p)) if (!x.text.includes('waits for data')) { const p = mended(m.p, x.line); expect([...early({ ...m, p })], `seed ${seed}, mended`).not.toContain(x.line); expect(warnings(p).map((y) => y.line)).not.toContain(x.line); }
      const shown = [...early(m)];
      const wanted = shown.filter((x) => !bothSet(m, x)).sort();
      expect(found, `seed ${seed}`).toEqual(wanted);
      seen.warned += wanted.length;
      seen.set += shown.length - wanted.length;
      seen.late += m.calls.length - shown.length;
    }
    // Each kind is there often, or the comparison shows nothing.
    for (const n of Object.values(seen)) expect(n).toBeGreaterThan(20);
  });
});
