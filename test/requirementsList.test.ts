// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { againstList } from '../src/core/blocks/requirements';
import { idleEntries, readRequirements, type Rules } from '../src/core/requirementsList/list';
import { withBlocks } from './blocks/fixture';

const RULES: Rules = { level: { by: 'id', high: ['HL-'], low: ['LL-'] }, retired: ['Deleted'] };
const fixture = (file: string) => ({ file, text: readFileSync(`test/fixtures/requirements/${file}`, 'utf8') });
const read = (file: string, rules: Rules = RULES) => readRequirements([fixture(file)], rules);
const of = (file: string, text: string, rules: Rules = RULES) => readRequirements([{ file, text }], rules);
const ids = (r: ReturnType<typeof read>) => r.requirements.map((x) => x.id);
const lines = (r: ReturnType<typeof read>) => r.problems.map((x) => x.line);

describe('a field that a StrictDoc file declares in its grammar', () => {
  const grammar = (...fields: string[]) => `[DOCUMENT]
TITLE: Made up

[GRAMMAR]
ELEMENTS:
- TAG: NOTE
  FIELDS:
  - TITLE: ONLY_OF_NOTES
    TYPE: String
    REQUIRED: False
- TAG: REQUIREMENT
  FIELDS:
${fields.map((f) => `  - TITLE: ${f}\n    TYPE: String\n    REQUIRED: False\n`).join('')}  RELATIONS:
  - TYPE: Parent

`;
  const asked = (head: string, field: string) => of('a.sdoc', `${head}[REQUIREMENT]\nUID: LL-1\n${field}\nTITLE: Kept\n`);

  it('is no problem, also over several lines, and the requirement is read', () => {
    for (const field of ['HOW_SHOWN: By a test', 'HOW_SHOWN: >>>\nBy a test.\n<<<']) {
      const r = asked(grammar('UID', 'HOW_SHOWN', 'TITLE'), field);
      expect(r.problems).toEqual([]);
      expect(r.requirements).toMatchObject([{ id: 'LL-1', title: 'Kept' }]);
    }
  });

  it('is one when it is not declared, or only for another kind of block', () => {
    const said = (r: ReturnType<typeof of>) => r.problems.map((x) => x.text);
    for (const field of ['HOW_SHOWM: By a test', 'ONLY_OF_NOTES: x']) {
      expect(said(asked(grammar('HOW_SHOWN'), field)), field).toEqual([`The field "${field.split(':')[0]}" is not read. This is said once for each file.`]);
    }
    expect(said(asked('', 'HOW_SHOWN: x'))).toHaveLength(1);
    // A grammar that is in another file was not read, so nobody knows what it declares.
    expect(said(asked('[GRAMMAR]\nIMPORT_FROM_FILE: other.sgra\n\n', 'HOW_SHOWN: x'))).toEqual(['The field "HOW_SHOWN" is not read. Whether the grammar in other.sgra declares it is not known, as that file is not read either. This is said once for each file.']);
  });

  it('counts for its own file alone, in whatever order the files are read', () => {
    const one = { file: 'one.sdoc', text: `${grammar('HOW_SHOWN')}[REQUIREMENT]\nUID: LL-1\nHOW_SHOWN: x\nOWNER: y\n` };
    const two = { file: 'two.sdoc', text: `${grammar('OWNER')}[REQUIREMENT]\nUID: LL-2\nHOW_SHOWN: x\nOWNER: y\n` };
    for (const files of [[one, two], [two, one]]) {
      const r = readRequirements(files, RULES);
      expect(r.problems.map((x) => `${x.file} ${/"(\w+)"/.exec(x.text)![1]}`).sort()).toEqual(['one.sdoc OWNER', 'two.sdoc HOW_SHOWN']);
      expect(r.requirements).toHaveLength(2);
    }
  });

  it('hides no other problem of that line: text behind RELATIONS, or a second title', () => {
    expect(asked(grammar('RELATIONS'), 'RELATIONS: LL-2').problems).toMatchObject([{ text: expect.stringContaining('These relations are not read') }]);
    expect(asked(grammar('TITLE'), 'TITLE: First').problems).toMatchObject([{ text: expect.stringContaining('a second time') }]);
  });

  it('leaves the comparison sure, and one that is not declared makes it unsure', () => {
    const p = withBlocks();
    const unsure = (head: string) => { const a = againstList(p, asked(head, 'HOW_SHOWN: x')); return a.assessed && a.unsure; };
    expect(unsure(grammar('HOW_SHOWN'))).toBeUndefined();
    expect(unsure(grammar())).toContain('1 problem');
  });
});

describe('StrictDoc', () => {
  it('reads the fields, several parents, and passes over texts and reports an unknown field', () => {
    const r = read('high.sdoc');
    expect(r.problems).toMatchObject([{ line: 36, text: expect.stringContaining('"COLOUR_OF_THE_DAY"') }]);
    expect(r.retired).toBe(1);
    expect(r.requirements).toEqual([
      { id: 'HL-1', title: 'Lamp comes on', levels: ['high'], parents: [], status: 'Active', file: 'high.sdoc' },
      { id: 'HL-2', title: 'Lamp goes off', levels: ['high'], parents: [], status: '', file: 'high.sdoc' },
      { id: 'LL-1', title: 'Timer starts', levels: ['low'], parents: ['HL-1', 'HL-2'], status: '', file: 'high.sdoc' },
    ]);
  });

  it('reports every part of a damaged file', () => {
    const r = read('damaged.sdoc');
    expect(ids(r)).toEqual(['D-2', 'D-5']);
    expect(r.problems.map((x) => [x.line, x.text])).toEqual([
      [4, 'This block starts with a damaged line. The block is not read.'],
      [7, 'This requirement has no UID. It is not read.'],
      [12, 'This line is not understood.'],
      [14, 'A Parent relation has no VALUE.'],
      [15, 'The relation type "Cousin" is not known. The relation is not read.'],
      [18, 'This line is not in a block. It is not read, and neither are the lines up to the next block.'],
      [20, 'D-4 is in a [LOW_ONE] block, not in a [REQUIREMENT] block. It is not read.'],
    ]);
  });

  it('reads the blocks after a text that is never closed', () => {
    const r = read('unclosed.sdoc');
    expect(ids(r)).toEqual(['U-1', 'U-2', 'U-3', 'U-4']);
    expect(lines(r)).toEqual([3, 14]);
  });

  it('says when a requirement line is inside a text', () => {
    const r = of('a.sdoc', '[REQUIREMENT]\nUID: A\nSTATEMENT: >>>\ntext\n\n[REQUIREMENT]\nUID: B\n<<<\n');
    expect(ids(r)).toEqual(['A']);
    expect(lines(r)).toEqual([6]);
  });

  it('reads a byte order mark and CRLF', () => {
    const r = read('crlf.sdoc');
    // The parent is in no file that was read: that is all.
    expect(lines(r)).toEqual([4]);
    expect(r.requirements).toMatchObject([{ id: 'W-1', title: 'Windows', parents: ['HL-1'] }]);
  });

  it('turns a child relation into a parent of the child', () => {
    const r = of('a.sdoc', '[REQUIREMENT]\nUID: P\nRELATIONS:\n- TYPE: Child\n  VALUE: C\n- TYPE: Child\n  VALUE: GONE\n\n[REQUIREMENT]\nUID: C\n');
    expect(r.requirements[1].parents).toEqual(['P']);
    expect(r.problems).toMatchObject([{ text: 'P names the child GONE, which is in no file that was read.' }]);
  });

  it('reads composite requirements and says that an included file is not followed', () => {
    const r = of('a.sdoc', '[[REQUIREMENT]]\nUID: A\n\n[REQUIREMENT]\nUID: B\n\n[[/REQUIREMENT]]\n\n[DOCUMENT_FROM_FILE]\nFILE: more.sdoc\n');
    expect(ids(r)).toEqual(['A', 'B']);
    expect(lines(r)).toEqual([9]);
  });
});

describe('CSV', () => {
  it('reads a byte order mark, semicolons, quotes and a quoted line break', () => {
    const r = read('semicolons.csv');
    // HL-1 is in no file that was read: that is all.
    expect(lines(r)).toEqual([3]);
    expect(r.retired).toBe(1);
    expect(r.requirements).toEqual([
      { id: 'C-1', title: 'Say "ready"; then wait', levels: ['high'], parents: [], status: '', file: 'semicolons.csv' },
      { id: 'C-2', title: 'Two lines', levels: ['low'], parents: ['C-1', 'HL-1'], status: '', file: 'semicolons.csv' },
    ]);
  });

  it('reports what it cannot read', () => {
    const r = read('bad.csv');
    expect(ids(r)).toEqual(['K-1', 'K-2', 'K-3']);
    // The column "owner", the open quotation mark, the level "middle", the row without an ID, and the parent of K-1.
    expect(lines(r)).toEqual([1, 5, 3, 4, 2]);
  });

  it('warns where a quotation mark inside a cell joins rows', () => {
    const r = read('quotes.csv');
    expect(ids(r)).toEqual(['K-1', 'K-4']);
    expect(r.problems).toMatchObject([
      { line: 2, text: expect.stringContaining('A quotation mark is inside a cell.') },
      { line: 2, text: expect.stringContaining('look like rows, the first is "K-2,Joined"') },
    ]);
  });

  it('reports the columns and cells that it leaves out', () => {
    expect(lines(of('a.csv', 'ID,title\nA,t,extra\n'))).toEqual([2]);
    expect(of('a.csv', 'name,title\nA,t\n')).toMatchObject({ requirements: [], problems: [{ line: 1 }] });
  });

  it('takes the level of the column, and the rule when the cell is empty', () => {
    const r = of('a.csv', 'ID,level\nHL-1,low\nHL-2,\nX-1,\n');
    expect(r.requirements.map((x) => x.levels)).toEqual([['low'], ['high'], []]);
    // HL-1 is high by the rule: the file counts, and it is said.
    expect(r.problems).toEqual([{ file: 'a.csv', line: 2, text: 'The level of HL-1 is low in the file, and high by the rule. The file counts.' }]);
  });
});

describe('the list', () => {
  it('reads empty files without a finding', () => {
    for (const file of ['empty.sdoc', 'empty.csv']) expect(read(file)).toEqual({ requirements: [], retired: 0, problems: [] });
  });

  it('keeps both of the same ID and reports it, also when one is retired', () => {
    const r = readRequirements([{ file: 'a.csv', text: 'ID\nA\nB\n' }, { file: 'b.csv', text: 'ID,status\nA,\nB,Deleted\n' }], RULES);
    expect(ids(r)).toEqual(['A', 'B', 'A']);
    expect(r.problems).toEqual([
      { file: 'b.csv', line: 2, text: 'The ID A is also in a.csv, line 2.' },
      { file: 'b.csv', line: 3, text: 'The ID B is also in a.csv, line 3.' },
    ]);
  });

  it('takes the level from the longest file or folder that fits', () => {
    const level: Rules['level'] = { by: 'file', high: ['req/'], low: ['req/low'] };
    const at = (file: string) => of(file, 'ID\nA\n', { level, retired: [] }).requirements[0].levels;
    expect([at('req/a.csv'), at('req/low/a.csv'), at('req/lower.csv'), at('other.csv')]).toEqual([['high'], ['low'], ['high'], []]);
  });

  it('takes the level from the longest start of the ID, in whatever list and place it is', () => {
    const level: Rules['level'] = { by: 'id', high: ['R-', 'R-LOW-TOP-'], low: ['R-LOW-', 'R'] };
    const r = of('a.csv', 'ID\nR-1\nR-LOW-1\nR-LOW-TOP-1\nR1\n', { level, retired: [] });
    expect(r.requirements.map((x) => x.levels)).toEqual([['high'], ['low'], ['high'], ['low']]);
  });

  it('takes an ID as high and low level when the same entry is in both lists, and an empty entry as none', () => {
    const level: Rules['level'] = { by: 'id', high: ['HL-', 'X-', ''], low: ['LL-', 'X-', ''] };
    const r = of('a.csv', 'ID\nX-1\nLL-1\nZ-1\n', { level, retired: [] });
    expect(r.requirements.map((x) => x.levels)).toEqual([['high', 'low'], ['low'], []]);
  });

  it('says that a file of another kind is not read', () => {
    expect(of('a.docx', 'text').problems).toHaveLength(1);
  });

  it('never throws on bad text', () => {
    const bad = ['[', '[]', ']]\n>>>\n<<<', 'X: >>>', '[REQUIREMENT]\nUID: >>>', 'ID\n"', '\u0000\uFFFD;;;', '[REQUIREMENT]\nRELATIONS:\n  VALUE: x'];
    for (const text of bad) for (const file of ['a.sdoc', 'a.csv']) expect(() => of(file, text)).not.toThrow();
  });

  it('reads 2,000 requirements in under 300 ms', () => {
    const sdoc = Array.from({ length: 2000 }, (_, i) => `[REQUIREMENT]\nUID: LL-${i}\nTITLE: Made up ${i}\nSTATEMENT: >>>\nOne.\nTwo.\n<<<\nRELATIONS:\n- TYPE: Parent\n  VALUE: HL-1\n`).join('\n');
    const csv = `ID,title,level,parent\n${Array.from({ length: 2000 }, (_, i) => `C-${i},"Made up, ${i}",low,HL-1`).join('\n')}`;
    for (const [file, text] of [['a.sdoc', sdoc], ['a.csv', csv]]) {
      const start = performance.now();
      const r = of(file, text);
      expect(performance.now() - start).toBeLessThan(300);
      expect(r.requirements).toHaveLength(2000);
    }
  });
});

describe('files that are no list, or are made to take long', () => {
  const rule: Rules['level'] = { by: 'id', high: [], low: [] };
  const listOf = (file: string, text: string, most?: number, level = rule) => readRequirements([{ file, text }], { level, retired: [] }, most);

  it('reads a first row with very many columns', () => {
    const r = listOf('a.csv', `id${',a'.repeat(300_000)}\nL-1\n`);
    expect(r.requirements.map((x) => x.id)).toEqual(['L-1']);
  });

  it('lists the first problems of a file, and says how many more there are', () => {
    for (const [file, text] of [['a.csv', `id,title\n${',a\n'.repeat(3000)}`], ['a.sdoc', `[REQUIREMENT]\n${'x\n'.repeat(2999)}`]]) {
      const { problems } = listOf(file, text);
      expect(problems, file).toHaveLength(1001);
      expect(problems[1000], file).toEqual({ file, line: 0, text: 'Only the first 1000 problems are listed here. There are 2000 more.', more: 2000 });
    }
  });

  it('reads so many requirements, and says where it stopped', () => {
    const r = listOf('a.csv', 'id\nL-1\nL-2\nL-3\n', 2);
    expect(r.requirements.map((x) => x.id)).toEqual(['L-1', 'L-2']);
    expect(r.cut).toBe(true);
    expect(r.problems).toEqual([{ file: 'a.csv', line: 0, text: 'There are more than 2 requirements. Those after that are not read, from here on.' }]);
    expect(listOf('a.csv', 'id\nL-1\nL-2\n', 2)).not.toHaveProperty('cut');
  });

  it('gives the parents of child relations to one requirement only, where an ID is there many times', () => {
    const times = 3000;
    const r = listOf('a.sdoc', '[REQUIREMENT]\nUID: A\n\n'.repeat(times) + Array.from({ length: times }, (_, i) => `[REQUIREMENT]\nUID: B${i}\nRELATIONS:\n- TYPE: Child\n  VALUE: A\n`).join('\n'));
    expect(r.requirements.slice(0, 2).map((x) => x.parents.length)).toEqual([times, 0]);
  });

  it('joins a title over several lines, and does not go through long blanks again and again', () => {
    expect(listOf('a.csv', 'id,title\nL-1,"one \n\n  two"\n').requirements[0].title).toBe('one two');
    const title = `a${' '.repeat(1_000_000)}b`;
    expect(listOf('a.csv', `id,title\nL-1,${title}\n`).requirements[0].title).toBe(title);
    expect(listOf('a.sdoc', `[REQUIREMENT]\nUID: L-1\nTITLE: ${title}\n`).requirements[0].title).toBe(title);
  });

  it('takes a level entry with a long run of /', () => {
    const level = { by: 'file' as const, high: [`a${'/'.repeat(1_000_000)}b`], low: ['a.csv', 'a///'] };
    expect(listOf('a.csv', 'id\nL-1\n', undefined, level).requirements[0].levels).toEqual(['low']);
    expect(listOf('a/b.csv', 'id\nL-1\n', undefined, level).requirements[0].levels).toEqual(['low']);
  });

  it('holds very many level entries against very many requirements', () => {
    const level = { by: 'id' as const, high: Array.from({ length: 20_000 }, (_, i) => `H${i}`), low: ['L', 'L-7'] };
    const r = listOf('a.csv', `id\n${Array.from({ length: 50_000 }, (_, i) => `L-${i}`).join('\n')}`, undefined, level);
    expect(r.requirements.every((x) => x.levels.join() === 'low')).toBe(true);
    expect(idleEntries(level, r.requirements)).toHaveLength(20_000);
  });
});
