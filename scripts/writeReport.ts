import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { reportCsv } from '../src/core/report/reportCsv';
import { buildReport, reportFileName } from '../src/core/report/reportModel';
import { reportPdf } from '../src/core/report/reportPdf';
import { issueInput } from '../test/reportFixture';

/** Writes the report of issue #23 from the built-in sample, to look at: node build/writeReport.js <folder> */
const folder = process.argv[2];
if (!folder) throw new Error('Name the folder to write to.');
const input = issueInput();
const built = buildReport(input);
if ('problem' in built) throw new Error(built.problem);
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, reportFileName(input, built.report, 'pdf')), reportPdf(built.report));
writeFileSync(join(folder, reportFileName(input, built.report, 'csv')), reportCsv(built.report));
