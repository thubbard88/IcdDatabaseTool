import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project, SoftwareBlock } from '../../../src/core/model/types';
import { glueOf } from '../../../src/core/blocks/generate/glue';
import { headerOf } from '../../../src/core/blocks/generate/header';
import { fullOrder } from '../../../src/core/blocks/order';
import { BLOCK, PORT, withBlocks } from '../fixture';
import { sampleProject } from '../../../src/webview/model/sample';
import { block as change } from '../edits';
import { randomSoftware } from '../random';
import { callingProgram } from './cppModels';
import { block, blockId, drawn, in_, of, out, portId, program, signature } from './programs';

const RECORDED = join(import.meta.dirname, '../../expected/blocks');

/** The fixture with the mark that its lines between two rates need, without which it has an error. */
function fixture(): Project {
  const p = withBlocks();
  for (const b of p.blocks!) for (const x of b.ports) if (x.from === PORT.alarm) x.rateChange = true;
  return p;
}

function made(p: Project, id: string) {
  const result = glueOf(p, id, 'a test');
  if ('leftOut' in result) throw new Error(result.leftOut);
  return result;
}
const leftOut = (p: Project, id: string) => {
  const result = glueOf(p, id, 'a test');
  return 'leftOut' in result ? result.leftOut : 'made';
};

describe('the recorded calling code of the program of the fixture', () => {
  it('is what is made now', () => {
    const { header, code } = made(fixture(), BLOCK.exec);
    for (const [name, text] of [['calls-exec.hpp', header], ['calls-exec.cpp', code]] as const) {
      const file = join(RECORDED, name);
      if (process.env.RECORD) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
      expect(existsSync(file) && readFileSync(file, 'utf8').replaceAll('\r\n', '\n')).toBe(text);
    }
  });
});

describe('the calling code', () => {
  const p = callingProgram();
  const all = () => [1, 3].flatMap((n) => { const { header, code } = made(p, blockId(n)); return [header, code]; });

  it('has no heap, no exceptions and no std::function', () => {
    for (const text of all()) expect(text).not.toMatch(/\bnew\b|malloc|\bthrow\b|std::function/);
  });

  it('is the same to the byte, whatever the order of the lists', () => {
    const turned = structuredClone(p);
    turned.blocks!.reverse();
    for (const b of turned.blocks!) b.ports.reverse();
    const { header, code } = made(turned, blockId(1));
    expect([header, code]).toEqual(all().slice(0, 2));
  });

  it('is not written for a block that is no parent, or that is not there', () => {
    expect(leftOut(p, blockId(2))).toBe('Block filter is a code block, so there is no calling code for it.');
    expect(leftOut(p, 'ICD-BLK-999999')).toBe('There is no block ICD-BLK-999999.');
  });

  it('is not written for a block with an error, nor for a parent of it', () => {
    // The logic block inside the inner parent loses its line.
    const broken = change(blockId(5), (b) => { delete b.ports[0].from; })(p);
    for (const [id, path] of [[3, 'exec/guidance'], [1, 'exec']] as const) {
      expect(leftOut(broken, blockId(id))).toBe(`Block ${path} is not generated. In port limit.wanted has no line. Draw a line to it, or mark it optional.`);
    }
  });

  it('is not written with a chart or a logic diagram that has an error, also where the rules of all blocks only warn', () => {
    // A chart without states: block-empty warns, and the rules of charts refuse it.
    const empty = change(blockId(5), (b) => { b.chart = { states: [], transitions: [] }; })(p);
    expect(leftOut(empty, blockId(1))).toMatch(/^Block exec is not generated\. .*state/);
    const wrong = change(blockId(7), (b) => { b.logic!.elements[0].type = { base: 'bool' }; })(p);
    expect(leftOut(wrong, blockId(1))).toMatch(/^Block exec is not generated\. /);
  });

  it('is not written for a block whose file Windows cannot make', () => {
    for (const name of ['aux', 'CON', 'Nul', 'com1', 'lpt9']) {
      const q = change(blockId(2), (b) => { b.name = name; })(p);
      const own = headerOf(q, blockId(2), 'a test');
      expect('leftOut' in own && own.leftOut).toContain('Windows can make no file with this name');
      expect(leftOut(q, blockId(1))).toBe(`Block exec is not generated. It holds ${name}, which is not generated.`);
    }
    // Only a whole name is taken, and only that of a block.
    expect(leftOut(change(blockId(2), (b) => { b.name = 'com10'; b.ports[0].name = 'aux'; })(p), blockId(1))).toBe('made');
  });

  it('is not written for a line that no block feeds', () => {
    const passing = (n: number) => block(n, 'around', 'code', [in_('a', of('int32'), { from: portId(n, 2), delayed: true }), out('b', of('int32'), { passesOn: portId(n, 1) })], { parent: blockId(1) });
    const user = block(3, 'user', 'code', [in_('value', of('int32'), { from: portId(2, 2) })], { parent: blockId(1) });
    expect(leftOut(program([block(1, 'exec', 'parent', []), passing(2), user]), blockId(1))).toContain('only handed round in a circle');
  });

  it('keeps one delay in each parent, each with its own value of the last step', () => {
    // The parent takes the value delayed, and a parent inside takes it delayed once more.
    const inner: SoftwareBlock[] = [
      block(3, 'inner', 'parent', [in_('value', of('int32'), { from: portId(2, 1), delayed: true })], { parent: blockId(1) }),
      block(4, 'reader', 'code', [in_('value', of('int32'), { from: portId(3, 1), delayed: true })], { parent: blockId(3) }),
    ];
    const maker = block(2, 'maker', 'code', [out('made', of('int32'))], { parent: blockId(1) });
    const q = program([block(1, 'exec', 'parent', []), maker, ...inner]);
    expect(made(q, blockId(1)).code).toContain('last_.made = signals_.made;');
    expect(made(q, blockId(3)).code).toContain('last_.made = in.value;');
  });

  it('is not written where one parent would need two variables of one name', () => {
    // A parent inside gives out the value of the step before, and the parent reads that and the new one.
    const maker = block(2, 'maker', 'code', [out('made', of('int32'))], { parent: blockId(1) });
    const inner = block(3, 'inner', 'parent', [in_('value', of('int32'), { from: portId(2, 1) }), out('old', of('int32'), { from: portId(4, 2) })], { parent: blockId(1) });
    const keeper = block(4, 'keeper', 'code', [in_('a', of('int32'), { from: portId(3, 1), delayed: true }), out('b', of('int32'), { passesOn: portId(4, 1) })], { parent: blockId(3) });
    const user = block(5, 'user', 'code', [in_('new_value', of('int32'), { from: portId(2, 1) }), in_('old_value', of('int32'), { from: portId(3, 2) })], { parent: blockId(1) });
    expect(leftOut(program([block(1, 'exec', 'parent', []), maker, inner, keeper, user]), blockId(1))).toBe('Block exec is not generated. It would need two variables with the name made, for two values of one signal. Give a block on the way an out port of its own.');
  });

  it('is not written for names that would meet in C++', () => {
    const call = signature([['count', of('int32'), 'in']]);
    const provider = (n: number, name: string, port: string) => block(n, name, 'code', [in_(port, undefined, { call })], { parent: blockId(1), source: { form: 'class' } });
    expect(leftOut(program([block(1, 'exec', 'parent', []), provider(2, 'a', 'b_c'), provider(3, 'a_b', 'c')]), blockId(1))).toContain('Two entries of Parts would have the name a_b_c.');
    const root = block(1, 'exec', 'parent', [in_('Parts', undefined, { call, calls: portId(2, 1) })]);
    expect(leftOut(program([root, provider(2, 'a', 'beep')]), blockId(1))).toContain('A call port cannot have the name Parts here');
  });

  it('is not written for a call from outside with a parameter that would hide the parts', () => {
    const call = signature([['parts_', of('int32'), 'in']]);
    const provider = block(2, 'a', 'code', [in_('beep', undefined, { call })], { parent: blockId(1), source: { form: 'class' } });
    const root = block(1, 'exec', 'parent', [in_('sound', undefined, { call, calls: portId(2, 1) })]);
    expect(leftOut(program([root, provider]), blockId(1))).toContain('Parameter parts_ of sound cannot be used as a name in C++');
  });

  it('is not written where two parents keep the same signal, each from its own last step', () => {
    // Both give out the value of a step before. The second runs at every other step, so its value is an older one.
    const keeper = (n: number, name: string, more: Partial<SoftwareBlock>) => {
      const mark = more.rateHz ? { rateChange: true as const } : {};
      return [
        block(n, name, 'parent', [in_('value', of('int32'), { from: portId(1, 1), ...mark }), out('old', of('int32'), { from: portId(n + 1, 2) })], { parent: blockId(1), ...more }),
        block(n + 1, 'hand', 'code', [in_('a', of('int32'), { from: portId(n, 1), delayed: true }), out('b', of('int32'), { passesOn: portId(n + 1, 1) })], { parent: blockId(n) }),
      ];
    };
    const reader = (from: string, second: string) => block(6, 'reader', 'code', [in_('x', of('int32'), { from }), in_('y', of('int32'), { from: second, rateChange: true })], { parent: blockId(1) });
    const root = block(1, 'exec', 'parent', [in_('made', of('int32'))], { rateHz: 100 });
    const q = program([root, ...keeper(2, 'fast', {}), ...keeper(4, 'slow', { rateHz: 50 }), reader(portId(2, 2), portId(4, 2))]);
    expect(leftOut(q, blockId(1))).toBe('Block exec is not generated. It would need two variables with the name made, for two values of one signal. Give a block on the way an out port of its own.');
  });

  it('needs one variable for one value that comes in through two ports', () => {
    const inner = block(2, 'inner', 'parent', [in_('a', of('int32'), { from: portId(1, 1) }), in_('b', of('int32'), { from: portId(1, 1) })], { parent: blockId(1) });
    const reader = block(3, 'reader', 'code', [in_('x', of('int32'), { from: portId(2, 1), delayed: true }), in_('y', of('int32'), { from: portId(2, 2), delayed: true })], { parent: blockId(2) });
    const { code } = made(program([block(1, 'exec', 'parent', [in_('made', of('int32'))]), inner, reader]), blockId(2));
    expect(code).toContain('Block::step({last_.made, last_.made}, {}, {});');
  });

  it('gives parts only to a block that takes some, also where a call out of the program has its name', () => {
    const call = signature([['count', of('int32'), 'in']]);
    const root = block(1, 'exec', 'parent', [out('watch', undefined, { call })]);
    const inner = block(3, 'inner', 'parent', [], { parent: blockId(1) });
    const beeper = block(4, 'beeper', 'code', [], { parent: blockId(3), source: { form: 'class' } });
    const { code } = made(program([root, block(2, 'watch', 'parent', [], { parent: blockId(1) }), inner, beeper]), blockId(1));
    expect(code).toContain('children_{::icd_blocks::exec::watch::Block{}, ::icd_blocks::exec::inner::Block{parts.inner}}');
  });

  it('says what it does not use, also where a block has the name of it', () => {
    const named = (n: number, name: string) => block(n, name, 'code', [], { parent: blockId(2) });
    const { code } = made(program([block(1, 'exec', 'parent', []), block(2, 'inner', 'parent', [], { parent: blockId(1) }), named(3, 'in'), named(4, 'out')]), blockId(2));
    expect(code).toContain('  static_cast<void>(in);\n  static_cast<void>(out);\n  // 1.1 in\n  ::icd_blocks::exec::inner::in::Block::step({}, {}, {});');
  });

  it('starts the outputs of a root with the first values of their signals', () => {
    const maker = block(2, 'maker', 'code', [out('made', of('int32'), { initial: '4' })], { parent: blockId(1) });
    const root = block(1, 'exec', 'parent', [out('given', of('int32'), { from: portId(2, 1) })]);
    expect(made(program([root, maker]), blockId(1)).header).toContain('std::int32_t given = 4;');
  });

  it('has before each call the number that the diagram shows, and how often the block runs', () => {
    const said = [1, 3].flatMap((n) => [...made(p, blockId(n)).code.matchAll(/^  \/\/ ([\d.]+) (\w+)(.*)$/gm)].map(([, number, name, rate]) => ({ number, name, rate })));
    const shown = fullOrder(p, blockId(1)).map(({ block: id, number }) => ({ number, name: p.blocks!.find((b) => b.id === id)!.name }));
    expect(said.map(({ number, name }) => ({ number, name })).sort((a, b) => (a.number < b.number ? -1 : 1))).toEqual(shown.sort((a, b) => (a.number < b.number ? -1 : 1)));
    expect(said.find((x) => x.name === 'guidance')!.rate).toBe(': every 2 steps, first at step 2');
    expect(said.find((x) => x.name === 'filter')!.rate).toBe('');
  });

  it('has stateFault() in each parent with a chart inside, on any level, and in no other', () => {
    const chart = (n: number, name: string, parent: number) => drawn(block(n, name, 'chart', [], { parent: blockId(parent) }));
    const parent = (n: number, name: string, around: number) => block(n, name, 'parent', [], { parent: blockId(around) });
    const q = program([block(1, 'exec', 'parent', []), parent(2, 'outer', 1), parent(3, 'plain', 1), chart(4, 'modes', 1), parent(5, 'inner', 2), chart(6, 'deep', 5), block(7, 'hand', 'code', [], { parent: blockId(3) })]);
    const body = (n: number) => /bool Block::stateFault\(\) const \{\n(.*?)\n\}/s.exec(made(q, blockId(n)).code)?.[1];
    expect(body(1)).toBe('  return children_.outer.stateFault()\n      || children_.modes.stateFault();');
    expect(body(2)).toBe('  return children_.inner.stateFault();');
    expect(body(5)).toBe('  return children_.deep.stateFault();');
    for (const n of [1, 2, 5]) expect(made(q, blockId(n)).header).toContain('\n  bool stateFault() const;\n');
    expect(made(q, blockId(3)).header + made(q, blockId(3)).code).not.toContain('stateFault');
  });

  it('throws on no project, whatever its blocks hold', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const damaged = { ...sampleProject(), ...randomSoftware(seed) };
      for (const b of damaged.blocks ?? []) expect(() => glueOf(damaged, b.id, 'a test'), `seed ${seed}`).not.toThrow();
    }
  });

  it('gives a call from outside to the block inside that provides it', () => {
    const call = signature([['count', of('int32'), 'in']], of('bool'));
    const beeper = block(2, 'beeper', 'code', [in_('beep', undefined, { call })], { parent: blockId(1), source: { form: 'class' } });
    const q = program([block(1, 'exec', 'parent', [in_('sound', undefined, { call, calls: portId(2, 1) })]), beeper]);
    const { header, code } = made(q, blockId(1));
    expect(header).toContain('bool sound(const std::int32_t& count);');
    expect(code).toContain('bool Block::sound(const std::int32_t& count) {\n  return parts_.beeper_beep.beep(count);\n}');
  });

  it('fills an array in place', () => {
    const maker = block(2, 'maker', 'code', [out('made', of('uint8', { length: 3 }), { initial: '4' })], { parent: blockId(1) });
    const q = program([block(1, 'exec', 'parent', []), maker]);
    expect(made(q, blockId(1)).code).toContain('signals_.made.fill(std::uint8_t{4});');
  });

  it('uses a type of the project by its name', () => {
    expect(made(fixture(), BLOCK.exec).code).toContain('signals_.nav_state = types::NavState{};');
  });
});

describe('the next step after the ports of the ICD (#452)', () => {
  it('is named in the calling code of a root with a bound port, and only there', () => {
    const p = fixture();
    const unbound = { ...p, blocks: p.blocks!.map((b) => ({ ...b, ports: b.ports.map(({ icd: _gone, ...x }) => x) })) };
    const said = 'The code that fills them from the decoded bus messages is not generated.';
    expect(made(p, BLOCK.exec).code).toContain(said);
    expect(made(unbound, BLOCK.exec).code).not.toContain(said);
  });
});
