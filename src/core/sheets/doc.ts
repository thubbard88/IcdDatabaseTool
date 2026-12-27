import { allowed } from './workbook';
import { NOT_IN_IT, SHEETS } from './columns';

/** The part of docs/spreadsheet.md that lists every sheet and column. `npm run sample-sheets` writes it. */
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
export const columnTables = (): string => [
  ...SHEETS.map((s) => [
    `### ${s.name}`, '', `${s.since ? 'Version 2. ' : ''}One row is one ${s.row}. ${s.about}`, '',
    '| Column | | What it is | What to write |', '|---|---|---|---|',
    ...s.columns.map((c) => `| ${c.heading} | ${c.needed ? 'needed' : ''} | ${!s.since && c.since ? 'Version 2. ' : ''}${cell(c.about)} | ${cell(allowed(c))} |`), '',
  ].join('\n')),
  '## What a spreadsheet does not hold', '', ...NOT_IN_IT.map((x) => `- ${x}`), '',
].join('\n');

const [FROM, TO] = ['<!-- columns: written by npm run sample-sheets -->\n', '<!-- end of columns -->'];
export function withColumnTables(doc: string): string {
  const [a, b] = [doc.indexOf(FROM), doc.indexOf(TO)];
  if (a < 0 || b < a) throw new Error('The marks for the list of columns are missing.');
  return `${doc.slice(0, a)}${FROM}\n${columnTables()}\n${doc.slice(b)}`;
}
