import { describe, expect, it } from 'vitest';
import type { BlockPort, Project, SoftwareBlock } from '../../src/core/model/types';
import { callCircles, callsOf } from '../../src/core/blocks/calls';
import { setPort } from '../../src/core/blocks/edit';
import { glueOf } from '../../src/core/blocks/generate/glue';
import { headerOf } from '../../src/core/blocks/generate/header';
import { executionChanges } from '../../src/core/blocks/merged';
import { runChecks } from '../../src/core/checks';
import { sortFindings } from '../../src/core/dispositions';
import { missingParts } from '../../src/core/targets';
import { block, blockId, in_, of, opaque, out, portId, program, signature, struct, typeId } from './generate/programs';

/** The rules of call ports, and what a call line does not change. A made-up program: `exec` with class blocks and callers. */

const call = signature([['count', of('int32'), 'in']]);
const provides = (name: string) => in_(name, undefined, { call });
const calls = (name: string, to?: string) => out(name, undefined, { call, ...(to !== undefined && { calls: to }) });
const inside = { parent: blockId(1) };
const server = (n: number, name: string, ports = [provides('beep')], more: Partial<SoftwareBlock> = {}) => block(n, name, 'code', ports, { ...inside, source: { form: 'class' }, ...more });
const client = (n: number, name: string, ports: Parameters<typeof block>[3], more: Partial<SoftwareBlock> = {}) => block(n, name, 'code', ports, { ...inside, ...more });
const exec = (ports: Parameters<typeof block>[3] = [], more: Partial<SoftwareBlock> = {}) => block(1, 'exec', 'parent', ports, { rateHz: 100, ...more });

const found = (p: Project) => runChecks(p).findings.filter((f) => f.rule === 'block-call');
const said = (p: Project) => found(p).map((f) => `${f.level} ${f.item}: ${f.text}`);
const why = (p: Project, n: number) => {
  const made = headerOf(p, blockId(n), 'a test');
  return 'leftOut' in made ? made.leftOut : 'made';
};

describe('a call port that calls, without a line', () => {
  const p = program([exec(), client(2, 'user', [calls('beep')])]);

  it('is an error that can be opened, and the block is not generated', () => {
    expect(said(p)).toEqual(['Error user.beep: The call port user.beep has no line. Draw a call line from it to the block that provides the call.']);
    expect(missingParts(p, { screen: 'blocks', target: found(p)[0].targets[0].target })).toEqual([]);
    expect(why(p, 2)).toMatch(/has no line to a block that provides the call/);
  });

  it('cannot be optional, and stored data that says so changes nothing', () => {
    expect(setPort(p, portId(2, 1), { optional: true })).toEqual({ refused: 'Only an in port can be optional.' });
    const odd = program([exec(), client(2, 'user', [{ ...calls('beep'), optional: true }])]);
    expect(said(odd)).toEqual(said(p));
    expect(why(odd, 2)).toBe(why(p, 2));
  });

  it('is said at a parent once, and not at the block inside that calls through it', () => {
    const q = program([exec(), block(2, 'mid', 'parent', [calls('beep')], inside), client(3, 'user', [calls('beep', portId(2, 1))], { parent: blockId(2) })]);
    expect(said(q).map((x) => x.split(':')[0])).toEqual(['Error mid.beep']);
  });

  it('is no finding at a root', () => {
    const q = program([exec([calls('beep'), provides('wake')]), client(2, 'user', [calls('beep', portId(1, 1))])]);
    expect(said(q)).toEqual([]);
  });
});

describe('a call port that provides', () => {
  it('needs a class block, in the checks, the header and the calling code alike', () => {
    for (const source of [{ form: 'function' as const }, undefined]) {
      const p = program([exec(), server(2, 'horn', [provides('beep')], { source }), client(3, 'user', [calls('beep', portId(2, 1))])]);
      expect(said(p)).toEqual(['Error horn.beep: Only a class block can provide a call, such as horn.beep. Make horn a class block, or remove the port.']);
      expect(why(p, 2)).toBe('Block exec/horn is not generated. Only a class block can provide a call, such as beep.');
      expect(why(p, 3)).toBe('Block exec/user is not generated. It calls horn, which is not generated.');
      expect(glueOf(p, blockId(1), 'a test')).toHaveProperty('leftOut');
    }
  });

  it('is declared for the hand code by its own block header', () => {
    const made = headerOf(program([exec(), server(2, 'horn')]), blockId(2), 'a test');
    expect('text' in made && made.text).toContain('#include "icd_blocks/exec/horn/calls.hpp"');
    expect('text' in made && made.calls).toContain('virtual void beep(const std::int32_t& count) = 0;');
  });

  it('is an error on a drawn block, which has no code for it', () => {
    const p = program([exec(), block(2, 'modes', 'chart', [calls('beep')], inside)]);
    expect(said(p)).toEqual(['Error modes.beep: Block modes is a chart block, so it cannot have the call port beep. Remove the port.']);
    expect(why(p, 2)).toMatch(/It is drawn/);
  });

  it('of a parent inside needs a line to a block inside: an error when it is called, else a warning', () => {
    const parent = block(2, 'mid', 'parent', [provides('beep')], inside);
    const spare = client(4, 'spare', [], { parent: blockId(2) });
    expect(said(program([exec(), parent, spare]))).toEqual(['Warning mid.beep: No block inside mid answers the call mid.beep. Draw a call line from it to the block inside that provides it.']);
    const used = program([exec(), parent, spare, client(3, 'user', [calls('beep', portId(2, 1))])]);
    expect(said(used).map((x) => x.split(':')[0])).toEqual(['Error mid.beep']);
    expect(why(used, 3)).not.toBe('made');
  });

  it('can have many callers', () => {
    const p = program([exec(), server(2, 'horn'), client(3, 'a', [calls('beep', portId(2, 1))]), client(4, 'b', [calls('beep', portId(2, 1))])]);
    expect(said(p)).toEqual([]);
    expect(callsOf(p).map((c) => [c.caller.name, c.provider.name])).toEqual([['a', 'horn'], ['b', 'horn']]);
  });
});

describe('a provider that is called at two rates', () => {
  const callers = (rateHz: number, port = portId(2, 2)) => [client(3, 'fast', [calls('beep', portId(2, 1))]), client(4, 'slow', [calls('stop', port)], { rateHz })];
  const horn = server(2, 'horn', [provides('beep'), provides('stop')]);

  it('is a warning, also when the two blocks call different ports of it', () => {
    const p = program([exec(), horn, ...callers(50)]);
    expect(said(p)).toEqual(['Warning horn: Block horn keeps its state between calls, and is called at 100 Hz by fast and at 50 Hz by slow. Check that it is right at each of these rates.']);
  });

  it('is nothing at one rate, whatever the rate of the provider', () => {
    expect(said(program([exec(), { ...horn, rateHz: 25 }, ...callers(100)]))).toEqual([]);
  });

  it('is found through parents, at the rate of the block that calls', () => {
    const slow = [block(5, 'mid', 'parent', [calls('stop', portId(2, 2))], { ...inside, rateHz: 10 }), client(6, 'deep', [calls('stop', portId(5, 1))], { parent: blockId(5) })];
    const p = program([exec(), horn, callers(100)[0], ...slow]);
    expect(found(p).map((f) => f.text)).toEqual([expect.stringContaining('at 100 Hz by fast and at 10 Hz by deep')]);
  });
});

describe('a caller that runs before the block that it calls', () => {
  const horn = (n: number, more: Partial<SoftwareBlock> = {}) => server(n, 'horn', undefined, more);
  /** `user` has the lower ID, so it runs first where nothing else says so. */
  const early = (one: Partial<SoftwareBlock> = {}, two: Partial<SoftwareBlock> = {}) => program([exec(), client(2, 'user', [calls('beep', portId(3, 1))], one), horn(3, two)]);
  const TEXT = 'user calls horn.beep before horn has run in the same step, as user runs before horn in exec. What the call reads of horn can then be from before this step. '
    + 'If that is not right, give both an order, and horn the lower one. If it is meant, set the order of both as it is now, or accept this warning.';

  it('is a warning at the call line, which says what to do, and the program is still written', () => {
    const p = early();
    expect(said(p)).toEqual([`Warning user.beep: ${TEXT}`]);
    expect(found(p)[0].targets[0].target).toMatchObject({ block: blockId(1), item: portId(2, 1) });
    expect(glueOf(p, blockId(1), 'a test')).toHaveProperty('code');
  });

  it('is none once the other runs first, or the person has set the order of both', () => {
    expect(said(early({}, { order: 1 }))).toEqual([]);
    expect(said(early({ order: 1 }, { order: 2 }))).toEqual([]);
    // One of them alone, or two equal ones, say nothing of the two.
    for (const p of [early({ order: 1 }), early({ order: 1 }, { order: 1 })]) expect(said(p)).toHaveLength(1);
  });

  it('says what helps: an order, or a delay where the other block waits for data of this one', () => {
    expect(said(early({ order: 3 }))[0]).toContain('give horn a lower order than user, which has 3. If it is meant');
    expect(said(early({ order: 1 }))[0]).toContain('give both an order, and horn the lower one.');
    const fed = (order?: number, delayed?: boolean, own?: number) => program([
      exec(), client(2, 'user', [calls('beep', portId(3, 1)), out('a', of('int32'))], { order: own }),
      server(3, 'horn', [provides('beep'), in_('b', of('int32'), { from: portId(4, 2) })], { order }),
      client(4, 'between', [in_('a', of('int32'), { from: portId(2, 2), ...(delayed && { delayed }) }), out('b', of('int32'))]),
    ]);
    expect(said(fed())[0]).toContain('horn waits for data of user, so an order alone does not help. Set a delay on a line between them, and give both an order, and horn the lower one.');
    // What it says is right: the order alone changes nothing, and with the delay it does.
    expect(said(fed(1))).toHaveLength(1);
    expect(said(fed(1, true, 2))).toEqual([]);
  });

  it('can be accepted, until something else calls too early', () => {
    const p = early();
    const [f] = found(p);
    const accepted: Project = { ...p, dispositions: [{ finding: f.id, item: f.item, text: f.text, evidence: f.evidence, reason: 'The last value is meant.', reviewer: 'A', date: '2027-01-02' }] };
    expect(sortFindings(runChecks(accepted), accepted.dispositions).open.filter((x) => x.rule === 'block-call')).toEqual([]);
  });

  it('counts only where both run in one step, with rates and start steps on every level', () => {
    const half = { rateHz: 50 };
    expect(said(early(half, half))).toHaveLength(1);
    expect(said(early(half, { ...half, startStep: 2 }))).toEqual([]);
    expect(said(early(half))).toHaveLength(1);
    // Every 2nd step from the 2nd on, and every 3rd: they meet in the 4th.
    expect(said(program([exec([], { rateHz: 60 }), client(2, 'user', [calls('beep', portId(3, 1))], { rateHz: 30, startStep: 2 }), horn(3, { rateHz: 20 })]))).toHaveLength(1);
    // Inside `mid`, steps 2 and 6 of `exec`. The horn runs in steps 1, 3, 5.
    const deep = (rateHz: number, startStep: number) => program([exec(), block(2, 'mid', 'parent', [calls('beep', portId(4, 1))], { ...inside, rateHz: 50, startStep: 2 }), client(3, 'user', [calls('beep', portId(2, 1))], { parent: blockId(2), rateHz: 25 }), horn(4, { rateHz, startStep })]);
    expect(said(deep(50, 1))).toEqual([]);
    expect(said(deep(50, 2))).toHaveLength(1);
    expect(said(deep(25, 2))).toHaveLength(1);
    expect(said(deep(25, 4))).toEqual([]);
  });

  it('is found through parents on both sides, at the line between them, once for all that call through it', () => {
    const p = program([
      exec(), block(2, 'left', 'parent', [calls('beep', portId(5, 1))], inside),
      client(3, 'a', [calls('beep', portId(2, 1))], { parent: blockId(2) }), client(4, 'b', [calls('beep', portId(2, 1))], { parent: blockId(2) }),
      block(5, 'right', 'parent', [in_('beep', undefined, { call, calls: portId(6, 1) })], inside), horn(6, { parent: blockId(5) }),
    ]);
    expect(said(p)).toEqual([`Warning left.beep: a and b call horn.beep before horn has run in the same step, as left runs before right in exec. What the call reads of horn can then be from before this step. If that is not right, give both an order, and right the lower one. If it is meant, set the order of both as it is now, or accept this warning.`]);
    expect(found(p)[0].targets[0].target).toMatchObject({ item: portId(2, 1) });
    const turned = { ...p, blocks: p.blocks!.map((b) => (b.name === 'right' ? { ...b, order: 1 } : b)) };
    expect(said(turned)).toEqual([]);
  });

  it('says nothing where a rate is wrong, which is an error already, and where the provider keeps nothing', () => {
    expect(said(early({ rateHz: 30 }))).toEqual([]);
    expect(said(early({}, { source: { form: 'function' } }))).toEqual([expect.stringContaining('Only a class block can provide')]);
  });

  it('is told of in "How the program runs", when it changes and not when the call is new', () => {
    const calm = early({}, { order: 1 });
    const told = (a: Project, b: Project) => executionChanges(a, b).filter((x) => x.what === 'call').map((x) => x.text);
    expect(told(calm, early())).toEqual(['user.beep now calls horn before that has run in the same step, so it can read what is from before this step.']);
    expect(told(early(), calm)).toEqual(['user.beep does not call horn before that has run in the same step any more.']);
    expect(told(early(), early())).toEqual([]);
    const without = { ...early(), blocks: early().blocks!.map((b) => (b.name === 'user' ? { ...b, ports: [] } : b)) };
    expect(told(without, early())).toEqual([]);
  });
});

describe('a circle of calls', () => {
  const ring = (n: number) => program([exec(), ...Array.from({ length: n }, (_, i) => server(i + 2, `b${i}`, [provides('beep'), calls('next', portId(((i + 1) % n) + 2, 1))]))]);

  /** Of blocks that call each other, one always runs before the other. That is said by itself. */
  const circles = (p: Project) => said(p).filter((x) => x.includes('in a circle'));

  it('is one warning with the path', () => {
    expect(circles(ring(3))).toEqual(['Warning b0: The calls go round in a circle: b0 calls b1.beep, b1 calls b2.beep and b2 calls b0.beep. A call can then reach a block that is in the middle of its own work. Check that the code allows this.']);
  });

  it('is found through a parent, and is no error: the program is still written', () => {
    const a = server(2, 'a', [provides('beep'), calls('next', portId(3, 1))]);
    const mid = block(3, 'mid', 'parent', [in_('beep', undefined, { call, calls: portId(4, 1) }), calls('next', portId(2, 1))], inside);
    const b = server(4, 'b', [provides('beep'), calls('next', portId(3, 2))], { parent: blockId(3) });
    const p = program([exec(), a, mid, b]);
    expect(circles(p)).toEqual([expect.stringContaining('a calls b.beep and b calls a.beep')]);
    expect(glueOf(p, blockId(1), 'a test')).toHaveProperty('code');
  });

  it('is not there in a line of calls, and a line that goes round through parents ends', () => {
    expect(callCircles(program([exec(), server(2, 'a', [calls('next', portId(3, 1))]), server(3, 'b')]))).toEqual([]);
    const broken = program([exec(), block(2, 'mid', 'parent', [calls('beep', portId(2, 1))], inside), client(3, 'user', [calls('beep', portId(2, 1))])]);
    expect(callsOf(broken)).toEqual([]);
  });

  it('is found in a ring of 2,000 blocks in little time', () => {
    const p = ring(2000);
    const start = performance.now();
    expect(callCircles(p)[0]).toHaveLength(2000);
    expect(performance.now() - start).toBeLessThan(10000);
  });
});

describe('the signatures of the two ends of a call line', () => {
  it('differ by direction, unit, length, result and the name of a struct, each said once, and the caller is not generated', () => {
    const types = [struct(1, 'Wind', [['speed', of('double')]]), struct(2, 'Gust', [['speed', of('double')]])];
    const one = signature([['count', of('int32'), 'in']], of('bool'));
    const wind = (n: number) => signature([['wind', of(typeId(n)), 'in']]);
    const pairs: [typeof one, typeof one, string][] = [
      [signature([['count', of('int32'), 'out']], of('bool')), one, 'Parameter 1. Direction: out and in.'],
      [signature([['count', of('int32', { unit: 'ft' }), 'in']], of('bool')), one, 'Parameter 1. Unit: ft and no unit.'],
      [signature([['count', of('int32', { length: 3 }), 'in']], of('bool')), signature([['count', of('int32', { length: 4 }), 'in']], of('bool')), 'Parameter 1. Length: 3 and 4.'],
      [signature([['count', of('int32'), 'in']], of('uint8')), one, 'Result. Type: uint8 and bool.'],
      [wind(1), wind(2), 'Parameter 1. Struct: Wind and Gust.'],
    ];
    for (const [from, to, what] of pairs) {
      const p = program([exec(), server(2, 'horn', [in_('beep', undefined, { call: to })]), client(3, 'user', [out('beep', undefined, { call: from, calls: portId(2, 1) })])], types);
      expect(runChecks(p).findings.filter((f) => /^block-(call|line|type)/.test(f.rule)).map((f) => f.text)).toEqual([`The line from user.beep to horn.beep has ends that differ. ${what} Make both ends the same.`]);
      expect(why(p, 3)).toContain(what);
    }
  });
});

describe('what follows from another finding', () => {
  const rules = (p: Project) => runChecks(p).findings.filter((f) => /^block-(call|line-place|parent)$/.test(f.rule)).map((f) => `${f.rule} ${f.item}`);

  it('is not said: a line that cannot be is no call, so it closes no circle', () => {
    expect(rules(program([exec(), server(2, 'a', [provides('beep'), calls('next', portId(2, 1))])]))).toEqual(['block-line-place a.next']);
    const far = program([exec(), block(2, 'mid', 'parent', [], inside), server(3, 'a', [provides('beep'), calls('next', portId(4, 1))], { parent: blockId(2) }), server(4, 'b', [provides('beep'), calls('next', portId(3, 1))])]);
    expect(rules(far)).toEqual(['block-line-place a.next', 'block-line-place b.next']);
  });

  it('is not said: no two rates of a provider that is no class block, and none by a chart, which cannot call', () => {
    const fast = client(3, 'fast', [calls('beep', portId(2, 1))]);
    expect(rules(program([exec(), server(2, 'horn', undefined, { source: { form: 'function' } }), fast, client(4, 'slow', [calls('beep', portId(2, 1))], { rateHz: 50 })]))).toEqual(['block-call horn.beep']);
    expect(rules(program([exec(), server(2, 'horn'), fast, block(4, 'modes', 'chart', [calls('beep', portId(2, 1))], { ...inside, rateHz: 50 })]))).toEqual(['block-call modes.beep']);
  });

  it('is not said: nothing of the call ports of blocks that are inside each other', () => {
    expect(rules(program([exec(), block(2, 'a', 'parent', [calls('beep')], { parent: blockId(3) }), block(3, 'b', 'parent', [calls('beep')], { parent: blockId(2) })]))).toEqual(['block-parent a']);
  });
});

describe('a parent inside that only another parent hands a call to', () => {
  const blocks = [block(2, 'mid', 'parent', [in_('beep', undefined, { call, calls: portId(3, 1) })], inside), block(3, 'deep', 'parent', [provides('beep')], { parent: blockId(2) }), client(4, 'spare', [], { parent: blockId(3) })];

  it('is a warning while no block calls, as the program is written', () => {
    const p = program([exec(), ...blocks]);
    expect(said(p).map((x) => x.split(':')[0])).toEqual(['Warning deep.beep']);
    expect(glueOf(p, blockId(1), 'a test')).toHaveProperty('code');
  });

  it('is an error when a block calls, or a call from outside comes in, as it is not written', () => {
    for (const p of [program([exec(), ...blocks, client(5, 'user', [calls('beep', portId(2, 1))])]), program([exec([in_('wake', undefined, { call, calls: portId(2, 1) })]), ...blocks])]) {
      expect(said(p).map((x) => x.split(':')[0])).toEqual(['Error deep.beep']);
      expect(glueOf(p, blockId(1), 'a test')).toHaveProperty('leftOut');
    }
  });
});

describe('a project without call ports', () => {
  it('has nothing of these rules', () => {
    const p = program([exec(), client(2, 'user', [out('x', of('bool'))])]);
    expect(runChecks(p).findings.map((f) => f.rule)).not.toContain('block-call');
  });
});

describe('the ends of a line with an opaque type', () => {
  it('must name the same type', () => {
    const types = [opaque(1, 'Handle', 'queue::Handle', { header: 'queue.hpp' }), opaque(2, 'Mask', 'queue::Mask', { header: 'queue.hpp' })];
    const line = (to: number) => program([exec(), client(2, 'a', [out('x', of(typeId(1)))]), client(3, 'b', [in_('y', of(typeId(to)), { from: portId(2, 1) } as Partial<BlockPort>)])], types);
    const rules = (p: Project) => runChecks(p).findings.filter((f) => f.rule === 'block-line-type').map((f) => f.text);
    expect(rules(line(1))).toEqual([]);
    expect(rules(line(2))).toEqual(['The line from a.x to b.y has ends that differ. Type: Handle and Mask. Make both ends the same.']);
  });
});
