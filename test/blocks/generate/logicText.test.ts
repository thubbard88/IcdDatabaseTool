// @vitest-environment node
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { oldFiles } from '../../../scripts/blockCpp.mjs';
import { logicCode } from '../../../src/core/blocks/generate/logic';
import type { ElementOptions } from '../../../src/core/blocks/logic/types';
import type { Project, SoftwareBlock } from '../../../src/core/model/types';
import { BLOCK, withBlocks } from '../fixture';
import { build, typeOf } from '../logic/build';
import { DIAGRAMS } from '../logic/diagrams';
import { filesOf } from './logicCases';
import { projectOf } from './logicModels';
import { randomLogic } from './logicRandom';
import { blockId } from './programs';

/** What the text of the code of a logic block is, and when there is none. No compiler is needed. */

const SOURCE = 'baseline B1, revision r1, checksum abc';
const codeOf = (p: Project, id = blockId(1)) => {
  const made = logicCode(p, id, SOURCE);
  return 'leftOut' in made ? made.leftOut : made.code;
};
const stepOf = (code: string) => code.slice(code.indexOf('::step('), code.indexOf('}  // namespace'));
const one = (logic: Parameters<typeof projectOf>[0][number]['logic'], dt = 0.5) => projectOf([{ name: 'work', logic, dt }]);
const edited = (p: Project, change: (b: SoftwareBlock) => SoftwareBlock): Project => ({ ...p, blocks: p.blocks!.map(change) });

it('has the generated files of its C++ cases checked in, for Bazel', () => {
  const dir = resolve('test/cpp/cases/logic-monitor');
  const files = filesOf('cases/logic-monitor')!;
  if (process.env.RECORD) {
    rmSync(join(dir, 'icd_blocks'), { recursive: true, force: true });
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
  }
  expect(oldFiles(dir, files)).toEqual([]);
});

it('writes the fault monitor with one line for each element, by name', () => {
  const p = one(DIAGRAMS['fault-monitor']);
  const lines = stepOf(codeOf(p)).split('\n').filter((l) => /^ {2}(const|bool|if|latch|held|fault|out\.)/.test(l));
  expect(lines).toEqual([
    '  const double diff = (in.a - in.b);',
    '  const double size = std::fabs(diff);',
    '  const double limit = 5.0;',
    '  const bool over = (size > limit);',
    '  bool held{};',
    '  if (!over) { held_count = 0U; } else if (held_count < static_cast<std::uint32_t>(5U)) { ++held_count; }',
    '  held = held_count >= static_cast<std::uint32_t>(5U);',
    '  bool fault{};',
    '  fault_on = !in.reset && (held || fault_on);',
    '  fault = fault_on;',
    '  out.over_now = over;',
    '  out.fault_out = fault;',
  ]);
  expect(codeOf(p)).toContain('// On delay "held" (ICD-BLK-200001-E100004): on 2 s. 2 s is reached 4 steps of 0.5 s after a change');
});

it('gives the same bytes for lists in another order', () => {
  const back = <T>(list: readonly T[]) => [...list].reverse();
  for (let seed = 1; seed <= 20; seed++) {
    const { logic, dt } = randomLogic(seed);
    const p = one(logic, dt);
    const mixed = edited(p, (b) => ({ ...b, ports: back(b.ports), logic: { elements: back(b.logic!.elements) } }));
    expect(logicCode(mixed, blockId(1), SOURCE), `seed ${seed}`).toEqual(logicCode(p, blockId(1), SOURCE));
  }
});

it('names an element that feeds two out ports after the first by place, however the ports are listed', () => {
  const logic = build({ a: 'boolean' }, { e: [{ kind: 'NOT' }, 'a'] }, { y: ['boolean', 'e'], z: ['boolean', 'e'] });
  const p = one({ ...logic, elements: [{ ...logic.elements[0], name: '' }] });
  const mixed = edited(p, (b) => ({ ...b, ports: [...b.ports].reverse() }));
  expect(codeOf(p)).toContain('const bool y = (!in.a);');
  expect(codeOf(mixed)).toBe(codeOf(p));
});

it('writes a gate with many ports as one line for each 64 ports, without a second name for a value that comes again', () => {
  const gate = (ports: number, shape: string) => stepOf(codeOf(one(build({ a: shape, b: 'boolean' }, { e: [{ kind: 'NOR', inputs: ports }, 'b', ...Array.from({ length: ports - 1 }, () => 'a')] }, { y: [shape, 'e'] }))));
  expect(gate(64, 'boolean')).toContain('const bool e = (!(in.b || in.a || a_again || a_again_2');
  const long = gate(65, 'boolean');
  expect(long).not.toContain('again');
  expect(long).toContain('  bool e{};\n  e = false;\n  for (const bool each : {in.b, in.a, ');
  expect(long).toContain(', in.a}) { e = (e || each); }\n  for (const bool each : {in.a}) { e = (e || each); }\n  e = (!e);\n');
  expect(gate(65, 'boolean[3]')).toContain('  for (std::size_t i = 0U; i < 3U; ++i) {\n    e[i] = false;\n    for (const bool each : {in.b, in.a[i], ');
});

it('names an element with the lowest ID among those whose type cannot be generated, however they are listed', () => {
  const type = typeOf('boolean[2]');
  const logic = build({}, { a: [{ kind: 'constant', type }], b: [{ kind: 'constant', type }] }, {});
  const p = edited(one(logic), (b) => ({ ...b, logic: { elements: b.logic!.elements.map((e) => ({ ...e, type: { base: 'bool', length: 0 } })) } }));
  const mixed = edited(p, (b) => ({ ...b, logic: { elements: [...b.logic!.elements].reverse() } }));
  expect(codeOf(p)).toContain('Element a has');
  expect(codeOf(mixed)).toBe(codeOf(p));
});

it('names a variable after its element, or the out port that it feeds, or its kind and number', () => {
  const not: ElementOptions = { kind: 'NOT' };
  const logic = build({ in_: 'boolean' }, { a: [not, 'in_'], b: [not, 'in_'], c: [not, 'in_'], d: [not, 'in_'], e: [not, 'in_'] }, { y: ['boolean', 'b'] });
  const names = { a: 'Too high!', b: undefined, c: 'and', d: 'Too_high', e: 'FLT_MAX' };
  const p = one({ ...logic, elements: logic.elements.map((x) => ({ ...x, name: names[x.id as 'a'] ?? '' })) });
  const code = codeOf(p);
  for (const name of ['Too_high', 'y', 'not_100002', 'Too_high_100003', 'not_100004']) expect(code, name).toContain(` ${name} = (!in.in_);`);
});

it('keeps a name from ending its comment', () => {
  const logic = build({ a: 'boolean' }, { e: [{ kind: 'NOT' }, 'a'] }, { y: ['boolean', 'e'] });
  const code = codeOf(one({ ...logic, elements: [{ ...logic.elements[0], name: 'x\n#error in.\\' }] }));
  expect(code).not.toMatch(/^#error in/m);
});

it('says that a parameter is not used, also when a comment names it', () => {
  const logic = build({}, { k: [{ kind: 'constant', type: typeOf('boolean'), value: ['true'] }] }, { y: ['boolean', 'k'] });
  const code = codeOf(one({ ...logic, elements: [{ ...logic.elements[0], name: 'in.a' }] }));
  expect(code).toContain('static_cast<void>(in);');
  expect(code).not.toContain('static_cast<void>(out);');
});

describe('no code, and why', () => {
  const fixture = () => withBlocks();

  it('is not a logic block', () => {
    expect(codeOf(fixture(), BLOCK.filter)).toBe(`There is no logic block ${BLOCK.filter}.`);
    expect(codeOf(fixture(), 'ICD-BLK-999999')).toBe('There is no logic block ICD-BLK-999999.');
  });

  it('has an error that Checks says for every kind of block', () => {
    const p = edited(fixture(), (b) => (b.id === BLOCK.monitor ? { ...b, startStep: 99 } : b));
    expect(codeOf(p, BLOCK.monitor)).toMatch(/^Block exec\/monitor is not generated\. .*99/);
  });

  it('has a fault in its diagram', () => {
    const logic = build({ a: 'boolean' }, { e: [{ kind: 'AND', inputs: 2 }, 'a'] }, { y: ['boolean', 'e'] });
    expect(codeOf(one(logic))).toBe('Block work is not generated. Port 2 of AND "e" has no line.');
  });

  it('has an element whose type cannot be generated', () => {
    const p = fixture();
    const types = p.blockTypes!.map((t) => (t.kind === 'enum' ? { ...t, values: t.values!.map((v) => ({ ...v, name: 'int' })) } : t));
    const mode = p.blockTypes!.find((t) => t.kind === 'enum')!;
    const withConstant = edited({ ...p, blockTypes: types }, (b) => (b.id === BLOCK.monitor ? { ...b, logic: { elements: [...b.logic!.elements, { id: `${BLOCK.monitor}-E100009`, kind: 'constant', type: { base: mode.id } }] } } : b));
    expect(codeOf(withConstant, BLOCK.monitor)).toMatch(/^Block exec\/monitor is not generated\. /);
  });
});
