// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { runChecks } from '../../src/core/checks';
import * as edit from '../../src/core/blocks/edit';
import type { Result } from '../../src/core/blocks/edit';
import { resolvedOrder } from '../../src/core/blocks/order';
import { same } from '../../src/core/diff';
import type { BlockType, Project, SoftwareBlock } from '../../src/core/model/types';
import { blocksInOrder } from '../../src/core/stored/blocksInOrder';
import { kept } from '../../src/core/stored/records';
import { shortWay, shownTogether, together } from '../../src/core/together';
import { dice, type Dice } from '../instances/fixtures';
import { block, type } from './edits';
import { judge, newOrders, orderIn, valuesOf } from './mergeOracle';
import { base, TASKS } from './mergeRows';

/** Issue #462: random pairs of edits against a second opinion, mergeOracle.ts. A failure names the seed. SEEDS=5000 plays more. */

const SEEDS = Number(process.env.SEEDS) || 2000;

/** Adds what these edits are about to what is there: an out port and two in ports for each of four blocks. */
const start: Project = (() => {
  const wired = [TASKS.a, TASKS.b, TASKS.c, TASKS.d].reduce((p, id, i, all) => block(id, (b) => {
    b.ports.push({ id: `${id}-P100005`, name: `out_${b.name}`, place: 5, direction: 'out', type: { base: 'bool' } });
    for (const n of [6, 7]) b.ports.push({ id: `${id}-P10000${n}`, name: `in_${n}`, place: n, direction: 'in', type: { base: 'bool' }, optional: true, ...(n === 6 && i ? { from: `${all[i - 1]}-P100005` } : {}) });
  })(p), base);
  return { ...wired, committed: { ...wired.committed, blocks: wired.blocks, blockTypes: wired.blockTypes } as Project['committed'] };
})();

/** One edit, by the form or by hand. `who` keeps the IDs of two people apart. */
function one(p: Project, r: Dice, who: number, i: number): Project {
  const blocks = p.blocks as unknown as SoftwareBlock[];
  const own = [TASKS.a, TASKS.b, TASKS.c, TASKS.d].filter((id) => blocks?.some((x) => x.id === id));
  // Everything was removed.
  if (!own.length) return p;
  const b = r.pick(blocks);
  const from = (id: string) => `${id}-P10000${5}`;
  const into = () => `${r.pick(own)}-P10000${r.pick([6, 7])}`;
  const word = () => r.pick(['alpha', 'beta', `w${r.below(99)}`]);
  const n = `${who}${String(i).padStart(5, '0')}`;
  const acts: (() => Result | Project)[] = [
    () => edit.joinPorts(p, from(r.pick(own)), into(), { delayed: r.chance(0.3) }),
    () => edit.joinPorts(p, from(r.pick(own)), into(), { delayed: r.chance(0.3) }),
    () => edit.removeLine(p, into()),
    () => edit.setOrder(p, r.pick(own), r.chance(0.2) ? undefined : 1 + r.below(6)),
    () => edit.setOrder(p, b.id, 1 + r.below(6)),
    () => edit.setRate(p, b.id, r.pick([100, 50, 25, 10, 5])),
    () => block(b.id, (x) => { if (x.parent !== undefined) x.startStep = 1 + r.below(5); })(p),
    () => edit.renameBlock(p, b.id, word()),
    () => (b.ports.length ? edit.renamePort(p, r.pick(b.ports).id, word()) : p),
    () => edit.setBlock(p, b.id, { description: word() }),
    () => edit.removeBlock(p, b.id),
    () => edit.moveBlock(p, b.id, r.pick([TASKS.tasks, TASKS.box, TASKS.crate])),
    () => (b.ports.length ? edit.removePort(p, r.pick(b.ports).id) : p),
    () => block(b.id, (x) => { const y = x.ports.find((z) => z.type && !z.type.base.startsWith('ICD-')); if (y) { if (r.chance(0.5)) y.type = { ...y.type!, unit: r.pick(['m', 'ft', 'deg']) }; else y.initial = String(r.below(5)); } })(p),
    () => ({ ...p, blocks: [...blocks, { id: `ICD-BLK-${n}`, name: word(), kind: 'code', parent: TASKS.tasks, ports: r.chance(0.5) ? [{ id: `ICD-BLK-${n}-P100001`, name: word(), place: 1, direction: 'in', type: { base: 'bool' }, from: from(r.pick(own)) }] : [] }] }) as unknown as Project,
    () => block(blocks.find((x) => x.kind === 'logic')?.id ?? '', (x) => { const e = r.pick(x.logic!.elements) as unknown as Record<string, unknown>; if (e.kind === 'compare') { if (r.chance(0.5)) e.value = [String(r.below(90))]; else e.op = r.pick(['<', '>', '<=']); } else e.time = { value: 1 + r.below(5), unit: r.pick(['s', 'ms']) }; })(p),
    () => block(r.pick(blocks.filter((x) => x.kind === 'chart').map((x) => x.id).concat('')), (x) => {
      const t = r.pick(x.chart!.transitions);
      if (!t) return;
      const k = r.below(4);
      if (k === 0) t.condition = r.pick(['alarm', '!alarm', 'height > 60', 'height > 7']);
      else if (k === 1) t.order = 1 + r.below(3);
      else if (k === 2) x.chart!.transitions.push({ ...t, id: `${x.id}-T${n}`, order: 1 + r.below(4) });
      else x.chart!.states[0].name = word();
    })(p),
    () => {
      const t = r.pick((p.blockTypes ?? []) as unknown as BlockType[]);
      return type(t?.id ?? '', (x) => {
        if (x.values) { if (r.chance(0.4)) x.values.push({ id: `${x.id}-V${n}`, name: word(), place: 9, number: String(2 + r.below(4)) }); else r.pick(x.values)[r.pick(['name', 'number'] as const)] = r.chance(0.5) ? word() : String(r.below(5)); } else if (x.members) r.pick(x.members).name = word(); else x.header = `${word()}.hpp`;
      })(p);
    },
  ];
  const made = r.pick(acts)();
  return 'refused' in made ? p : 'project' in made && !('signals' in made) ? made.project : made as Project;
}
const some = (p: Project, r: Dice, who: number) => { let q = p; for (let i = 0, n = 2 + r.below(5); i < n; i++) q = one(q, r, who, i); return blocksInOrder(q); };

const errors = (p: Project) => new Map(runChecks(p).findings.filter((f) => f.level === 'Error' && f.where === 'blocks').map((f) => [f.id, f.text]));
const sorted = (m: Map<string, string>) => [...m].sort(([a], [b]) => (a < b ? -1 : 1));

describe('random pairs of edits', () => {
  it('give what each person changed, or ask, and the same whoever saves first', () => {
    const count = { through: 0, both: 0, fault: 0, order: 0 };
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = dice(seed * 15485863);
      const [a, b] = [some(start, r, 7), some(start, r, 8)];
      const at = `seed ${seed}`;
      const { both, result } = judge(start, a, b);
      const [there, back] = [together(start, a, b), together(start, b, a)];
      // The same answer whoever saves second.
      expect('asks' in there, at).toBe('asks' in back);
      if (both.length) {
        count.both += 1;
        // One value that both changed is a question with two answers, and never a mixture.
        expect('asks' in there && there.asks.length, `${at}: ${both.join()}`).toBeGreaterThan(0);
        continue;
      }
      if ('asks' in there) expect(there.asks, `${at}: nothing was touched by both`).toEqual([]);
      const { merged } = shownTogether(start, a, b);
      // Every value is that of whoever changed it, and nothing is lost.
      expect(sorted(valuesOf(merged)), at).toEqual(sorted(result));
      expect(blocksInOrder(merged), at).toBe(merged);
      const [now, ofA, ofB] = [merged, a, b].map(errors);
      const fresh = [...now].filter(([id]) => !ofA.has(id) && !ofB.has(id));
      const orders = newOrders(a, b, merged);
      if (fresh.length || orders.length) {
        count[fresh.length ? 'fault' : 'order'] += 1;
        expect('asks' in there, `${at}: ${fresh.map(([, x]) => x).join()} ${orders.join()}`).toBe(true);
      } else if ('asks' in there) {
        // A fault of before counts as new only where what is typed there, or what is wrong, is another thing now.
        const other = [...now].filter(([id, text]) => [ofA, ofB].some((x) => x.has(id)) && [ofA, ofB].every((x) => x.get(id) !== text || /^(chart|logic):/.test(id)));
        expect(other.length, `${at} asks about nothing: ${there.why.join(' ')}`).toBeGreaterThan(0);
        count.fault += 1;
      } else {
        count.through += 1;
        expect(same(pick(there.project), pick((back as { project: Project }).project)), at).toBe(true);
      }
      if ('asks' in there) for (const text of there.why) expect(text, at).not.toMatch(/ICD-(BLK|BTY)|undefined|\[object/);
    }
    for (const n of Object.values(count)) expect(n, JSON.stringify(count)).toBeGreaterThan(SEEDS / 50);
  }, 300_000);

  it('run in the order that the page says', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const p = some(some(start, dice(seed * 7919), 7), dice(seed * 104729), 8);
      for (const parent of new Set((p.blocks ?? []).flatMap((b) => b.parent ?? []))) expect(resolvedOrder(p, parent).order, `seed ${seed}`).toEqual(orderIn(p, parent));
    }
  });

  it('take the full merge, or get the same by the short way', () => {
    let short = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const r = dice(seed * 32452843);
      const theirs = some(start, r, 8);
      const plain = { ...start, signals: start.signals.map((s, i) => (i === seed % start.signals.length ? { ...s, description: `w${seed}` } : s)) } as Project;
      const mine = r.chance(0.5) ? plain : some(plain, r, 7);
      const quick = shortWay(kept(start), kept(mine), kept(theirs));
      if (!quick) continue;
      short += 1;
      const { merged, asks, conflicts } = shownTogether(start, mine, theirs);
      expect([asks, conflicts], `seed ${seed}`).toEqual([[], []]);
      expect(same(pick(quick as unknown as Project), pick(merged)) && same(quick.signals, merged.signals), `seed ${seed}`).toBe(true);
    }
    expect(short).toBeGreaterThan(60);
  });
});
const pick = (p: Pick<Project, 'blocks' | 'blockTypes'>) => ({ blocks: p.blocks, blockTypes: p.blockTypes });
