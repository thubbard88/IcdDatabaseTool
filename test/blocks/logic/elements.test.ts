// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withElements } from '../../../scripts/logicPage';
import { type Definition, type Fed, GROUPS } from '../../../src/core/blocks/logic/definition';
import { definitionOf, ELEMENTS, type ElementOptions } from '../../../src/core/blocks/logic/elements';
import { isInteger } from '../../../src/core/blocks/logic/values';
import { cases, variants } from './cppCases';
import { type AnyDefinition, kindsIn, lacks, wrongIn } from './ofCase';

/** Goes through the one list of elements. It fails when a definition lacks a part, when a case is wrong, and when the page is stale. */

const ROOT = join(import.meta.dirname, '../../..');
const LOGIC = join(ROOT, 'src/core/blocks/logic');
const PAGE = readFileSync(join(ROOT, 'docs/design/software-blocks-logic.md'), 'utf8').replaceAll('\r\n', '\n');
const LIST = ELEMENTS as readonly Definition<ElementOptions>[];
const KINDS: readonly string[] = LIST.map((d) => d.kind);
const ofKind = (kind: string) => definitionOf({ kind })!;

describe.each(LIST.map((d) => [d.kind, d] as const))('%s', (kind, definition) => {
  it('is in a file with its name, and is found by its kind', () => {
    expect(readdirSync(join(LOGIC, 'elements'))).toContain(`${kind.toLowerCase()}.ts`);
    expect(definitionOf({ kind })).toBe(definition);
  });
  it('has all its parts', () => { expect(lacks(definition)).toEqual([]); });
  it('gives what its cases say, at every step', () => { expect(definition.cases.flatMap((c) => wrongIn(definition, c))).toEqual([]); });
  it('each of its cases is compared with the C++', () => {
    const titles = cases().filter((c) => c.kind === kind && c.byHand).map((c) => c.title);
    for (const c of definition.cases) expect(titles.some((t) => t.includes(`"${c.says}"`)), c.says).toBe(true);
  });
});

it('there is one list: no kind twice, and no file that is not in it', () => {
  expect(new Set(KINDS).size).toBe(KINDS.length);
  expect(readdirSync(join(LOGIC, 'elements')).sort()).toEqual([...KINDS.map((k) => `${k.toLowerCase()}.ts`), 'index.ts'].sort());
  // The palette shows the groups one after the other, so the list has each group in one piece.
  expect(LIST.map((d) => d.group).filter((g, i, all) => g !== all[i - 1])).toEqual([...GROUPS]);
});

it('the page has what the definitions say. If not: node scripts/writeLogicPage.mjs', () => {
  expect(PAGE).toBe(withElements(PAGE));
});

describe('no other file names an element or asks for its kind', () => {
  /** The logic of blocks, and what is built from the list later. Each is looked at as soon as it is there. */
  const files = ['src/core/blocks/logic', 'src/core/checks/logic.ts', 'src/core/blocks/generate/logic.ts', 'src/webview/components/logic', 'scripts/logicPage.ts', 'test/blocks/logic/ofCase.ts', 'test/blocks/logic/cppCases.ts', 'test/blocks/logic/logicTrace.ts']
    .filter((f) => existsSync(join(ROOT, f)))
    .flatMap((f) => (/\.ts$/.test(f) ? [f] : readdirSync(join(ROOT, f), { recursive: true, encoding: 'utf8' }).map((x) => `${f}/${x.replaceAll('\\', '/')}`)))
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('src/core/blocks/logic/elements/'));
  it.each(files)('%s', (file) => {
    const code = readFileSync(join(ROOT, file), 'utf8');
    expect(kindsIn(code, KINDS)).toEqual([]);
    expect(code).not.toMatch(/\.kind\s*[!=]==?\s*['"`]|switch\s*\([^)]*\bkind\b/);
  });
  it('a kind is found as a text and as a key, and not in a comment or as another word', () => {
    for (const code of ["if (k === 'latch') return;", 'const T = { latch: 1 };', 'const T = {\n  latch: 1,\n};', 'const T = { a: 1, latch };', 'const T = { "latch": 1 };', 'interface T { readonly latch?: number }', 'T[`latch`]']) expect(kindsIn(code, KINDS), code).toEqual(['latch']);
    expect(kindsIn("const T = { 'on-delay': 1, AND: 2 };", KINDS)).toEqual(['AND', 'on-delay']);
    for (const code of ['// a latch: it holds', '/** { latch: 1 } */', 'const latched = { latches: 1 };', 'Math.min(a, b)', 'set.add(x);']) expect(kindsIn(code, KINDS), code).toEqual([]);
  });
});

describe('what these tests find in a definition', () => {
  const broken = (kind: string, change: object) => lacks({ ...ofKind(kind), ...change } as AnyDefinition);
  it.each([
    ['latch', { help: { text: ' ', limits: 'x' } }, 'a help text'],
    ['latch', { help: { text: 'x' } }, 'a help text about the first step'],
    ['latch', { need: '' }, 'a need name: "software-blocks" or "logic-element-latch"'],
    ['latch', { need: 'logic-element-edge' }, 'a need name: "software-blocks" or "logic-element-latch"'],
    ['latch', { controls: { wins: { label: 'x' } } }, 'a control for the option "start"'],
    ['latch', { portNames: ['set'] }, 'a name for each port, and no more'],
    ['select', { cases: [] }, 'cases with rows'],
    ['edge', { begins: undefined }, 'options to begin with'],
    ['edge', { begins: {} }, 'options to begin with'],
    ['select', { begins: { inputs: 2 } }, 'options to begin with'],
    ['edge', { cases: ofKind('edge').cases.filter((c) => (c.options as { edge: string }).edge !== 'falling') }, 'a case with "falling" for the option "edge"'],
    ['compare', { cases: ofKind('compare').cases.filter((c) => !('tolerance' in c.options)) }, 'a case with the option "tolerance"'],
    ['AND', { cases: ofKind('AND').cases.filter((c) => !c.in[0].includes('[')) }, 'a case with one port and a vector'],
    ['AND', { cpp: { ...ofKind('AND').cpp, loop: undefined } }, 'a loop in C++, as it takes any number of values'],
    ['on-delay', { cases: ofKind('on-delay').cases.map((c) => ({ ...c, dt: undefined })) }, 'the time of a step in each case'],
    ['add', { face: () => '' }, 'a text on the element for the case "Values of float64, also too large ones and a NaN"'],
    ['add', { gives: (fed: readonly Fed[]) => ({ base: fed[0].base }) }, 'a rule against vectors of different lengths'],
    ['add', { gives: (fed: readonly Fed[]) => ({ base: fed[0].base }) }, 'a case for (boolean, int8), or a rule against it'],
    ['select', { cases: ofKind('select').cases.filter((c) => !c.in.includes('Mode')) }, 'a case for (boolean, Mode, Mode), or a rule against it'],
    ['edge', { cpp: ofKind('add').cpp }, 'C++ that remembers, just when the element does'],
  ] as const)('%s %#', (kind, change, what) => { expect(broken(kind, change)).toContain(what); });
  it('a wrong result, and a wrong type', () => {
    const d = ofKind('XOR'), evaluate = vi.spyOn(d, 'evaluate').mockImplementation(ofKind('OR').evaluate);
    expect(d.cases.flatMap((c) => wrongIn(d, c))[0]).toBe('XOR, "Two ports" {"inputs":2}: row 4, "1 1 | 0", gives true.');
    evaluate.mockRestore();
    expect(wrongIn(d, { ...d.cases[0], out: 'boolean[2]' })).toEqual(['XOR, "Two ports" {"inputs":2}: it gives boolean, and not boolean[2].']);
    expect(wrongIn(d, { ...d.cases[0], in: ['boolean', 'int8'] })[0]).toContain('It has to be boolean.');
  });
});

describe('the cases for the comparison with the C++', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const of = (kind: string) => cases().filter((c) => c.kind === kind);

  // Two cases whose C++ is the same by mistake, for example when it forgets an option, must both be tried. Only one of them is wrong.
  it.each(LIST.filter((d) => Object.keys(d.options).length || d.time).map((d) => d.kind))('%s: a case stays when its C++ is the same as that of another', (kind) => {
    const { cpp } = ofKind(kind), before = of(kind).length;
    if ('expression' in cpp) vi.spyOn(cpp, 'expression').mockReturnValue('false');
    else { vi.spyOn(cpp, 'fields').mockReturnValue([]); vi.spyOn(cpp, 'lines').mockReturnValue([]); if (cpp.after) vi.spyOn(cpp, 'after').mockReturnValue([]); }
    expect(of(kind).length).toBe(before);
  });
  it.each(LIST.filter((d) => d.ports === 'inputs').map((d) => d.kind))('%s is tried with 1, 2, 3 and 8 ports', (kind) => {
    expect([...new Set(of(kind).map((c) => c.types.length))]).toEqual(expect.arrayContaining([1, 2, 3, 8]));
  });
  it('one integer that goes to both ports is tried too, with a name for each port', () => {
    const both = of('compare').filter((c) => isInteger(c.types[0]) && c.title.includes('all ports the same'));
    expect(new Set(both.map((c) => c.types[0])).size).toBe(8);
    for (const c of both) expect(c.code('x')).toMatch(/v2 = v1;[^]*v1 \S+ v2/);
  });
  it('a written number is found by its option, also one that no element has yet', () => {
    const d = ofKind('add'), tried = (options: object) => new Set([...variants(d, { kind: 'add', ...options } as ElementOptions, [{ base: 'int8' }, { base: 'int8' }])].map(([o]) => JSON.stringify(o)));
    expect(tried({ high: '5' })).toContain('{"kind":"add","high":"-128"}');
    expect(tried({ high: '5' })).toContain('{"kind":"add","high":"127"}');
    // A choice from a closed list is no number.
    expect(variants(ofKind('latch'), { kind: 'latch', wins: 'set' }, [{ base: 'boolean' }, { base: 'boolean' }]).next().value).toBeDefined();
    expect([...variants(ofKind('latch'), { kind: 'latch', wins: 'set' }, [{ base: 'boolean' }, { base: 'boolean' }])]).toHaveLength(1);
  });
  it('each written number is tried at the limits of every type', () => {
    const written = (kind: string, option: string) => new Set(of(kind).filter((c) => !c.byHand && c.title.includes(`"${option}":`)).map((c) => String(c.types[0] ?? c.gives)));
    for (const [kind, option, types] of [['compare', 'value', 10], ['compare', 'tolerance', 2], ['multiply', 'value', 10], ['unit-delay', 'start', 11], ['constant', 'value', 11]] as const) expect([...written(kind, option)].filter((t) => t !== '[object Object]').length, `${kind} ${option}`).toBe(types);
  });
});
