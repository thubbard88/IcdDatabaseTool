// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as edit from '../../src/core/blocks/edit';
import type { Result } from '../../src/core/blocks/edit';
import { faultsOf } from '../../src/core/blocks/faults';
import { blockById, blockOfPort, blocksOf, childrenOf, portById } from '../../src/core/blocks/find';
import { rateOf, resolvedOrder } from '../../src/core/blocks/order';
import type { Project, SoftwareBlock } from '../../src/core/model/types';
import { numbers } from '../../src/core/newNumbers';
import { sampleProject } from '../../src/webview/model/sample';

/* Issue #441: blocks put into a new parent do the same as before. A run of its own says so, not the functions of edit.ts. */

const double = { base: 'double' };
/** Numbers all over the range, as real ones are, and the same in each run. */
const spread = (seed: number) => { let a = seed; return (below: number) => { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; return Math.floor((a / 0x80000000) * below); }; };

class Model {
  project: Project = sampleProject();
  source = numbers(spread(1));
  ok(r: Result): string {
    if ('refused' in r) throw new Error(r.refused);
    this.project = r.project;
    return r.id!;
  }
  block(name: string, parent?: string, kind: SoftwareBlock['kind'] = 'code'): string {
    return this.ok(edit.addBlock(this.project, { name, kind, ...(parent && { parent }) }, this.source));
  }
  in(block: string, name: string): string { return this.ok(edit.addPort(this.project, block, { name, direction: 'in', type: double }, this.source)); }
  out(block: string, name: string): string { return this.ok(edit.addPort(this.project, block, { name, direction: 'out', type: double }, this.source)); }
  call(block: string, name: string, direction: 'in' | 'out'): string { return this.ok(edit.addPort(this.project, block, { name, direction, call: { parameters: [{ id: '', name: 'value', place: 1, type: double, direction: 'in' }] } }, this.source)); }
  join(from: string, to: string, marks = {}) { this.ok(edit.joinPorts(this.project, from, to, marks)); }
}

const port = (p: Project, block: string, name: string) => blockById(p, block)!.ports.find((x) => x.name === name)!;

/**
 * Runs the program of a root for some steps. Each block that does work gives out numbers that follow from its name, its step
 * and what it read. Answers what each read, in the order of the names.
 */
function run(p: Project, rootId: string, steps = 12): string[] {
  const vars = new Map<string, number>();
  const last = new Map<string, Map<string, number>>();
  const counts = new Map<string, number>();
  const seen: string[] = [];
  const mix = (text: string) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1000003, 7);
  const read = (portId: string | undefined, now: Map<string, number>): number => {
    if (portId === undefined) return -1;
    const x = portById(p, portId)!;
    const b = blockById(p, blockOfPort(portId)!)!;
    if (x.direction === 'in' && b.parent !== undefined) return read(x.from, x.delayed ? last.get(b.parent)! : now);
    if (x.direction === 'out' && b.kind === 'parent') return read(x.from, now);
    return now.get(portId) ?? 0;
  };
  const step = (parent: SoftwareBlock, k: number) => {
    last.set(parent.id, new Map(vars));
    for (const id of resolvedOrder(p, parent.id).order) {
      const b = blockById(p, id)!;
      const ratio = Math.round(rateOf(p, parent.id)! / rateOf(p, id)!);
      const since = k - ((b.startStep ?? 1) - 1);
      if (since < 0 || since % ratio) continue;
      if (b.kind === 'parent') { step(b, since / ratio); continue; }
      const got = b.ports.filter((x) => x.direction === 'in' && !x.call).sort((a, c) => (a.name < c.name ? -1 : 1))
        .map((x) => `${x.name}=${read(x.from, x.delayed ? last.get(b.parent!)! : vars)}`);
      const count = (counts.get(b.name) ?? 0) + 1;
      counts.set(b.name, count);
      seen.push(`${b.name} ${count} at ${since / ratio}: ${got.join(' ')}`);
      for (const x of b.ports) if (x.direction === 'out' && !x.call) vars.set(x.id, mix(`${b.name}.${x.name}/${count}/${got.join()}`));
    }
  };
  const root = blockById(p, rootId)!;
  for (let k = 0; k < steps; k++) {
    for (const x of root.ports) if (x.direction === 'in') vars.set(x.id, mix(`${x.name}/${k}`));
    step(root, k);
    for (const x of root.ports) if (x.direction === 'out' && !x.call) seen.push(`out ${x.name} at ${k}: ${read(x.from, vars)}`);
  }
  return seen.sort();
}

/** exec: sensor, filter, monitor in a chain, with a value from outside, one out, and one line back with a delay. */
function chain() {
  const m = new Model();
  const exec = m.block('exec', undefined, 'parent');
  m.ok(edit.setRate(m.project, exec, 100));
  const [a, b, c] = ['sensor', 'filter', 'monitor'].map((name) => m.block(name, exec));
  const air = m.in(exec, 'air');
  const alarm = m.out(exec, 'alarm');
  const [raw, height, value, result, bias, back] = [m.out(a, 'raw'), m.out(b, 'height'), m.in(c, 'value'), m.out(c, 'result'), m.in(a, 'bias'), m.out(c, 'correction')];
  m.join(air, m.in(a, 'air'));
  m.join(raw, m.in(b, 'raw'));
  m.join(height, value);
  m.join(result, alarm);
  m.join(back, bias, { delayed: true });
  return { m, exec, a, b, c };
}

describe('blocks put into a new parent', () => {
  it('leads the lines that cross its edge through ports of it, and the program does the same', () => {
    const { m, exec, b } = chain();
    const before = run(m.project, exec);
    const r = edit.wrapBlocks(m.project, [b], 'nav', numbers(() => 5));
    expect('refused' in r && r.refused).toBe(false);
    const after = (r as { project: Project; id: string });
    const p = after.project;
    const nav = blockById(p, after.id)!;
    expect([nav.kind, nav.parent, blockById(p, b)!.parent]).toEqual(['parent', exec, nav.id]);
    expect(nav.ports.map((x) => `${x.direction} ${x.name} ${x.type?.base}`).sort()).toEqual(['in raw double', 'out height double']);
    expect(port(p, b, 'raw').from).toBe(port(p, nav.id, 'raw').id);
    expect(run(p, exec)).toEqual(before);
    expect(faultsOf(p).filter((f) => f.level === 'Error')).toEqual(faultsOf(m.project).filter((f) => f.level === 'Error'));
    // The signal names stay.
    expect(port(p, nav.id, 'height').from).toBe(port(p, b, 'height').id);
  });

  it('puts the delay on the port of the new block, so that the value is as old as before', () => {
    const { m, exec, a } = chain();
    const before = run(m.project, exec);
    const r = edit.wrapBlocks(m.project, [a], 'front') as { project: Project; id: string };
    expect(port(r.project, r.id, 'correction').delayed).toBe(true);
    expect(port(r.project, a, 'bias').delayed).toBeUndefined();
    expect(run(r.project, exec)).toEqual(before);
  });

  it('marks a change of rate where the two rates join now', () => {
    const { m, exec, b } = chain();
    m.ok(edit.setRate(m.project, b, 25, 2));
    for (const line of ['raw', 'value']) {
      const x = line === 'raw' ? port(m.project, b, 'raw') : blocksOf(m.project).flatMap((y) => y.ports).find((y) => y.name === 'value')!;
      m.join(x.from!, x.id, { rateChange: true });
    }
    const before = run(m.project, exec);
    const r = edit.wrapBlocks(m.project, [b], 'nav') as { project: Project; id: string };
    // The new block runs at the rate of exec, so the rates join inside it.
    expect(port(r.project, r.id, 'raw').rateChange).toBeUndefined();
    expect(port(r.project, b, 'raw').rateChange).toBe(true);
    expect(run(r.project, exec)).toEqual(before);
    expect(faultsOf(r.project).filter((f) => f.rule === 'block-rate')).toEqual([]);
  });

  it('refuses where the new block would feed itself, and names the block on the way', () => {
    const { m, a, c } = chain();
    expect(edit.wrapBlocks(m.project, [a, c], 'both')).toEqual({ refused: 'filter reads from the selected blocks and feeds them. Select it too.' });
  });

  it('keeps all blocks of a parent, and their places to each other', () => {
    const { m, exec, a, b, c } = chain();
    m.ok(edit.setPlaces(m.project, exec, { [a]: { x: 100, y: 50 }, [b]: { x: 300, y: 70 }, [c]: { x: 500, y: 50 } }));
    const r = edit.wrapBlocks(m.project, [b, c], 'rest') as { project: Project; id: string };
    expect(r.project.blockPlaces!.find((d) => d.id === exec)!.at).toEqual({ [a]: { x: 100, y: 50 }, [r.id]: { x: 300, y: 50 } });
    expect(r.project.blockPlaces!.find((d) => d.id === r.id)!.at).toEqual({ [b]: { x: 0, y: 20 }, [c]: { x: 200, y: 0 } });
  });

  it('keeps calls on their way to the same provider', () => {
    const m = new Model();
    const exec = m.block('exec', undefined, 'parent');
    const [user, server] = [m.block('user', exec), m.block('server', exec)];
    m.join(m.call(user, 'store', 'out'), m.call(server, 'store', 'in'));
    for (const chosen of [[user], [server]]) {
      const r = edit.wrapBlocks(m.project, chosen, 'one', numbers(spread(9))) as { project: Project; id: string };
      expect(r).not.toHaveProperty('refused');
      const through = port(r.project, r.id, 'store');
      expect(through.call!.parameters.map((x) => x.name)).toEqual(['value']);
      const mid = port(r.project, user, 'store').calls!;
      expect(portById(r.project, mid)!.calls).toBe(port(r.project, server, 'store').id);
      expect(mid).toBe(through.id);
    }
  });

  it('leaves what is inside a chosen parent block as it is', () => {
    const m = new Model();
    const exec = m.block('exec', undefined, 'parent');
    const outer = m.block('outer', exec, 'parent');
    const inner = m.block('inner', outer);
    m.join(m.in(outer, 'air'), m.in(inner, 'air'));
    m.join(m.call(outer, 'reset', 'in'), m.call(inner, 'reset', 'in'));
    m.join(m.call(inner, 'store', 'out'), m.call(outer, 'store', 'out'));
    const r = edit.wrapBlocks(m.project, [outer], 'group') as { project: Project; id: string };
    expect(blockById(r.project, inner)).toBe(blockById(m.project, inner));
    expect(blockById(r.project, outer)!.ports).toEqual(blockById(m.project, outer)!.ports);
    expect(blockById(r.project, r.id)!.ports).toEqual([]);
  });

  it('refuses root blocks, blocks of two parents, a name that is taken and a block that is gone', () => {
    const { m, exec, a, b } = chain();
    const inner = m.block('inner', m.block('outer', exec, 'parent'));
    const why = (ids: string[], name: string) => (edit.wrapBlocks(m.project, ids, name) as { refused: string }).refused;
    expect(why([exec], 'x')).toBe('Select blocks inside a parent block. Root blocks are separate programs.');
    expect(why([a, inner], 'x')).toBe('Select blocks of one parent block.');
    expect(why([a], 'monitor')).toContain('There is a block monitor in the same place already.');
    expect(why([], 'x')).toBe('Select one or more blocks first.');
    expect(why([b, 'ICD-BLK-000001'], 'x')).toBe('That block is not there any more.');
  });

  it('does the same for random programs, wherever it is not refused', () => {
    let done = 0;
    let refused = 0;
    for (let seed = 1; seed <= 150; seed++) {
      let a = seed * 7919 + 1;
      const random = (below: number) => { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; return (a >> 16) % below; };
      const m = new Model();
      m.source = numbers(spread(seed));
      const exec = m.block('exec', undefined, 'parent');
      m.ok(edit.setRate(m.project, exec, 100));
      const blocks = Array.from({ length: 3 + random(4) }, (_, i) => m.block(`b${i}`, exec));
      for (const id of blocks) {
        if (!random(3)) m.ok(edit.setRate(m.project, id, [50, 25][random(2)], 1 + random(2)));
        if (!random(4)) m.ok(edit.setOrder(m.project, id, 1 + random(9)));
      }
      const outs = [m.in(exec, 'air'), ...blocks.map((id, i) => m.out(id, `s${i}`))];
      blocks.forEach((id, i) => {
        for (let n = random(3); n >= 0; n--) {
          const from = random(outs.length);
          // Without a delay only from what stands before, so that there is no loop.
          const delayed = from > i || !random(5);
          const to = m.in(id, `${delayed ? 'late' : 'now'}${from}_${n}`);
          edit.joinPorts(m.project, outs[from], to, { delayed });
          const joined = edit.joinPorts(m.project, outs[from], to, { delayed });
          if (!('refused' in joined)) m.project = joined.project;
        }
      });
      m.join(outs[outs.length - 1], m.out(exec, 'alarm'));
      const chosen = blocks.filter(() => random(2));
      if (!chosen.length) continue;
      const r = edit.wrapBlocks(m.project, chosen, 'group', numbers(spread(seed + 1000)));
      if ('refused' in r) { refused++; continue; }
      done++;
      const errors = (q: Project) => faultsOf(q).filter((f) => f.level === 'Error').map((f) => f.rule).sort();
      // No new error, of a name either.
      for (const rule of errors(r.project)) expect(errors(r.project).filter((x) => x === rule).length, `seed ${seed}, ${rule}`).toBeLessThanOrEqual(errors(m.project).filter((x) => x === rule).length);
      expect(run(r.project, exec, 16), `seed ${seed}`).toEqual(run(m.project, exec, 16));
      expect(childrenOf(r.project, r.id).map((x) => x.id).sort()).toEqual([...chosen].sort());
    }
    // Both happen often, so that the run has looked at something.
    expect([done > 60, refused > 5]).toEqual([true, true]);
  });
});
