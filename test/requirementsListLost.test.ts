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
    // Line 1: HL-1 is in no file.
    expect(lines(r)).toEqual([6, 1]);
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
    expect(r.problems).toMatchObject([{ line: 6, text: expect.stringContaining('B') }, { line: 1, text: expect.stringContaining('HL-1') }]);
  });
});

describe('CSV', () => {
  it('reports a row with fewer cells, such as a title with a line break without quotation marks', () => {
    const r = of('a.csv', 'ID,title,parent\nA,Two\nlines,HL-1\nB,Whole,HL-2\nHL-1\nHL-2\n');
    expect(lines(r)).toEqual([2, 3, 5, 6]);
  });

  it('reports an ID with a line break and does not read it', () => {
    const r = of('a.csv', 'ID,title\n"A\nB",Two\nC,One\n');
    expect(ids(r)).toEqual(['C']);
    expect(lines(r)).toEqual([2]);
  });
});

describe('the list', () => {
  it('has the longest folder win, also when a shorter entry has many / at the end', () => {
    const level: Rules['level'] = { by: 'file', high: ['req//////'], low: ['req/low'] };
    expect(of('req/low/a.csv', 'ID\nA\n', { level, retired: [] }).requirements[0].levels).toEqual(['low']);
  });

  it('gives both levels when both lists name the same folder, with and without a / at the end', () => {
    const level: Rules['level'] = { by: 'file', high: ['req/'], low: ['req'] };
    expect(of('req/a.csv', 'ID\nA\n', { level, retired: [] }).requirements[0].levels).toEqual(['high', 'low']);
  });

  it('does not throw on very many problems, or on a name that every object has', () => {
    // Only the first are listed. Each is counted.
    const many = of('a.sdoc', `[REQUIREMENT]\nUID: A\n${'?\n'.repeat(300_000)}`).problems;
    expect([many.length, many.reduce((n, p) => n + (p.more ?? 1), 0)]).toEqual([1001, 300_000]);
    expect(of('constructor', 'x').problems).toHaveLength(1);
    const r = of('a.csv', 'ID,level,constructor\nA,constructor,x\n');
    expect(r.requirements[0].levels).toEqual([]);
    expect(lines(r)).toEqual([1, 2]);
  });
});

const text = (r: ReturnType<typeof of>) => r.problems.map((x) => x.text);

describe('other blocks that count as requirements', () => {
  const named: Rules = { ...RULES, requirementBlocks: ['LOW_LEVEL'] };
  const file = '[LOW_LEVEL]\nUID: LL-1\nSTATSU: x\n\n[[LOW_LEVEL]]\nUID: LL-2\n\n[[/LOW_LEVEL]]\n';

  it('are read as a requirement is, with the same reports', () => {
    const r = of('a.sdoc', file, named);
    expect(ids(r)).toEqual(['LL-1', 'LL-2']);
    expect(lines(r)).toEqual([3]);
  });

  it('are not read without the name, and it is said', () => {
    const r = of('a.sdoc', file);
    expect(ids(r)).toEqual([]);
    expect(text(r)[0]).toBe('LL-1 is in a [LOW_LEVEL] block, not in a [REQUIREMENT] block. It is not read.');
  });

  it('are named when they have no UID, as every other block is', () => {
    expect(text(of('a.sdoc', '[LOW_LEVEL]\nTITLE: x\n', named))).toEqual(['This [LOW_LEVEL] requirement has no UID. It is not read.']);
    expect(text(of('a.sdoc', '[LOW_LEVEL]\nTITLE: x\n'))).toEqual(['This [LOW_LEVEL] block has no UID. It is not read. This is said once for each file.']);
    expect(of('a.sdoc', '[[SECTION]]\nTITLE: x\n\n[TEXT]\nSTATEMENT: x\n\n[[/SECTION]]\n').problems).toEqual([]);
  });

  it('are said once for each name when they have no UID, as notes and figures are many', () => {
    const r = of('a.sdoc', '[NOTE]\nSTATEMENT: x\n\n[NOTE]\nSTATEMENT: x\n\n[NOTE]\nUID: N-1\n\n[FIGURE]\nTITLE: x\n');
    expect(r.problems.map((x) => [x.line, x.text])).toEqual([
      [1, 'This [NOTE] block has no UID. It is not read. This is said once for each file.'],
      [7, 'N-1 is in a [NOTE] block, not in a [REQUIREMENT] block. It is not read.'],
      [10, 'This [FIGURE] block has no UID. It is not read. This is said once for each file.'],
    ]);
  });

  it('are seen inside a text with their UID, also when the user did not name them', () => {
    const r = of('a.sdoc', '[REQUIREMENT]\nUID: A\nSTATEMENT: >>>\ntext\n\n[LOW_LEVEL]\nUID: B\n<<<\n');
    expect(text(r)).toEqual(['This [LOW_LEVEL] line is inside a text between >>> and <<<. It is not read. Is a <<< missing above it?']);
    expect(of('a.sdoc', '[REQUIREMENT]\nUID: A\nSTATEMENT: >>>\n[NOTE]\ntext\n<<<\n').problems).toEqual([]);
  });

  it('are seen inside a text that is not closed, and after the head of the document', () => {
    const inside = of('a.sdoc', '[REQUIREMENT]\nUID: A\nSTATEMENT: >>>\ntext\n\n[LOW_LEVEL]\nUID: B\n<<<\n', named);
    expect(text(inside)).toEqual(['This [LOW_LEVEL] line is inside a text between >>> and <<<. It is not read. Is a <<< missing above it?']);
    expect(lines(of('a.sdoc', '[DOCUMENT]\nTITLE: x\nLOW_LEVEL]\nUID: A\n', named))).toEqual([3]);
  });
});

describe('parents', () => {
  it('that are in none of the files are reported, but not those of retired ones or of a retired parent', () => {
    const r = readRequirements([
      { file: 'a.csv', text: 'ID,parent,status\nLL-1,HL-1; HL-9,\nLL-2,HL-8,Deleted\n' },
      { file: 'b.csv', text: 'ID,status\nHL-1,Deleted\n' },
    ], RULES);
    expect(r.problems).toEqual([{ file: 'a.csv', line: 2, text: 'LL-1 names the parent HL-9, which is in no file that was read.' }]);
  });

  it('are said once for each file, with how many name them, as a level above is often not in the files', () => {
    const r = readRequirements([
      { file: 'a.csv', text: 'ID,parent\nHL-1,SYS-1\nHL-2,SYS-1;SYS-2\nHL-3,SYS-1\n' },
      { file: 'b.csv', text: 'ID,parent\nHL-4,SYS-1\n' },
    ], RULES);
    expect(r.problems.map((x) => [x.file, x.line, x.text])).toEqual([
      ['a.csv', 2, 'HL-1 names the parent SYS-1, which is in no file that was read. Others in this file that name it: 2.'],
      ['a.csv', 3, 'HL-2 names the parent SYS-2, which is in no file that was read.'],
      ['b.csv', 2, 'HL-4 names the parent SYS-1, which is in no file that was read.'],
    ]);
    expect(r.requirements.map((x) => x.parents)).toEqual([['SYS-1'], ['SYS-1', 'SYS-2'], ['SYS-1'], ['SYS-1']]);
  });

  it('with a space in a cell are doubtful, unless an ID is written so', () => {
    const r = of('a.csv', 'ID,parent\nLL-1,HL-1 HL-2\nHL-1,\nHL-2,\n');
    expect(r.requirements[0].parents).toEqual(['HL-1 HL-2']);
    expect(text(r)).toEqual(['LL-1 names the parent HL-1 HL-2, which is in no file that was read. It has a space in it. Is it more than one parent? Then write them apart, in a CSV file with ; between them.']);
    expect(of('a.csv', 'ID,parent\nLL-1,HL 1\nHL 1,\n').problems).toEqual([]);
  });
});

describe('levels', () => {
  it('can both be said in a CSV cell, and a difference from the rule is reported', () => {
    const both: Rules = { ...RULES, level: { by: 'id', high: ['HL-', 'X-'], low: ['LL-', 'X-'] } };
    const r = of('a.csv', 'ID,level\nX-1,"low, HLR"\nX-2,high\nLL-1,low\nZ-1,high\n', both);
    expect(r.requirements.map((x) => x.levels)).toEqual([['high', 'low'], ['high'], ['low'], ['high']]);
    expect(text(r)).toEqual(['The level of X-2 is high in the file, and high and low by the rule. The file counts.']);
  });
});

describe('rows inside a cell in quotation marks', () => {
  const HIGH = 'HL-1,Up,\n';

  it('are reported, as correct CSV can hide rows in a title', () => {
    const r = of('a.csv', `ID,title,parent\nLL-1,"One,HL-1\nLL-2,Two,HL-1\nLL-3,Three",HL-1\n${HIGH}`);
    expect(ids(r)).toEqual(['LL-1', 'HL-1']);
    expect(r.problems).toContainEqual({ file: 'a.csv', line: 2, text: 'A cell in quotation marks in this row holds lines that look like rows, the first is "LL-2,Two,HL-1". They are not read as requirements. Is a quotation mark missing or in the wrong place?' });
  });

  it('are reported in the column of parents, and when the ID is not the first column', () => {
    expect(text(of('a.csv', `ID,title,parent\nLL-1,One,"HL-1\nLL-2,Two,HL-1"\n${HIGH}`)).join()).toContain('"LL-2,Two,HL-1"');
    expect(text(of('a.csv', 'title;ID\n"One;LL-1\nTwo;LL-2\nThree";LL-3\n')).join()).toContain('"Two;LL-2"');
    // No digit in the ID: its start tells.
    expect(text(of('a.csv', 'ID,title\nLL-a,"One\nLL-b,Two"\n')).join()).toContain('"LL-b,Two"');
  });

  it('are not seen in a text whose lines start with a number, unless the IDs are numbers', () => {
    expect(of('a.csv', 'ID,title\nLL-1,"Within\n5s, the lamp\n28V, at most"\n').problems).toEqual([]);
    expect(text(of('a.csv', 'ID,title\n1,"One\n2,Two"\n')).join()).toContain('"2,Two"');
  });

  it('are not seen in a text with line breaks or a list of parents over lines', () => {
    const r = of('a.csv', `ID,title,parent\nLL-1,"Stop, then\nwait, and go","HL-1,\nHL-1"\n${HIGH}`);
    expect(r.problems).toEqual([]);
  });
});
