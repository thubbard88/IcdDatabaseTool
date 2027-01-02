// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Definition, GROUPS } from '../../../src/core/blocks/logic/definition';
import { definitionOf, ELEMENTS, type ElementOptions } from '../../../src/core/blocks/logic/elements';
import { isInteger } from '../../../src/core/blocks/logic/values';
import { cases } from './cppCases';
import { DIAGRAMS } from './diagrams';

/** Goes through the one list of elements. It fails when a new element lacks a part, a trace or its entry in the page. */

const LOGIC = join(import.meta.dirname, '../../../src/core/blocks/logic');
const PAGE = readFileSync(join(import.meta.dirname, '../../../docs/design/software-blocks-logic.md'), 'utf8');
/** The rows of the table "The list": kind, name, group and the numbers of its rules. */
const ROWS = [...PAGE.matchAll(/^\| `([^`]+)` \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([\d, ]+) \|$/gm)].map(([, kind, name, group, , rules]) => ({ kind, name, group, rules: rules.split(',').map((r) => r.trim()) }));
const LIST = ELEMENTS as readonly Definition<ElementOptions>[];

describe.each(LIST.map((d) => [d.kind, d] as const))('%s', (kind, definition) => {
  const drawn = Object.values(DIAGRAMS).flatMap(({ logic }) => logic.elements).filter((e) => e.kind === kind);

  it('is in a file with its name, and is found by its kind', () => {
    expect(readdirSync(join(LOGIC, 'elements'))).toContain(`${kind.toLowerCase()}.ts`);
    expect(definitionOf({ kind })).toBe(definition);
  });
  it('has its entry in the page, with the same name and group, and rules that are there', () => {
    const row = ROWS.find((r) => r.kind === kind);
    expect(row, `docs/design/software-blocks-logic.md has no row for ${kind} in "The list"`).toMatchObject({ name: definition.name, group: definition.group });
    for (const rule of row!.rules) expect(PAGE, `rule ${rule}`).toMatch(new RegExp(`^${rule}\\. `, 'm'));
  });
  it('is in a diagram with a trace, and the diagrams use each of its options', () => {
    expect(drawn.length).toBeGreaterThan(0);
    // The number of ports of NOT is always 1, and no diagram has to say so.
    const used = new Set(drawn.flatMap((e) => Object.keys(e)));
    for (const option of Object.keys(definition.options)) if (definition.ports === 'inputs' || option !== 'inputs') expect(used, option).toContain(option);
  });
  it('has all its parts', () => {
    expect(GROUPS).toContain(definition.group);
    for (const e of drawn) expect(definition.face(e).trim()).not.toBe('');
    if (definition.ports === 'inputs') expect(definition.options).toHaveProperty('inputs');
    // With memory it has fields in C++, without it an expression. A delayed one reads its ports at the end.
    expect('fields' in definition.cpp).toBe(definition.memory !== undefined);
    expect('after' in definition.cpp).toBe(definition.memory?.delayed !== undefined);
  });
  it('is compared with its C++ by scripts/logicCpp.mjs', () => {
    expect(cases().filter((c) => c.kind === kind).length).toBeGreaterThan(0);
  });
});

it('there is one list: no kind twice, no file that is not in it, no row in the page too many', () => {
  const kinds = LIST.map((d) => d.kind as string);
  expect(new Set(kinds).size).toBe(kinds.length);
  expect(readdirSync(join(LOGIC, 'elements')).sort()).toEqual([...kinds.map((k) => `${k.toLowerCase()}.ts`), 'index.ts'].sort());
  expect(ROWS.map((r) => r.kind)).toEqual(kinds);
  // The palette shows the groups one after the other, so the list has each group in one piece.
  expect(LIST.map((d) => d.group).filter((g, i, all) => g !== all[i - 1])).toEqual([...GROUPS]);
});

it('no other file names an element or asks for its kind', () => {
  const quoted = new RegExp(`(['"\`])(${LIST.map((d) => d.kind).join('|')})\\1`);
  for (const file of readdirSync(LOGIC).filter((f) => f.endsWith('.ts'))) {
    const code = readFileSync(join(LOGIC, file), 'utf8');
    expect(code, file).not.toMatch(quoted);
    expect(code, file).not.toMatch(/\.kind\s*[!=]==|switch\s*\(/);
  }
});

describe('the cases for the comparison with the C++', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const of = (kind: string) => cases().filter((c) => c.kind === kind);

  // Two cases whose C++ is the same by mistake, for example when it forgets an option, must both be tried. Only one of them is wrong.
  it.each(LIST.filter((d) => Object.keys(d.options).length || d.time).map((d) => d.kind))('%s: a case stays when its C++ is the same as that of another', (kind) => {
    const { cpp } = definitionOf({ kind })!, before = of(kind).length;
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
});
