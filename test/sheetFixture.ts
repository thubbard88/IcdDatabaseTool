import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readFile, type ReadFile } from '../src/webview/lib/sheets/files';
import { propose, readAs, rowsIn, sourcesOf, type Use } from '../src/webview/lib/sheets/mapping';
import { planImport, type Choices } from '../src/webview/lib/sheets/plan';
import type { SheetKey } from '../src/webview/lib/sheets/columns';
import type { Project } from '../src/webview/model/types';

export const sheetPath = (name: string) => join(__dirname, 'fixtures', 'sheets', name);
export const sheetBytes = (name: string) => new Uint8Array(readFileSync(sheetPath(name)));
export const utf8 = (text: string) => new TextEncoder().encode(text);

/** CSV files by the sheet they are named after. */
export const csvOf = (sheets: Record<string, string>): Promise<ReadFile[]> => Promise.all(Object.entries(sheets).map(([name, text]) => readFile(`${name}.csv`, utf8(text))));
export const plan = (p: Project, files: ReadFile[], choices: Partial<Choices> = {}, uses: Use[] = propose(files)) => planImport(p, rowsIn(files, uses), { answers: {}, without: [], ...choices });
export const planCsv = async (p: Project, sheets: Record<string, string>, choices: Partial<Choices> = {}) => plan(p, await csvOf(sheets), choices);

/** The legacy workbook, read as a person would have it read: its one table once for each kind of record in it. */
export function legacyUses(file: ReadFile): Use[] {
  const { grid, from } = sourcesOf([file])[0];
  const heading = 4;
  const names = grid.rows.find((r) => r.n === heading)!.cells.map((c) => String(c?.value));
  const use = (to: SheetKey, columns: Record<string, string>, same: Record<string, string> = {}, units: Record<string, string> = {}): Use => ({ from, to, heading, columns: Object.fromEntries(Object.entries(columns).map(([h, key]) => [String(names.indexOf(h)), key])), units, same });
  // A person says that the period of the table is also what is required.
  const signals = readAs(grid, from, 'signals');
  signals.columns[String(names.indexOf('Refresh Period'))] = 'rateHz';
  const fields = readAs(grid, from, 'fields');
  return [
    { ...signals, units: { ...signals.units, rateHz: 'ms' } },
    use('buses', {}, { name: 'CAN-F', protocol: 'CAN', bitRate: '500 kbit/s' }),
    use('lrus', { 'Source LRU': 'name' }), use('lrus', { Destination: 'name' }),
    use('messages', { 'Msg Name': 'name' }, { subsystemId: 'Fuel' }), readAs(grid, from, 'members'),
    use('routing', { 'Msg Name': 'message', 'Source LRU': 'lru' }, { role: 'Publishes' }), use('routing', { 'Msg Name': 'message', Destination: 'lru' }, { role: 'Receives' }),
    use('transmissions', { 'Msg Name': 'message' }, { bus: 'CAN-F' }),
    use('frames', { 'Msg Name': 'message', 'CAN ID': 'address', 'Refresh Period': 'rateHz' }, { bus: 'CAN-F', payloadBytes: '8' }, { address: 'hex', rateHz: 'ms' }),
    { ...fields, same: { bus: 'CAN-F' }, units: { address: 'hex' } },
  ];
}
