// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { addBlock, addBlockType, addPort, renameBlock } from '../../../src/core/blocks/edit';
import { headerOf } from '../../../src/core/blocks/generate/header';
import { typeReport } from '../../../src/core/blocks/generate/types';
import { blockNameFault, cppNameRefusal, parameterNameFault, typeNameFault } from '../../../src/core/blocks/generatedNames';
import type { Project } from '../../../src/core/model/types';
import { runChecks } from '../../../src/core/checks';
import { asOneText, macrosHere, refusedPrograms, version } from './compiled';
import { filesFor } from './cppModels';
import { block, blockId, drawn, enumeration, in_, of, out, portId, program, signature, struct, typeId } from './programs';

/**
 * The names of blocks, types, members, values and parameters. One list says which cannot be (generatedNames.ts). The generator,
 * the edits and Checks ask it, and here it is held against the compiler. The names of ports are in portNames.test.ts.
 */

const call = signature([['zz_parameter', of(typeId(1)), 'in']], of(typeId(2)));

/** A program with one of each thing that has a name. The names are found nowhere else. */
function everyName(): Project {
  const exec = { parent: blockId(1) };
    return program([
    block(1, 'exec', 'parent', [in_('ask', undefined, { call, calls: portId(3, 1) })], { rateHz: 100 }),
    block(2, 'zz_function', 'code', [out('made', of(typeId(1))), out('ask', undefined, { call, calls: portId(3, 1) })], { ...exec, source: { form: 'function' } }),
    block(3, 'zz_class', 'code', [in_('ask', undefined, { call }), in_('made', of(typeId(1)), { from: portId(2, 1), delayed: true })], { ...exec, source: { form: 'class' } }),
    block(4, 'zz_parent', 'parent', [], exec),
    block(5, 'inside', 'code', [], { parent: blockId(4), source: { form: 'class' } }),
    drawn(block(6, 'zz_chart', 'chart', [out('mode', of(typeId(2)))], { ...exec, rateHz: 50 })),
  ], [struct(1, 'zz_struct', [['zz_member', of('int32'), '3'], ['mode', of(typeId(2))]]), enumeration(2, 'zz_enum', 'uint8', [['zz_value', '0'], ['Other', '1']])]);
}
const p = everyName();
const text = `${asOneText(filesFor(p, [blockId(1)], p.blocks!.map((b) => b.id), true))}
inline bool used(const icd_blocks::types::zz_struct& s) { return s.zz_member == 3 && s.mode == icd_blocks::types::zz_enum::zz_value; }
`;

const RULES = { zz_function: blockNameFault, zz_class: blockNameFault, zz_parent: blockNameFault, zz_chart: blockNameFault, zz_struct: typeNameFault, zz_enum: typeNameFault, zz_member: cppNameRefusal, zz_value: cppNameRefusal, zz_parameter: (name: string) => parameterNameFault(p.blocks![0], { direction: 'in', call }, name) };
const PLACES = Object.keys(RULES) as (keyof typeof RULES)[];
/** Words of <windows.h>, macros with parameters, names like a macro, and names that the generated code has: they compile. */
const FREE = ['min', 'max', 'small', 'near', 'far', 'interface', 'assert', 'offsetof', 'INT8_C', 'major', 'htonl', 'ERROR', 'SIGNAL', 'EMPTY', '_x', 'in', 'out', 'init', 'step', 'made', 'signals_', 'kStepSeconds', 'int8_t', 'array'];

describe.skipIf(version === undefined)('the names that the compiler refuses', () => {
  const plain = macrosHere().filter((n) => !n.includes('__') && !/^_[A-Z]/.test(n));

  it('hold every macro of the included headers that breaks a name', { timeout: 300_000 }, async () => {
    expect(plain).toContain('INT8_MAX');
    const found = await refusedPrograms(plain.map((name) => `struct S { int ${name}; };`));
    expect(found.size).toBeGreaterThan(50);
    expect(plain.filter((name, i) => found.has(i) && !cppNameRefusal(name))).toEqual([]);
  });

  it('are refused at each place, and the others are not', { timeout: 300_000 }, async () => {
    const all = (names: string[]) => PLACES.flatMap((place) => names.map((name) => ({ place, name })));
    const taken = all(['NULL', 'INT8_MAX', 'SIZE_MAX', 'UINT_LEAST16_MAX', 'new', 'double']);
    taken.push({ place: 'zz_parameter', name: 'parts_' });
    const free = all(FREE);
    for (const { place, name } of [...taken, ...free]) expect([place, name, RULES[place](name) !== undefined]).toEqual([place, name, !FREE.includes(name)]);
    const found = await refusedPrograms([...taken, ...free].map(({ place, name }) => text.replaceAll(place, name)));
    expect([...found].sort((a, b) => a - b)).toEqual(taken.map((_, i) => i));
  });
});

describe('a name that cannot be in generated code', () => {
  // A macro of this computer or of another one, and what C++ keeps for the compiler.
  const WRONG = ['NULL', 'OVERFLOW', 'PATH_MAX', 'UINT_FAST16_WIDTH', 'environ', 'MAC_OS_VERSION_99_1', 'a__b', '_Abc', '__x'];
  const named = (place: string, name: string): Project => JSON.parse(JSON.stringify(p).replaceAll(`"${place}"`, `"${name}"`)) as Project;
  /** A parameter is part of each port with the call. */
  const portsWithCall = [['Error', true], ['Error', true], ['Error', true]];
  const own = (q: Project) => runChecks(q).findings.filter((f) => f.rule === 'block-name' || f.rule === 'block-type');

  it('is one finding, and not generated', () => {
    expect(own(p)).toEqual([]);
    for (const place of PLACES) for (const name of [...WRONG, ...(RULES[place] === blockNameFault ? ['Types', 'Signals'] : RULES[place] === typeNameFault ? ['types', 'icd_detail'] : [])]) {
      const q = named(place, name);
      expect([place, name, own(q).map((f) => [f.level, f.text.includes(name)])]).toEqual([place, name, place === 'zz_parameter' ? portsWithCall : [['Error', true]]]);
      expect(headerOf(q, blockId(1), 'a test')).toHaveProperty('leftOut');
      if (RULES[place] === typeNameFault) expect(typeReport(q).bad.size).toBeGreaterThan(0);
    }
  });

  it('is parts_ for a parameter of a call from outside, and of no other', () => {
    expect(own(named('zz_parameter', 'parts_')).map((f) => f.item)).toEqual(['exec.ask']);
    const add = (n: number) => addPort(p, blockId(n), { name: 'more', direction: 'in', call: signature([['parts_', of('bool'), 'in']]) });
    expect(add(1)).toEqual({ refused: expect.stringContaining('parts_') });
    expect(add(3)).toHaveProperty('project');
  });

  it('is refused by the edits', () => {
    for (const name of WRONG) {
      const no = { refused: expect.stringContaining(name) };
      expect(addBlock(p, { name, kind: 'code', parent: blockId(1) })).toEqual(no);
      expect(renameBlock(p, blockId(2), name)).toEqual(no);
      expect(addBlockType(p, { name, kind: 'struct', members: [] })).toEqual(no);
      expect(addBlockType(p, { name: 'Fine', kind: 'struct', members: [{ name, place: 1, type: of('bool') }] })).toEqual(no);
      expect(addBlockType(p, { name: 'Fine', kind: 'enum', base: 'uint8', values: [{ name, place: 1, number: '0' }] })).toEqual(no);
      expect(addPort(p, blockId(2), { name: 'fine', direction: 'out', call: signature([[name, of('bool'), 'in']]) })).toEqual(no);
    }
  });

  it('is not one of <windows.h>, which no generated file includes', () => {
    for (const place of PLACES) for (const name of ['min', 'max', 'small', 'near', 'far', 'interface']) expect([place, name, own(named(place, name))]).toEqual([place, name, []]);
  });
});
