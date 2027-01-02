// @vitest-environment node
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { oldFiles } from '../../../scripts/blockCpp.mjs';
import { headerContext, headerOf, portTag, portText, providerOf } from '../../../src/core/blocks/generate/header';
import { HEADER_TEMPLATE } from '../../../src/core/blocks/generate/templates/header';
import { cppNameRefusal, typesHeader } from '../../../src/core/blocks/generate/types';
import { tryRender } from '../../../src/core/jinja';
import type { BlockPort, BlockType, Project, SoftwareBlock } from '../../../src/core/model/types';
import { BLOCK, withBlocks } from '../fixture';
import { classProgram, filesFor, filesOf, functionProgram } from './cppModels';
import { block, blockId, enumeration, in_, of, opaque, out, portId, program, signature, struct, typeId, valueId } from './programs';

const CASES = resolve('test/cpp/cases');

describe('the block headers that are checked in for Bazel', () => {
  it.each(['block-function', 'block-class', 'block-forms'])('are what is made now: %s', (name) => {
    const dir = join(CASES, name);
    const files = filesOf(`cases/${name}`)!;
    if (process.env.RECORD) {
      rmSync(join(dir, 'icd_blocks'), { recursive: true, force: true });
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), text);
      }
    }
    expect(oldFiles(dir, files)).toEqual([]);
    expect(readFileSync(join(dir, 'icd_blocks/types.hpp'), 'utf8')).toBe(files['icd_blocks/types.hpp']);
  });
});

const SOURCE = 'baseline B1, revision r1, checksum abc';

/** A root with one function block `work` that has these ports, and these types. */
const one = (ports: Parameters<typeof block>[3], types: BlockType[] = [], more: Partial<SoftwareBlock> = {}): Project =>
  program([block(1, 'exec', 'parent', []), block(2, 'work', 'code', ports, { parent: blockId(1), ...more })], types);

/** The header of block 2, or why there is none. */
const made = (p: Project, n = 2): string => {
  const h = headerOf(p, blockId(n), SOURCE);
  return 'text' in h ? h.text : h.leftOut;
};

const edited = (p: Project, n: number, change: (b: SoftwareBlock) => SoftwareBlock): Project => ({ ...p, blocks: p.blocks!.map((b) => (b.id === blockId(n) ? change(b) : b)) });
const port = (p: Project, n: number, at: number, change: Partial<BlockPort>): Project => edited(p, n, (b) => ({ ...b, ports: b.ports.map((x, i) => (i === at ? { ...x, ...change } : x)) }));

describe('the recorded headers of the program of the fixture', () => {
  const EXPECTED = resolve('test/expected/blocks');
  const files = () => filesFor(withBlocks(), [BLOCK.exec], Object.values(BLOCK));

  it('are the same to the byte', () => {
    for (const [file, text] of Object.entries(files())) {
      const at = join(EXPECTED, file);
      if (process.env.RECORD) {
        mkdirSync(dirname(at), { recursive: true });
        writeFileSync(at, text);
      }
      expect(text, file).toBe(readFileSync(at, 'utf8').replaceAll('\r\n', '\n'));
    }
  });

  it('do not depend on the order of any list', () => {
    const turned = <T,>(list: T[] | undefined) => [...(list ?? [])].reverse();
    const p = withBlocks();
    const shuffled: Project = {
      ...p,
      blocks: turned(p.blocks).map((b) => ({ ...b, ports: turned(b.ports), ...(b.lowLevel && { lowLevel: turned(b.lowLevel) }) })),
      blockTypes: turned(p.blockTypes).map((t) => ({ ...t, ...(t.members && { members: turned(t.members) }), ...(t.values && { values: turned(t.values) }) })),
    };
    expect(filesFor(shuffled, [BLOCK.exec], Object.values(BLOCK))).toEqual(files());
    const [a, b] = [functionProgram(), functionProgram()];
    expect(typesHeader({ ...b, blockTypes: turned(b.blockTypes) }, [blockId(1)], SOURCE)).toEqual(typesHeader(a, [blockId(1)], SOURCE));
  });

  it('have no person, path or time in what the template is given', () => {
    const p = { ...withBlocks(), lastChanged: { 'blocks/x': { by: 'A Person', at: '2030-01-01T00:00:00Z' } } } as unknown as Project;
    const text = JSON.stringify(Object.values(BLOCK).map((id) => headerContext(p, id, SOURCE)));
    expect(text).not.toMatch(/A Person|2030|\/Users|\/home/);
    expect(text).toContain(SOURCE);
  });
});

describe('the port tag', () => {
  const FILE = resolve('test/expected/blocks/port-tags.txt');
  const p = functionProgram();
  const calls = classProgram();

  it('is made of a text that never changes', () => {
    const said = [[p, 2], [p, 3], [calls, 2], [calls, 3]].map(([of_, n]) => {
      const project = of_ as Project;
      const b = project.blocks!.find((x) => x.id === blockId(n as number))!;
      return `${b.name} ${portTag(project, b)}\n${portText(project, b)}\n`;
    }).join('\n');
    if (process.env.RECORD_PORT_TAGS) writeFileSync(FILE, said);
    // A failure here breaks the hand code of every block of every user. Do not record it again once a version with blocks is out.
    expect(said).toBe(readFileSync(FILE, 'utf8').replaceAll('\r\n', '\n'));
  });

  const base = one([in_('a', of('double', { unit: 'm' })), out('state', of(typeId(1)))], [
    struct(1, 'State', [['mode', of(typeId(2))], ['ref', of(typeId(3))]]),
    enumeration(2, 'Mode', 'uint8', [['Off', '0'], ['On', '1']]),
    opaque(3, 'Ref', 'void*'),
  ]);
  const tag = (project: Project) => /struct (Ports_[0-9a-f]{8})/.exec(made(project))![1];
  const type = (n: number, change: (t: BlockType) => BlockType): Project => ({ ...base, blockTypes: base.blockTypes!.map((t) => (t.id === typeId(n) ? change(t) : t)) });

  it.each<[string, Project]>([
    ['a port is added', edited(base, 2, (b) => ({ ...b, ports: [...b.ports, { id: portId(2, 3), name: 'c', place: 3, direction: 'in', type: of('bool') }] }))],
    ['a port is removed', edited(base, 2, (b) => ({ ...b, ports: b.ports.slice(1) }))],
    ['a port is renamed', port(base, 2, 0, { name: 'b' })],
    ['a port has another type', port(base, 2, 0, { type: of('float', { unit: 'm' }) })],
    ['a port has another unit', port(base, 2, 0, { type: of('double', { unit: 'ft' }) })],
    ['a port is an array', port(base, 2, 0, { type: of('double', { unit: 'm', length: 2 }) })],
    ['a port can be without a line', port(base, 2, 0, { optional: true })],
    ['the ports change places', port(port(base, 2, 0, { place: 2 }), 2, 1, { place: 1 })],
    ['a member is renamed', type(1, (t) => ({ ...t, members: t.members!.map((m, i) => (i ? m : { ...m, name: 'how' })) }))],
    ['a value has another number', type(2, (t) => ({ ...t, values: t.values!.map((v, i) => (i ? { ...v, number: '5' } : v)) }))],
    ['a value is renamed', type(2, (t) => ({ ...t, values: t.values!.map((v, i) => (i ? { ...v, name: 'Up' } : v)) }))],
    ['the number type of an enumeration changes', type(2, (t) => ({ ...t, base: 'uint16' }))],
    ['the C++ name of a type changes', type(3, (t) => ({ ...t, cppName: 'int*' }))],
  ])('changes when %s', (_, changed) => {
    expect(tag(changed)).not.toBe(tag(base));
  });

  it('changes when the signature of a call changes', () => {
    const b = (project: Project) => portTag(project, project.blocks!.find((x) => x.id === blockId(2))!);
    const other = port(calls, 2, 2, { call: signature([['scale', of('uint32'), 'in'], ['ticks', of('uint64'), 'out']]) });
    expect(b(other)).not.toBe(b(calls));
  });

  it('stays when only what the hand code does not see changes', () => {
    const same = port(edited(base, 2, (b) => ({ ...b, description: 'New words', rateHz: 5, name: 'other', ports: b.ports.map((x) => ({ ...x, id: x.id.replace('-P1', '-P9') })) })), 2, 0, { delayed: true, initial: '1' });
    const b = (project: Project) => portTag(project, project.blocks!.find((x) => x.id === blockId(2))!);
    expect(b(same)).toBe(b(base));
  });
});

describe('a block that C++ cannot take', () => {
  it.each([
    ['class', 'reserved word'], ['std', 'uses it'], ['Block', 'uses it'], ['Types', 'uses it'], ['a b', 'letters'], ['x__y', 'compiler'], ['NULL', 'macro'],
  ])('is named in the reason: %s', (name, words) => {
    const p = edited(one([]), 2, (b) => ({ ...b, name }));
    expect(made(p)).toMatch(new RegExp(`^Block exec/${name} is not generated\\. Its name cannot be used in C\\+\\+: .*${words}`));
  });

  it.each([
    ['new', 'reserved word'], ['INT8_MAX', 'macro'], ['_A', 'compiler'], ['In', 'cannot have the name In here'],
  ])('is not generated with an in port %s', (name, words) => {
    expect(made(one([in_(name, of('bool'))]))).toMatch(new RegExp(`^Block exec/work is not generated\\. .*${words}`));
  });

  it('takes no two blocks beside each other with one name, also by case', () => {
    const p = program([block(1, 'exec', 'parent', []), block(2, 'work', 'code', [], { parent: blockId(1) }), block(3, 'Work', 'code', [], { parent: blockId(1) })]);
    for (const n of [2, 3]) expect(made(p, n)).toContain('without regard to case');
    expect(made(p, 1)).toContain('It holds');
  });

  it('takes no two ports with one name', () => {
    expect(made(one([in_('a', of('bool')), out('a', of('bool'))]))).toContain('two ports with the name a');
  });

  it.each([
    ['no type', [in_('a')], 'Port a has no type yet.'],
    ['a type that is gone', [in_('a', of(typeId(9)))], 'Port a has a type that is gone.'],
    ['a length of 0', [in_('a', of('bool', { length: 0 }))], 'array length'],
  ])('is not generated with a port with %s', (_, ports, words) => {
    expect(made(one(ports))).toContain(words);
  });

  it('is left alone by a name that the header uses itself in front of "::"', () => {
    expect(made(one([in_('std', of('int8')), in_('types', of('bool'))]))).toContain('const std::int8_t& std;');
    expect(cppNameRefusal('types')).toBeUndefined();
  });
});

describe('a type that cannot be generated', () => {
  const types = [
    struct(1, 'Loop', [['again', of(typeId(2))]]), struct(2, 'Back', [['again', of(typeId(1))]]),
    struct(3, 'Holder', [['held', of(typeId(1))]]), struct(4, 'Lost', [['gone', of(typeId(9))]]), struct(5, 'Fine', [['a', of('bool')]]),
  ];
  const p = program([
    block(1, 'exec', 'parent', []),
    block(2, 'looped', 'code', [in_('a', of(typeId(3)))], { parent: blockId(1) }),
    block(3, 'lost', 'code', [in_('a', of(typeId(4)))], { parent: blockId(1) }),
    block(4, 'fine', 'code', [in_('a', of(typeId(5)))], { parent: blockId(1) }),
  ], types);

  it('gives no header to a block that uses it, and a sentence, and the other files are made', () => {
    expect(made(p, 2)).toBe('Block exec/looped is not generated. Port a uses type Holder, which cannot be generated.');
    expect(made(p, 3)).toBe('Block exec/lost is not generated. Port a uses type Lost, which cannot be generated.');
    expect(made(p, 4)).toContain('const types::Fine& a;');
    expect(made(p, 1)).toContain('Block exec is not generated. It holds');
    const all = typesHeader(p, [blockId(1)], SOURCE);
    expect(all.text).toContain('struct Fine {');
    expect(all.text).not.toMatch(/Loop|Back|Holder|Lost/);
    expect(all.leftOut.map((x) => x.reason)).toEqual([
      'Type Back is not generated. It holds itself.', 'Type Holder is not generated. It uses a type that holds itself.',
      'Type Loop is not generated. It holds itself.', 'Type Lost is not generated. Member gone has a type that is gone.',
    ]);
  });

  it.each<[string, BlockType, string]>([
    ['an enumeration without the number 0 and no first value', enumeration(2, 'Kind', 'uint8', [['A', '1']]), 'no value with the number 0'],
    ['a number that does not fit', enumeration(2, 'Kind', 'uint8', [['A', '256']]), 'does not fit in uint8'],
    ['two values with one number', enumeration(2, 'Kind', 'uint8', [['A', '0'], ['B', '0']]), 'one number'],
    ['a header outside the project', opaque(2, 'Kind', 'a::B', { header: '../b.hpp' }), 'A header is a file to include'],
    ['a first value that is more than an expression', opaque(2, 'Kind', 'a::B', { initial: '0; abort()' }), 'one C++ expression'],
    ['a C++ name with &', opaque(2, 'Kind', 'a::B&'), 'Its C++ name cannot be used'],
    ['a name that another type has', enumeration(2, 'Held', 'uint8', [['A', '0']]), 'Two types have the name Held'],
  ])('is %s', (_, bad, words) => {
    const project = one([in_('a', of(typeId(1)))], [struct(1, 'Held', [['kind', of(typeId(2))]]), bad]);
    expect(typesHeader(project, [blockId(1)], SOURCE).leftOut.map((x) => x.reason).join(' ')).toContain(words);
    expect(made(project)).toContain('Block exec/work is not generated.');
  });

  it('is defined once when ten blocks use it', () => {
    const ten = program([block(1, 'exec', 'parent', []), ...Array.from({ length: 10 }, (_, i) => block(i + 2, `b${i}`, 'code', [in_('a', of(typeId(1)))], { parent: blockId(1) }))], [struct(1, 'Once', [['a', of('bool')]])]);
    expect(typesHeader(ten, [blockId(1)], SOURCE).text.match(/struct Once/g)).toHaveLength(1);
  });

  it('holds no type that no block of the program uses', () => {
    expect(typesHeader(one([], [struct(1, 'Idle', [])]), [blockId(1)], SOURCE).text).not.toContain('Idle');
  });

  it('comes after the types that it uses, and then by name', () => {
    const project = one([in_('a', of(typeId(1))), in_('b', of(typeId(3)))], [struct(1, 'A', [['z', of(typeId(2))]]), struct(2, 'Z', [['a', of('bool')]]), struct(3, 'M', [])]);
    expect([...typesHeader(project, [blockId(1)], SOURCE).text.matchAll(/^struct (\w+)/gm)].map((m) => m[1])).toEqual(['M', 'Z', 'A']);
  });
});

describe('a call port', () => {
  const p = classProgram();

  it.each<[string, Project, string]>([
    ['has no line', port(p, 3, 0, { calls: undefined }), 'has no line'],
    ['ends at a port that is gone', port(p, 3, 0, { calls: portId(9, 1) }), 'ends at no call port'],
    ['goes round in a circle', port(p, 3, 0, { calls: portId(3, 1) }), 'circle'],
    ['differs from its provider', port(p, 3, 0, { call: signature([['scale', of('uint8'), 'in']]) }), 'has ends that differ'],
    ['is provided by a function block', edited(p, 2, (b) => ({ ...b, source: { form: 'function' } })), 'which is not generated'],
  ])('leaves out the block whose call %s', (_, changed, words) => {
    expect(made(changed, 3)).toContain(words);
  });

  it('leaves out who calls a block that is left out, and its parent', () => {
    const changed = edited(p, 2, (b) => ({ ...b, source: { form: 'function' } }));
    expect(made(changed, 2)).toContain('Only a class block can provide a call');
    expect(made(changed, 4)).toContain('It calls filter, which is not generated.');
    expect(made(changed, 1)).toContain('It holds');
  });

  it('is followed through a parent to its provider', () => {
    const inner = block(5, 'inner', 'parent', [out('read_clock', undefined, { call: signature([['scale', of('uint32'), 'in'], ['ticks', of('uint64'), 'out']], of('bool')), calls: portId(2, 3) })], { parent: blockId(1) });
    const through = port({ ...p, blocks: [...p.blocks!, inner] }, 3, 0, { calls: portId(5, 1) });
    expect(providerOf(through, portId(3, 1))).toMatchObject({ port: { id: portId(2, 3) } });
    expect(made(through, 3)).toContain('::icd_blocks::exec::filter::calls::Call_read_clock& read_clock;');
    // The parent gets the same reference, to hand it on.
    expect(made(through, 5)).toContain('::icd_blocks::exec::filter::calls::Call_read_clock& read_clock;');
  });

  it.each(['init', 'step'])('cannot be named %s', (name) => {
    expect(made(port(p, 2, 2, { name }), 2)).toContain(`cannot have the name ${name}`);
  });
});

describe('damaged data', () => {
  it('neither hangs nor throws', () => {
    const p = program([block(1, 'a', 'parent', [], { parent: blockId(2) }), block(2, 'b', 'parent', [], { parent: blockId(1) })]);
    expect(made(p, 1)).toContain('inside itself');
    expect(made(p, 9)).toBe(`There is no block ${blockId(9)}.`);
    expect(() => typesHeader(p, [blockId(1)], SOURCE)).not.toThrow();
  });

  it('writes no comment that ends early or turns the text around', () => {
    const p = one([in_('a', of('bool', { unit: 'x\\' }))], [], { description: 'one\\\ntwo */ \u202e' });
    const text = made(p);
    expect(text).not.toMatch(/\\|\*\/ \S|\u202e/);
  });
});

describe('a template of a user', () => {
  it('gives a message that says what to mend', () => {
    const made_ = headerContext(withBlocks(), BLOCK.monitor, SOURCE);
    if ('leftOut' in made_) throw new Error(made_.leftOut);
    expect(tryRender('{{ namespac }}', made_.context).error).toBe('"namespac" is not defined');
    expect(tryRender(HEADER_TEMPLATE, made_.context).error).toBe('');
  });
});

describe('what others build on', () => {
  it('can be given the lines of memory and parts', () => {
    const h = headerOf(withBlocks(), BLOCK.monitor, SOURCE, { includes: ['<cstddef>', '"x.hpp"'], privateLines: ['  int held_ = 0;'], publicLines: ['  Block();'] });
    if (!('text' in h)) throw new Error(h.leftOut);
    expect(h.text).toMatch(/#include <cstddef>\n#include "icd_blocks\/types\.hpp"\n#include "x\.hpp"/);
    expect(h.text).toContain(' public:\n  Block();\n  void init();');
    expect(h.text).toContain(' private:\n  int held_ = 0;\n};');
  });

  it('writes the first value of an enumeration by its ID', () => {
    const p = program([block(1, 'exec', 'parent', [out('mode', of(typeId(1)), { initial: valueId(1, 2) })])], [enumeration(1, 'Mode', 'uint8', [['Off', '0'], ['On', '1']])]);
    expect(made(p, 1)).toContain('types::Mode mode = types::Mode::On;');
    expect(made(port(p, 1, 0, { initial: 'x' }), 1)).toContain('has a first value that Mode does not have');
  });
});
