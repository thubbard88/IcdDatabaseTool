import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withColumnTables } from '../src/webview/lib/sheets/doc';
import { sheetsOf, template, xlsxFile } from '../src/webview/lib/sheets/workbook';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';

/** Writes the workbooks of docs/examples, and the list of columns in docs/spreadsheet.md: npm run sample-sheets */
const folder = resolve('docs/examples');
const doc = resolve('docs/spreadsheet.md');
writeFileSync(doc, withColumnTables(readFileSync(doc, 'utf8')));
for (const [name, sheets] of [['icd-example', sheetsOf(sampleProject())], ['icd-redundant-example', sheetsOf(redundantExample())], ['icd-template', template()]] as const) {
  const f = await xlsxFile(name, sheets);
  writeFileSync(join(folder, f.name), f.bytes);
  console.log(`Wrote ${join(folder, f.name)}`);
}
