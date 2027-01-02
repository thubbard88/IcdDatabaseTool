// @vitest-environment node
/** Ways in which a requirement, a parent or a level could be lost or wrong without a word (#444). */
import { describe, expect, it } from 'vitest';
import { readRequirements, type Rules } from '../src/core/requirementsList/list';

const RULES: Rules = { level: { by: 'id', high: ['HL-'], low: ['LL-'] }, retired: ['Deleted'] };
const of = (file: string, text: string, rules: Rules = RULES) => readRequirements([{ file, text }], rules);
const ids = (r: ReturnType<typeof of>) => r.requirements.map((x) => x.id);
const lines = (r: ReturnType<typeof of>) => r.problems.map((x) => x.line);

describe('StrictDoc', () => {
  it('reports a field that it does not read, once for each name', () => {
    // A wrong letter in STATUS would keep a retired requirement in the list.
    const r = of('a.sdoc', '[REQUIREMENT]\nUID: A\nSTATSU: Deleted\nSTATEMENT: x\n\n[REQUIREMENT]\nUID: B\nSTATSU: Deleted\n');
    expect(ids(r)).toEqual(['A', 'B']);
    expect(r.problems).toMatchObject([{ line: 3, text: expect.stringContaining('"STATSU"') }]);
  });

  it('reports RELATIONS with a text behind it', () => {
    expect(lines(of('a.sdoc', '[REQUIREMENT]\nUID: A\nRELATIONS: >>>\n- TYPE: Parent\n  VALUE: HL-1\n<<<\n'))).toEqual([3]);
  });

  it('reports a parent that stands in a relation to a file, as when its TYPE line is missing', () => {
    const r = of('a.sdoc', '[REQUIREMENT]\nUID: A\nRELATIONS:\n- TYPE: File\n  PATH: a.c\n  VALUE: HL-2\n- TYPE: Parent\n  VALUE: HL-1\n  ROLE: Refines\n');
    expect(r.requirements[0].parents).toEqual(['HL-1']);
    expect(lines(r)).toEqual([6]);
  });

  it('reports every requirement that is inside a text, not only the first', () => {
    const r = of('a.sdoc', '[REQUIREMENT]\nUID: A\nSTATEMENT: >>>\ntext\n\n[REQUIREMENT]\nUID: B\n\n[REQUIREMENT]\nUID: C\n<<<\n');
    expect(ids(r)).toEqual(['A']);
    expect(lines(r)).toEqual([6, 9]);
  });

  it('reports a damaged requirement line right after the head of the document', () => {
    for (const line of [' [REQUIREMENT]', 'REQUIREMENT]']) {
      expect(lines(of('a.sdoc', `[DOCUMENT]\nTITLE: x\n${line}\nUID: A\n`))).toEqual([3]);
    }
  });

  it('gives no parent of one requirement to another when a header is missing', () => {
    const r = of('a.sdoc', '[REQUIREMENT]\nUID: A\nRELATIONS:\n- TYPE: Parent\n  VALUE: HL-1\nUID: B\nRELATIONS:\n- TYPE: Parent\n  VALUE: HL-2\n');
    expect(r.requirements).toMatchObject([{ id: 'A', parents: ['HL-1'] }]);
    expect(r.problems).toMatchObject([{ line: 6, text: expect.stringContaining('B') }]);
  });
});

describe('CSV', () => {
  it('reports a row with fewer cells, such as a title with a line break without quotation marks', () => {
    const r = of('a.csv', 'ID,title,parent\nA,Two\nlines,HL-1\nB,Whole,HL-2\n');
    expect(lines(r)).toEqual([2, 3]);
  });

  it('reports an ID with a line break and does not read it', () => {
    const r = of('a.csv', 'ID,title\n"A\nB",Two\nC,One\n');
    expect(ids(r)).toEqual(['C']);
    expect(lines(r)).toEqual([2]);
  });
});

describe('the list', () => {
  it('gives no level when both lists name the same folder, with and without a / at the end', () => {
    const level: Rules['level'] = { by: 'file', high: ['req/'], low: ['req'] };
    expect(of('req/a.csv', 'ID\nA\n', { level, retired: [] }).requirements[0].level).toBeUndefined();
  });

  it('does not throw on very many problems, or on a name that every object has', () => {
    expect(of('a.sdoc', `[REQUIREMENT]\nUID: A\n${'?\n'.repeat(300_000)}`).problems).toHaveLength(300_000);
    expect(of('constructor', 'x').problems).toHaveLength(1);
    const r = of('a.csv', 'ID,level,constructor\nA,constructor,x\n');
    expect(r.requirements[0].level).toBeUndefined();
    expect(lines(r)).toEqual([1, 2]);
  });
});
