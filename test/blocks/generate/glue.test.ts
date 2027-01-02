import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project, SoftwareBlock } from '../../../src/core/model/types';
import { glueOf } from '../../../src/core/blocks/generate/glue';
import { headerOf } from '../../../src/core/blocks/generate/header';
import { BLOCK, PORT, withBlocks } from '../fixture';
import { sampleProject } from '../../../src/webview/model/sample';
import { block as change } from '../edits';
import { randomSoftware } from '../random';
import { callingProgram } from './cppModels';
import { block, blockId, in_, of, out, portId, program, signature } from './programs';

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
    const wrong = change(blockId(7), (b) => { b.logic!.elements[0].type = { base: 'int32' }; })(p);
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
    const maker = block(2, 'maker', 'code', [out('Signals', of('int32'))], { parent: blockId(1) });
    expect(leftOut(program([block(1, 'exec', 'parent', []), maker]), blockId(1))).toContain('A signal cannot have the name Signals.');
    const root = block(1, 'exec', 'parent', [in_('Parts', undefined, { call, calls: portId(2, 1) })]);
    expect(leftOut(program([root, provider(2, 'a', 'beep')]), blockId(1))).toContain('A call from outside cannot have the name Parts.');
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
