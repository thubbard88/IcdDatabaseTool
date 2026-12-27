import { plural } from '../routing';
import { ownUnit, readCell, unitNamed, unitsOf, wordy, type Got } from './cells';
import { FORMAT, FORMAT_NAME, HELP, IN_ITS_UNIT, INFO, SHEETS, sheetOf, type Column, type SheetKey } from './columns';
import type { ReadFile } from './files';
import { columnName, FileRefused, isBlank, shown, type Grid } from './grid';

/** Which sheet of a file is read as which sheet here, and which of its columns is which. A person confirms it, and can change all of it. */

export interface Use {
  /** Grid it reads: number of the file, and of the sheet in it. */
  from: string;
  /** Empty while the sheet is not read. */
  to: SheetKey | '';
  /** Row of the headings, as the spreadsheet numbers it. */
  heading: number;
  /** Column.key by the number of the column in the file. */
  columns: Record<string, string>;
  /** What a bare number of a column is in, by Column.key. */
  units: Record<string, string>;
  /** Column.key → text that stands for every row, for what the file does not say. */
  same: Record<string, string>;
  /** Numbers of columns that a person said to skip. */
  skip?: string[];
}

export interface Source { from: string; place: string; grid: Grid; file: string }

export function sourcesOf(files: ReadFile[]): Source[] {
  const names = files.flatMap((f) => f.grids.map((g) => g.name));
  return files.flatMap((f, i) => f.grids.map((grid, j) => ({ from: `${i}/${j}`, grid, file: f.name, place: names.filter((n) => n === grid.name).length > 1 ? `${f.name}, ${grid.name}` : grid.name })));
}

/** "Rate [kHz]" as what it is called and what stands in the brackets. */
function parted(heading: string): { name: string; unit?: string } {
  const m = /^(.*?)\s*[([]([^)\]]*)[)\]]\s*$/s.exec(heading.trim());
  return m && m[1] ? { name: m[1], unit: m[2] } : { name: heading.trim() };
}
const bare = (s: string) => wordy(s).replace(/[.:*]+$/, '');

/** How well a heading fits a column: its own heading, the same without the unit, or another name for it. */
function fit(c: Column, heading: string): number {
  if (wordy(c.heading) === wordy(heading)) return 3;
  if (c.since) return 0;
  const { name } = parted(heading);
  if (bare(parted(c.heading).name) === bare(name)) return 2;
  const called = (xs: readonly string[] | undefined) => xs?.some((x) => bare(x) === bare(heading) || bare(x) === bare(name));
  return called(c.names) ? 1 : called(c.loose) ? 0.5 : 0;
}

/**
 * The required figure that a heading of another make could mean. A supplier writes the same words for what a unit sends,
 * so such a column is not read until a person says what it is, unless its heading says that it is required.
 */
const MEANS = { rateHz: 'rate', resolution: 'resolution', accuracy: 'accuracy' } as const;
const unclear = (heading: string): Column | undefined => (/requir/i.test(heading) ? undefined : sheetOf('signals').columns.find((c) => c.key in MEANS && fit(c, heading) >= 1));
/** Whether a sheet is as the workbench writes it: a file that says so, or every column of the sheet under its own heading. */
const asWritten = (to: SheetKey, headings: string[], native: boolean): boolean => native || sheetOf(to).columns.every((c) => !!c.since || headings.some((h) => wordy(h) === wordy(c.heading)));

/** The columns that the headings of a row fit, each at most once. */
function guessColumns(to: SheetKey, headings: string[], native = false): Record<string, string> {
  const open = to === 'signals' && !asWritten(to, headings, native);
  const out: Record<string, string> = {};
  const taken = new Set<string>();
  for (const least of [3, 2, 1, 0.5]) {
    headings.forEach((h, i) => {
      if (!h.trim() || out[i] || (open && unclear(h))) return;
      const c = sheetOf(to).columns.find((x) => !taken.has(x.key) && fit(x, h) >= least);
      if (c) { out[i] = c.key; taken.add(c.key); }
    });
  }
  return out;
}

export const headingsOf = (grid: Grid, heading: number): string[] => (grid.rows.find((r) => r.n === heading)?.cells ?? []).map((c) => shown(c));
const headingAt = (h: string[], i: string) => h[Number(i)] ?? '';

/** The unit of each column that needs one: that in the heading, or its own when the heading is that of the workbook. Otherwise somebody has to say. */
function guessUnits(to: SheetKey, columns: Record<string, string>, headings: string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(columns).flatMap(([i, key]) => {
    const c = sheetOf(to).columns.find((x) => x.key === key);
    if (!c?.measure) return [];
    const h = headingAt(headings, i);
    const unit = fit(c, h) === 3 ? ownUnit(c) : unitNamed(c, parted(h).unit ?? '');
    return unit ? [[key, unit]] : [];
  }));
}

/** Where the headings are: the row near the top that fits most columns. */
function guessHeading(to: SheetKey, grid: Grid): { heading: number; hits: number } {
  let best = { heading: grid.rows[0]?.n ?? 1, hits: 0 };
  for (const r of grid.rows.slice(0, 20)) {
    const hits = Object.keys(guessColumns(to, r.cells.map((c) => shown(c)), true)).length;
    if (hits > best.hits) best = { heading: r.n, hits };
  }
  return best;
}

export const readAs = (grid: Grid, from: string, to: SheetKey, heading = guessHeading(to, grid).heading, native = false): Use => {
  const headings = headingsOf(grid, heading);
  const columns = guessColumns(to, headings, native);
  return { from, to, heading, columns, units: guessUnits(to, columns, headings), same: {} };
};

/** Columns of a reading of signals that wait for a person: no reading of the sheet takes them and nobody said to skip them. */
export function openColumns(uses: Use[], use: Use, grid: Grid, native: boolean): { at: string; heading: string; means: 'rate' | 'resolution' | 'accuracy' }[] {
  if (use.to !== 'signals') return [];
  const headings = headingsOf(grid, use.heading);
  if (asWritten(use.to, headings, native)) return [];
  const says = (i: number) => grid.rows.some((r) => r.n > use.heading && !isBlank(r.cells[i]));
  return headings.flatMap((h, i) => {
    const c = unclear(h);
    const at = String(i);
    return !c || !says(i) || use.skip?.includes(at) || uses.some((u) => u.from === use.from && u.to && u.columns[at]) ? [] : [{ at, heading: h.trim(), means: MEANS[c.key as keyof typeof MEANS] }];
  });
}

/** Sheets that say something about the file and hold no records. */
const aside = (g: Grid) => [INFO, HELP].some((n) => wordy(n) === wordy(g.name));

/**
 * Which grids the workbench wrote: those of a workbook that says so and, of CSV files, those that are named after a sheet
 * beside the file that says so. A file of a supplier that is chosen together with them is still one of a supplier.
 */
export function writtenHere(files: ReadFile[]): (from: string) => boolean {
  const said = files.map((f) => !!infoOf([f]));
  const loose = files.some((f, i) => said[i] && f.grids.length === 1);
  return (from) => {
    const [i, j] = from.split('/').map(Number);
    const { grids } = files[i];
    return said[i] || (loose && grids.length === 1 && SHEETS.some((s) => wordy(s.name) === wordy(grids[j].name)));
  };
}

const FLAT: (SheetKey | '')[] = ['signals', 'members', 'frames', 'fields'];
/** A first proposal. A sheet with a name of the workbook is read as that. Any other is read as what its headings fit best, if they say enough. */
export function propose(files: ReadFile[]): Use[] {
  const ours = writtenHere(files);
  return sourcesOf(files).flatMap(({ from, grid }): Use[] => {
    const native = ours(from);
    if (aside(grid)) return [];
    const none: Use = { from, to: '', heading: grid.rows[0]?.n ?? 1, columns: {}, units: {}, same: {} };
    if (!grid.rows.length) return [none];
    const named = SHEETS.find((s) => wordy(s.name) === wordy(grid.name));
    if (named) return [readAs(grid, from, named.key, undefined, native)];
    const fits = SHEETS.filter((s) => !s.since).map((s) => ({ s, use: readAs(grid, from, s.key, undefined, native) })).map(({ s, use }) => {
      const keys = [...Object.values(use.columns), ...openColumns([use], use, grid, native).map((c) => `open ${c.at}`)];
      const [has, needs] = [new Set(keys), s.columns.filter((c) => c.needed)];
      return { use, all: needs.every((c) => has.has(c.key)) && !missingColumns(use).length, hits: keys.length };
    }).filter((x) => x.hits >= 2);
    const best = fits.sort((a, b) => Number(b.all) - Number(a.all) || b.hits - a.hits)[0];
    if (!best) return [none];
    // One table that holds signals, messages and frames side by side is read once for each of them.
    const more = best.all ? fits.filter((x) => x !== best && x.all && FLAT.includes(x.use.to) && FLAT.includes(best.use.to) && !missingColumns(x.use).length).map((x) => x.use) : [];
    return SHEETS.flatMap((s) => [best.use, ...more].filter((u) => u.to === s.key));
  });
}

/** What the choice of a column is when a person says to leave it out. */
export const SKIP = 'skip';

/** The same choice of columns with another one in place. A column of the project is read from one place only. */
export function withColumn(use: Use, grid: Grid, at: string, key: string): Use {
  if (key === SKIP) return { ...withColumn(use, grid, at, ''), skip: [...(use.skip ?? []).filter((i) => i !== at), at] };
  const columns = Object.fromEntries(Object.entries(use.columns).filter(([i, k]) => i !== at && k !== key));
  if (key) columns[at] = key;
  const units = guessUnits(use.to as SheetKey, columns, headingsOf(grid, use.heading));
  const kept = Object.fromEntries(Object.entries(use.units).filter(([k]) => k !== key && Object.values(columns).includes(k)));
  const { [key]: _said, ...same } = use.same;
  return { ...use, columns, units: { ...units, ...kept }, same, ...(use.skip ? { skip: use.skip.filter((i) => i !== at) } : {}) };
}

/** Columns that need a unit to be read and have none. Text with the unit in each cell needs no choice. A speed is asked about in the comparison. */
export function openUnits(use: Use, grid: Grid): Column[] {
  if (!use.to) return [];
  const rows = grid.rows.filter((r) => r.n > use.heading);
  return Object.entries(use.columns).flatMap(([i, key]) => {
    const c = sheetOf(use.to as SheetKey).columns.find((x) => x.key === key);
    if (!c || c.measure === 'speed' || !unitsOf(c).length || use.units[key]) return [];
    return rows.some((r) => { const got = readCell(c, r.cells[Number(i)]); return got && 'bad' in got && (got.bad === 'it has no unit' || got.bad.startsWith('it is not said')); }) ? [c] : [];
  });
}

/** Columns without which no row can be read, and which neither the file nor a text for all rows gives. */
export function missingColumns(use: Use): Column[] {
  if (!use.to) return [];
  const has = new Set([...Object.values(use.columns), ...Object.keys(use.same).filter((k) => use.same[k].trim())]);
  const { columns, own } = sheetOf(use.to);
  // What only a new record needs is asked for row by row, as a row can be about one that exists.
  const needed = columns.filter((c) => c.needed && !has.has(c.key) && !(c.path && !own.includes(c.key)) && !(c.key === 'name' && has.has('id')));
  const pairs = [['signalId', 'signal'], ['messageId', 'message']].filter(([a, b]) => own.includes(a) && !has.has(a) && !has.has(b) && !(own.includes('id') && has.has('id')) && !['transmission', 'frame'].some((k) => own.includes(k) && has.has(k)));
  return [...needed, ...pairs.map(([, b]) => columns.find((c) => c.key === b)!)];
}

export interface FileRow {
  key: string;
  sheet: SheetKey;
  /** "Signals, row 5" */
  place: string;
  cells: Map<string, Got>;
  /** Columns the file has and in which this row says nothing. */
  empty: string[];
  /** The unit in the heading of a figure that is in the unit of its signal, by Column.key. */
  headed?: Map<string, string>;
}

/** Every row that is read, sheet by sheet. */
export function rowsIn(files: ReadFile[], uses: Use[]): FileRow[] {
  const sources = new Map(sourcesOf(files).map((s) => [s.from, s]));
  return uses.flatMap((use, u) => {
    const s = sources.get(use.from);
    if (!s || !use.to) return [];
    const sheet = use.to;
    const all = new Map(sheetOf(sheet).columns.map((c) => [c.key, c]));
    const read = Object.entries(use.columns).flatMap(([i, key]) => { const c = all.get(key); return c ? [{ i: Number(i), c, unit: use.units[key] }] : []; });
    const headings = headingsOf(s.grid, use.heading);
    const headed = new Map(read.flatMap(({ i, c }) => { const said = IN_ITS_UNIT.has(c.key) && parted(headings[i] ?? '').unit?.trim(); return said ? [[c.key, said] as const] : []; }));
    const same = Object.entries(use.same).flatMap(([key, value]) => { const c = all.get(key); const got = c && readCell(c, { kind: 'text', value }, use.units[key] ?? ownUnit(c)); return got ? [[key, got] as const] : []; });
    return s.grid.rows.filter((r) => r.n > use.heading).flatMap((r) => {
      const cells = new Map<string, Got>(same);
      const empty: string[] = [];
      // A sheet that is read only for a text given for all rows makes the one record that text is about.
      let any = !read.length && same.length > 0;
      for (const { i, c, unit } of read) {
        const got = readCell(c, r.cells[i], unit);
        if (got) { cells.set(c.key, got); any = true; } else if (!cells.has(c.key)) empty.push(c.key);
      }
      return any ? [{ key: `${u}/${sheet}/${r.n}`, sheet, place: `${s.place}, row ${r.n}`, cells, empty, ...(headed.size ? { headed } : {}) }] : [];
    });
  });
}

/** What of the files is not read at all, said once and not row by row. */
export function unread(files: ReadFile[], uses: Use[]): { what: string; place: string; text: string }[] {
  return sourcesOf(files).flatMap(({ from, grid, place }) => {
    if (aside(grid)) return [];
    const mine = uses.filter((u) => u.from === from && u.to);
    const notes = grid.notes.map((text) => ({ what: 'Read in its own way', place, text }));
    if (!mine.length) return grid.rows.length ? [{ what: 'Sheets that are not read', place, text: `${plural(grid.rows.length, 'row')}.` }, ...notes] : [];
    const heading = mine[0].heading;
    const read = new Set(mine.flatMap((u) => Object.keys(u.columns)));
    const wide = Math.max(0, ...grid.rows.map((r) => r.cells.length));
    const headings = headingsOf(grid, heading);
    const columns = Array.from({ length: wide }, (_, i) => i).filter((i) => !read.has(String(i)) && grid.rows.some((r) => !isBlank(r.cells[i])));
    const above = grid.rows.filter((r) => r.n < heading).length;
    return [
      ...(columns.length ? columns.map((i) => ({ what: 'Columns that are not read', place, text: `Column ${columnName(i)}${headings[i]?.trim() ? `, ${headings[i].trim()}` : ', which has no heading'}.` })) : []),
      ...(above ? [{ what: 'Rows above the headings', place, text: `${plural(above, 'row')} above row ${heading}.` }] : []),
      ...notes,
    ];
  });
}

export interface Info { project?: string; baseline?: string; revision?: string; made?: string }

/** What a workbook of ours says about itself. Undefined for one of another make. One of a newer form is refused. */
export function infoOf(files: ReadFile[]): Info | undefined {
  const sheet = files.flatMap((f) => f.grids).find((g) => wordy(g.name) === wordy(INFO));
  const said = new Map(sheet?.rows.map((r) => [wordy(shown(r.cells[0])), shown(r.cells[1]).trim()]));
  if (said.get('format') !== FORMAT_NAME) return undefined;
  const version = Number(said.get('format version'));
  if (!Number.isInteger(version) || version < 1) throw new FileRefused('The sheet ICD does not say which version of the format this is, so the file was not read.');
  if (version > FORMAT) throw new FileRefused(`The file is in version ${version} of the format, and this version of ICD Workbench knows version ${FORMAT}. Update ICD Workbench to read it.`);
  const get = (k: string) => said.get(k) || undefined;
  return { project: get('source'), baseline: get('baseline'), revision: get('revision'), made: get('generated by') };
}

