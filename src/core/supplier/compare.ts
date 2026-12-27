import { plainName } from '../newSignal';
import { isNumeric } from '../onWire';
import { plural } from '../routing';
import type { PortType, Project, Signal } from '../model/types';
import { NOTHING_EARLIER, type Earlier, type From } from './kept';
import { addressKey, docPart, inNote, inWords, keptAs, NOT_LISTED, portBus, type Cells, type Column, type Held } from './held';

/**
 * A supplier's table against what a description sends through one port: which row is which signal, and what differs. It
 * only finds and says. A match that is not certain is a question, and nothing is done until a person has answered it.
 */

export interface ReadRow {
  cells: Cells;
  /** What cannot be read, by column. `row`: nothing of the row can be used. */
  doubts: Record<string, string>;
  /** What the file says and the project does not take, such as another range. */
  notes: string[];
  /** The unit that the file states, where it is another one than that of the signal. */
  unit?: string;
}
export interface FileRow {
  /** For the answers. It holds for this file only. */
  key: string;
  /** Row of the sheet. */
  n: number;
  /** Page of the document, where the sheet has a column for it. */
  page?: string;
  /** ID of the supplier. Empty where the table has none. */
  id: string;
  name: string;
  doc: string;
  /** The byte order that the file states for it. */
  order?: 'big' | 'little';
  /** How its cells read when it is this signal, or a new one. */
  read: (s?: Signal) => ReadRow;
}

export type How = 'id' | 'before' | 'name' | 'person';
export const HOW: Record<How, string> = { id: 'By its ID', before: 'By the supplier ID in the workbook before', name: 'By its name', person: 'You said so' };

export type Scope = 'partial' | 'full';
export interface Decisions {
  /** Undefined until it is chosen. */
  scope?: Scope;
  /** By FileRow.key: Held.key, NEW or OUT. */
  answers: Record<string, string>;
  /** By FileRow.key: the reason for leaving the row out. */
  out: Record<string, string>;
  /** By `differenceKey`: `null` takes the value of the supplier, and a text is the reason for keeping that of the project. What is not here has not been said. */
  keep: Record<string, string | null>;
  /** By Held.key: what becomes of a signal that a full replacement does not list. */
  gone: Record<string, { how: 'remove' | 'keep'; reason: string }>;
  /** By FileRow.key: the scale of this row is taken although it does not hold the required range. Never set for many rows at once. */
  short: Record<string, true>;
}
export const noDecisions = (): Decisions => ({ answers: {}, out: {}, keep: {}, gone: {}, short: {} });
export const NEW = 'new';
export const OUT = 'out';

export type Field = Column | 'name' | 'unit' | 'doc' | 'deviation';
export const FIELD: Record<Field, string> = {
  name: 'name', label: 'label', address: 'ID', sdi: 'SDI', ssm: 'SSM', first: 'first bit', last: 'last bit', start: 'start bit', width: 'length', scale: 'scale', offset: 'offset', rate: 'rate',
  unit: 'unit', doc: 'text', deviation: 'local deviation',
};
/** The kinds by which differences are counted and filtered. */
export type Kind = 'rename' | 'encoding' | 'rate' | 'documentation';
export const kindOf = (f: Field): Kind => (f === 'name' ? 'rename' : f === 'rate' ? 'rate' : f === 'doc' || f === 'deviation' ? 'documentation' : 'encoding');

export interface Difference {
  field: Field;
  before: string;
  after: string;
  /** `take`: a person takes the value of the supplier into the draft. `keep`: the project keeps its own. `open`: nobody has said yet. */
  is: 'take' | 'keep' | 'open';
  reason?: string;
  /** It was kept by an earlier import, and nothing is written for it. */
  earlier?: true;
  /** Why the value of the supplier cannot be taken. */
  cannot?: string;
}
export const differenceKey = (held: string, field: Field): string => `${held} ${field}`;

export interface Option { value: string; label: string }
export interface Question { text: string; options: Option[]; /** The option that says that it is a rename, where that is the question. */ rename?: string }

export type RowState = 'open' | 'new' | 'changed' | 'kept' | 'same' | 'repeat' | 'out';
export interface RowResult {
  row: FileRow;
  state: RowState;
  held?: Held;
  how?: How;
  /** What a person has to say first. It stays, with the answer, so that the answer can be changed. */
  question?: Question;
  /** The project has no such signal, and nobody has said yet that it is a new one. */
  fresh?: true;
  /** A new row that may be one of these after all. */
  maybe?: Option[];
  /** What a row with another name can be instead of the signal that its ID led to. */
  instead?: Option[];
  differences: Difference[];
  read: ReadRow;
  /** Why the row is left out. `needed`: it would be a new signal, so there has to be a reason. */
  left?: { reason: string; needed: boolean; /** Label of the revision whose import left it out. */ earlier?: string };
  /** Which row of an earlier workbook the signal is from. */
  was?: From;
  /** The signal of the project that a new row uses, as the project has one of that name. */
  uses?: Signal;
}
export interface Gone { held: Held; is: 'remove' | 'keep' | 'open'; reason?: string; earlier?: true; /** Which row of an earlier workbook it is from. */ was?: From }
export interface Comparison {
  rows: RowResult[];
  /** Only of a full replacement. */
  gone: Gone[];
  /** Signals of the port that a partial sheet does not list. They stay. */
  unlisted: number;
  /** How many rows and signals a person still has to say something of. */
  open: number;
  /** Whether the draft would differ from the description. */
  differs: boolean;
}

const near = (a: number, b: number, by: number) => a === b || Math.abs(a - b) <= by * Math.max(Math.abs(a), Math.abs(b));
const bitsOf = (x: string) => /^\s*([01]{2})\b/.exec(x)?.[1];

/** Whether the file and the project say the same in one column. */
function same(column: Column, held: string, file: string, address: (x: string) => string): boolean {
  if (column === 'label' || column === 'address') return address(held) === address(file);
  // A word can list what each code means. The table then names one of them.
  if (column === 'sdi' || column === 'ssm') { const bits = bitsOf(file); return bits !== undefined && new RegExp(`(^|\\D)${bits}\\s*=`).test(held); }
  if (!held.trim() || !file.trim()) return held.trim() === file.trim();
  const [a, b] = [Number(held), Number(file)];
  // A rate that is written as a period in ms is rounded.
  return Number.isNaN(a) || Number.isNaN(b) ? held.trim() === file.trim() : near(a, b, column === 'rate' ? 5e-4 : 1e-9);
}

const COLUMNS: Column[] = ['label', 'address', 'sdi', 'ssm', 'first', 'last', 'start', 'width', 'scale', 'offset', 'rate'];
/** The place of a value: only these can say that two names are one signal. */
const placed = (h: Held | undefined, address: string, cells: Cells) =>
  !!h && !!address && h.address === address && (cells.first ?? cells.start) !== undefined && (h.cells.first ?? h.cells.start) === (cells.first ?? cells.start);

/** A number in a word ends at bit 28, so how many bits it has says where it begins, and its last bit says nothing. */
function whole(cells: Cells, words: boolean, numeric: boolean): Cells {
  if (!words) return cells;
  const { width, ...all } = cells;
  const n = Number(width);
  if (numeric) { const { last: _end, ...rest } = all; return n > 0 ? { ...rest, first: rest.first ?? String(29 - n) } : rest; }
  const rest = all;
  if (width === undefined || !(n > 0)) return rest;
  return rest.first !== undefined && rest.last === undefined ? { ...rest, last: String(Number(rest.first) + n - 1) } : rest;
}

/** What the supplier IDs of the workbook before are in the description. Only rows that are certain count, and an ID that is there twice does not. */
export function idsBefore(held: Held[], rows: FileRow[]): Map<string, string> {
  const names = byName(held);
  const out = new Map<string, string>();
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const row of rows) {
    if (!row.id) continue;
    if (seen.has(row.id)) twice.add(row.id);
    seen.add(row.id);
    const found = names.get(plainName(row.name)) ?? [];
    if (found.length === 1) out.set(row.id, found[0].key);
  }
  for (const id of twice) out.delete(id);
  return out;
}

function byName(held: Held[]): Map<string, Held[]> {
  const out = new Map<string, Held[]>();
  for (const h of held) for (const name of new Set([plainName(h.signal.name), plainName(h.called)])) if (name) out.set(name, [...(out.get(name) ?? []), h]);
  return out;
}

/** All that a row says beside its name and ID, to tell whether another sheet says the same. The names of the columns are those of the program, and stay. */
export const saysOf = (row: FileRow, read: ReadRow = row.read()): string =>
  [...Object.entries(read.cells).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).sort(), row.order ? `byte order ${row.order}` : '', inNote(row.doc)].filter(Boolean).join(', ').replace(/\s+/g, ' ');

/** An ID that so many signals had says nothing. */
const TOO_MANY = 5;

const tokens = (name: string) => [...new Set(plainName(name).split(/[^a-z0-9]+/).filter((x) => x.length > 2))];

export function compare(p: Project, port: PortType, held: Held[], rows: FileRow[], decided: Decisions, before: ReadonlyMap<string, string> = new Map(), earlier: Earlier = NOTHING_EARLIER): Comparison {
  const words = inWords(port);
  const bus = portBus(port);
  const addressOf = (x: string) => addressKey(bus, words, x);
  const noun = words ? 'label' : 'ID';
  const heldBy = new Map(held.map((h) => [h.key, h]));
  const names = byName(held);
  const places = new Map<string, Held[]>();
  for (const h of held) if (h.address) places.set(h.address, [...(places.get(h.address) ?? []), h]);
  const byId = new Map<string, Held[]>();
  for (const h of held) for (const id of new Set([h.signal.id, ...(h.signal.libraryIds ?? []).flatMap((x) => [x, x.slice(x.indexOf('/') + 1)])])) byId.set(id, [...(byId.get(id) ?? []), h]);
  /** What the supplier's IDs were by the record of the project. It proposes and never decides. */
  const recorded = new Map<string, Held[]>();
  for (const h of held) { const id = earlier.from.get(h.key)?.id; if (id) recorded.set(id, [...(recorded.get(id) ?? []), h]); }
  const idWas = new Map([...held.flatMap((h) => { const id = earlier.from.get(h.key)?.id; return id ? [[h.key, id] as const] : []; }), ...[...before].map(([id, key]) => [key, id] as const)]);
  const listedByName = new Set(rows.flatMap((r) => { const hs = names.get(plainName(r.name)) ?? []; return hs.length === 1 ? [hs[0].key] : []; }));
  const leftBefore = new Map(earlier.left.map((x) => [`${x.id ?? ''}\t${plainName(x.name)}`, x]));
  /** The row was left out by an earlier import, and says the same now. */
  const leftOut = (row: FileRow, first: ReadRow) => { const x = leftBefore.get(`${row.id}\t${plainName(row.name)}`); return x && x.says === saysOf(row, first) ? x : undefined; };
  const placeText = (h: Held) => `${noun} ${h.cells.label ?? h.cells.address ?? ''}, from bit ${h.cells.first ?? h.cells.start ?? '?'}`;
  const option = (h: Held): Option => ({ value: h.key, label: `It is ${h.signal.name}, ${placeText(h)}` });
  const asNew: Option = { value: NEW, label: 'It is a new signal' };
  const out: Option = { value: OUT, label: 'Leave this row out' };

  interface Found { row: FileRow; first: ReadRow; address: string; held?: Held; how?: How; question?: Question; instead?: Option[]; repeat?: number; left?: Earlier['left'][number] }
  const matched = rows.map((row): Found => {
    const first = row.read();
    const cells = whole(first.cells, words, !first.cells.last);
    const address = addressOf(cells.label ?? cells.address ?? '');
    const at = { row, first, address };
    const ids = row.id ? byId.get(row.id) ?? [] : [];
    const through = row.id ? heldBy.get(before.get(row.id) ?? '') : undefined;
    let named = names.get(plainName(row.name)) ?? [];
    /** A signal at several places is told by the label, and then by the SDI. */
    const narrow = (all: Held[]) => {
      if (all.length < 2 || !address) return all;
      // Where one signal has the name that the supplier gives another, only the label and the bits together tell.
      if (new Set(all.map((h) => h.signal.id)).size > 1) { const sure = all.filter((h) => placed(h, address, cells)); return sure.length === 1 ? sure : all; }
      const here = all.filter((h) => h.address === address);
      const mine = here.filter((h) => h.source === undefined || h.source === bitsOf(cells.sdi ?? ''));
      return mine.length === 1 ? mine : here.length ? here : all;
    };
    named = narrow(named);
    const known = narrow(ids.length ? ids : through ? [through] : []);
    const all = (hs: Held[]) => [...new Set(hs)].map(option);
    if (known.length) {
      const [x] = known;
      const other = named.filter((h) => !known.includes(h));
      if (known.length > 1) return { ...at, question: { text: `The ID ${row.id} is at ${known.length} places of this port.`, options: [...all(known), out] } };
      if (other.length) return { ...at, question: { text: `The ID ${row.id} is that of ${x.signal.name}, and the name is that of ${other[0].signal.name}.`, options: [...all([x, ...other]), asNew, out] } };
      // Two projects can both have an ICD-SIG-0611. The number alone does not say whose it is.
      const elsewhere = !named.includes(x) && !placed(x, address, cells);
      if (ids.length && elsewhere && !(x.signal.libraryIds ?? []).some((id) => id === row.id && id.includes('/'))) return { ...at, question: { text: `The ID ${row.id} is that of ${x.signal.name} in this project. The name and the place are others.`, options: [option(x), asNew, out] } };
      // A number alone may only count the rows of the sheet.
      if (!ids.length && elsewhere && /^\d+$/.test(row.id)) return { ...at, question: { text: `Number ${row.id} was ${x.signal.name} in the workbook before. The name and the place are others.`, options: [option(x), asNew, out] } };
      return { ...at, held: x, how: ids.length ? 'id' : 'before', ...(named.includes(x) ? {} : { instead: [option(x), asNew, out] }) };
    }
    const was = row.id ? recorded.get(row.id) ?? [] : [];
    const agree = named.filter((h) => was.includes(h));
    if (agree.length === 1) named = agree;
    else if (!agree.length && was.length && was.length <= TOO_MANY && !(/^\d+$/.test(row.id) && was.every((h) => listedByName.has(h.key)))) {
      const here = narrow(was);
      const [x] = here;
      const label = earlier.from.get(x.key)!.label;
      if (named.length) return { ...at, question: { text: `The ID ${row.id} was that of ${x.signal.name} in revision ${label}, and the name is that of ${named[0].signal.name}.`, options: [...all([...here, ...named]), asNew, out] } };
      const there = here.length === 1 && placed(x, address, cells);
      return { ...at, question: { text: `The ID ${row.id} was that of ${x.signal.name} in revision ${label}. The name is another${there ? '' : ', and so is the place'}. Is it the same signal?`, options: [...here.map((h) => ({ value: h.key, label: `Yes, ${h.called} is now ${row.name}${here.length > 1 ? `, ${placeText(h)}` : ''}` })), { value: NEW, label: 'No, it is a new signal' }, out], ...(there ? { rename: x.key } : {}) } };
    }
    if (named.length === 1) {
      const [x] = named;
      if (address && address !== x.address) {
        const had = idWas.get(x.key);
        if (row.id && had !== undefined && had !== row.id) return { ...at, question: { text: `${x.signal.name} had the ID ${had} in the workbook before, and another ${noun}. This row has the ID ${row.id}.`, options: [option(x), out] } };
        if (plainName(x.called) !== plainName(row.name)) return { ...at, question: { text: `The supplier calls ${x.signal.name} “${x.called}”, and it has another ${noun}.`, options: [option(x), out] } };
      }
      return { ...at, held: x, how: 'name' };
    }
    if (named.length > 1) { const one = new Set(named.map((h) => h.signal.id)).size === 1; return { ...at, question: { text: one ? `${row.name} is at ${named.length} places of this port.` : `${row.name} is the name of ${named.length} signals here, in the project or with the supplier.`, options: [...all(named), ...(one ? [] : [asNew]), out] } }; }
    const there = (places.get(address) ?? []).filter((h) => placed(h, address, cells));
    const mine = there.filter((h) => h.source === undefined || h.source === bitsOf(cells.sdi ?? ''));
    const here = mine.length ? mine : there;
    if (here.length) return { ...at, question: { text: `${here[0].signal.name} is at the same ${noun} and bits. Is it renamed?`, options: [...here.map((h) => ({ value: h.key, label: `Yes, ${h.called} is now ${row.name}` })), { value: NEW, label: 'No, it is a new signal' }, out], ...(here.length === 1 ? { rename: here[0].key } : {}) } };
    return at;
  });
  // A signal that the project has by now is compared, whatever was said of the row before.
  const found = matched.map((f): Found => { const left = f.held ? undefined : leftOut(f.row, f.first); return left ? { ...f, left } : f; });

  // Rows that lead to one signal, or to one new name: they count once where they say the same, and otherwise a person says which.
  const text = (f: Found) => JSON.stringify([plainName(f.row.name), f.row.id, f.row.order, f.first.cells, f.first.doubts, f.row.doc]);
  const together = new Map<string, Found[]>();
  for (const f of found) {
    if (f.question || f.left) continue;
    const key = f.held?.key ?? `name ${plainName(f.row.name)}`;
    together.set(key, [...(together.get(key) ?? []), f]);
  }
  for (const each of together.values()) {
    if (each.length < 2) continue;
    // One of several rows about a signal that was left out before stays out.
    const before = new Map(each.flatMap((f) => { const left = leftOut(f.row, f.first); return left ? [[f, left] as const] : []; }));
    const all = before.size < each.length ? each.filter((f) => { f.left = before.get(f); return !f.left; }) : each;
    if (all.length < 2) continue;
    const differ = new Set(all.map(text)).size > 1;
    all.forEach((f, i) => {
      if (!differ) { if (i) f.repeat = all[0].row.n; return; }
      const others = all.filter((x) => x !== f).map((x) => x.row.n);
      f.question = { text: `${plural(others.length, 'row')} ${others.length === 1 ? 'is' : 'are'} about the same signal and ${others.length === 1 ? 'says' : 'say'} something else: row ${others.slice(0, 5).join(', ')}.`, options: [...(f.held ? [{ value: f.held.key, label: 'Take this row' }] : [{ value: NEW, label: 'Take this row' }]), out] };
      f.held = undefined;
      f.how = undefined;
    });
  }

  // The answers. One signal is taken by one row.
  const taken = new Map<string, number>();
  const settled = found.map((f) => {
    const answer = decided.answers[f.row.key];
    if (f.repeat !== undefined) return { f, state: 'repeat' as const };
    if (answer === OUT || (answer === undefined && f.left)) return { f, state: 'out' as const, held: f.held };
    const said = answer === NEW ? undefined : heldBy.get(answer ?? '');
    if (answer !== undefined && (answer === NEW || said)) return { f, held: said, how: said ? 'person' as const : undefined };
    if (f.question) return { f, state: 'open' as const };
    return { f, held: f.held, how: f.how };
  });
  for (const x of settled) if (x.held && x.state === undefined) taken.set(x.held.key, (taken.get(x.held.key) ?? 0) + 1);

  // What nobody has claimed. A row that is new can be one of these, under another name and at another place.
  const listed = new Set(settled.flatMap((x) => x.held?.key ?? []));
  const waiting = new Set(settled.filter((x) => x.state === 'open').flatMap((x) => x.f.question!.options.map((o) => o.value)));
  const left = held.filter((h) => !listed.has(h.key));
  const alike = new Map<string, Held[]>();
  for (const h of left) for (const t of new Set([...tokens(h.signal.name), ...tokens(h.called)])) alike.set(t, [...(alike.get(t) ?? []), h]);
  const maybe = (f: Found): Option[] => {
    const score = new Map<Held, number>();
    for (const h of places.get(f.address) ?? []) if (!listed.has(h.key)) score.set(h, 10);
    // A word that many names have says nothing.
    for (const t of tokens(f.row.name)) { const hs = alike.get(t) ?? []; if (hs.length <= 40) for (const h of hs) score.set(h, (score.get(h) ?? 0) + 1); }
    return [...score].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([h]) => option(h));
  };

  const byPlain = new Map<string, Signal>();
  for (const s of p.signals) if (!s.retiredBy) byPlain.set(plainName(s.name), s);

  const results = settled.map(({ f, state, held: h, how }): RowResult => {
    const base = { row: f.row, differences: [], read: f.first, ...(f.question ? { question: f.question } : f.instead ? { instead: f.instead } : {}) };
    if (state === 'out') {
      const said = decided.out[f.row.key];
      const reason = said ?? f.left?.reason ?? '';
      const needed = !h && (!f.question || f.question.options.some((o) => o.value === NEW));
      return { ...base, state: needed && !reason.trim() ? 'open' : 'out', left: { reason, needed, ...(f.left && said === undefined ? { earlier: f.left.label } : {}) }, ...(h ? { held: h } : {}) };
    }
    if (state) return { ...base, state, ...(h ? { held: h } : {}) };
    if (!h) {
      const uses = byPlain.get(plainName(f.row.name));
      const read = uses ? f.row.read(uses) : f.first;
      const type = uses?.type;
      const cells = whole(read.cells, words, type ? isNumeric(type) : !read.cells.last);
      if (f.row.order === 'big') return { ...base, state: 'open', read, question: { text: 'A new signal with the highest byte first (Motorola) is entered with Add frame.', options: [out] } };
      const said = decided.answers[f.row.key] === NEW;
      return { ...base, state: said ? 'new' : 'open', ...(said ? {} : { fresh: true as const }), read: { ...read, cells }, ...(uses ? { uses } : {}), ...(!f.question && !f.instead ? { maybe: maybe(f) } : {}) };
    }
    if (taken.get(h.key)! > 1) {
      const others = settled.filter((x) => x.held === h && x.state === undefined && x.f !== f).map((x) => x.f.row.n);
      const options = f.question?.options ?? [option(h), out];
      return { ...base, state: 'open', held: h, question: { text: `Row ${others.slice(0, 5).join(', ')} is taken for ${h.signal.name} too. Only one can be.`, options: options.some((o) => o.value === OUT) ? options : [...options, out] } };
    }
    const was = earlier.from.get(h.key);
    const read = f.row.read(h.signal);
    const cells = whole(read.cells, words, isNumeric(h.signal.type));
    if (f.row.order && f.row.order !== (h.big ? 'big' : 'little')) return { ...base, state: 'open', held: h, how, read, question: { text: `The file has another byte order than the frame of ${h.signal.name}. Change that in the form of the frame first.`, options: [out] } };
    if (read.doubts.row) return { ...base, state: 'open', held: h, how, read, question: { text: read.doubts.row, options: [out] } };
    // Some suppliers count the sign among the data bits. Then the length says one bit more than the word has.
    const doubts = { ...read.doubts };
    if (words && isNumeric(h.signal.type) && read.cells.first === undefined && cells.first !== undefined && Number(h.cells.first) === Number(cells.first) + 1) doubts.first ??= `${read.cells.width} data bits begin at bit ${cells.first}. If the table counts the sign, they begin at bit ${h.cells.first}, as in the project: keep that. If not, give the first bit in the file.`;
    const differences = differencesOf(h, f.row, { ...read, doubts, cells }, decided, addressOf, how === 'person');
    const has = (is: Difference['is']) => differences.some((x) => x.is === is);
    return { ...base, held: h, how, ...(was ? { was } : {}), read: { ...read, cells }, differences, state: has('open') ? 'open' : has('take') ? 'changed' : has('keep') ? 'kept' : 'same' };
  });

  const missing = held.filter((h) => !listed.has(h.key) && !waiting.has(h.key));
  const gone = decided.scope !== 'full' ? [] : missing.map((h): Gone => {
    const said = decided.gone[h.key];
    const reason = h.deviations.find((x) => x.startsWith(NOT_LISTED))?.slice(NOT_LISTED.length);
    const was = earlier.from.get(h.key);
    const base = { held: h, ...(was ? { was } : {}) };
    if (!said) return reason !== undefined ? { ...base, is: 'keep', reason, earlier: true } : { ...base, is: 'open' };
    return said.how === 'remove' ? { ...base, is: 'remove' } : { ...base, is: said.reason.trim() ? 'keep' : 'open', reason: said.reason };
  });
  const open = results.filter((x) => x.state === 'open').length + gone.filter((x) => x.is === 'open').length;
  return {
    rows: results, gone, unlisted: decided.scope === 'partial' ? missing.length : 0, open,
    differs: results.some((x) => x.state === 'new' || (x.state === 'out' && !x.left!.earlier && !!x.left!.reason.trim()) || x.differences.some((y) => y.is === 'take' || (y.is === 'keep' && !y.earlier))) || gone.some((x) => x.is === 'remove' || (x.is === 'keep' && !x.earlier)),
  };
}

/** `named`: a person said which signal the row is, so the name in the sheet is settled with it. */
function differencesOf(h: Held, row: FileRow, read: ReadRow, decided: Decisions, addressOf: (x: string) => string, named: boolean): Difference[] {
  const out: Difference[] = [];
  const stated = new Set<Field>();
  const add = (field: Field, before: string, after: string, cannot?: string) => {
    const said = decided.keep[differenceKey(h.key, field)];
    const was = h.deviations.find((x) => x.startsWith(keptAs(FIELD[field], after, before)));
    const common = { field, before, after, ...(cannot ? { cannot } : {}) };
    if (typeof said === 'string') out.push({ ...common, is: said.trim() ? 'keep' : 'open', reason: said });
    else if (was && said === undefined) out.push({ ...common, is: 'keep', reason: was.slice(keptAs(FIELD[field], after, before).length), earlier: true });
    else out.push({ ...common, is: !cannot && (said === null || (named && field === 'name')) ? 'take' : 'open' });
  };
  const name = plainName(row.name);
  if (name) {
    stated.add('name');
    if (name !== plainName(h.called) && name !== plainName(h.signal.name)) add('name', h.called.replace(/^\[|\]$/g, ''), row.name.trim());
  }
  if (read.unit) { stated.add('unit'); add('unit', h.signal.unit ?? '', read.unit, 'The unit belongs to the signal, and no figure is converted. Keep it, or define another signal for it.'); }
  for (const c of COLUMNS) {
    const file = read.cells[c];
    const doubt = read.doubts[c];
    // A scale or an offset in another unit cannot be compared.
    if ((file === undefined && !doubt) || ((c === 'scale' || c === 'offset') && read.unit)) continue;
    stated.add(c);
    if (doubt) add(c, h.cells[c] ?? '', file ?? '', doubt);
    else if (!same(c, h.cells[c] ?? '', file!, addressOf)) add(c, h.cells[c] ?? '', file!);
  }
  if (inNote(row.doc)) { stated.add('doc'); if (inNote(row.doc) !== h.doc) add('doc', h.doc, inNote(row.doc)); }
  // A sentence that is not true any more goes: the supplier now states what the project has, or lists the signal again.
  for (const x of h.deviations) {
    const about = (Object.keys(FIELD) as Field[]).find((f) => stated.has(f) && x.startsWith(`Supplier states ${FIELD[f]} `));
    const holds = out.some((y) => y.earlier && x.startsWith(keptAs(FIELD[y.field], y.after, y.before)));
    if (!holds && (about || x.startsWith(NOT_LISTED))) out.push({ field: 'deviation', before: x, after: '', is: 'take' });
  }
  return out;
}

/** The points of the supplier in the note of a field, as the draft has them. */
export function pointsAfter(h: Held, differences: Difference[], gone?: Gone): string[] {
  const doc = differences.find((x) => x.field === 'doc' && x.is === 'take');
  const dropped = new Set(differences.filter((x) => x.field === 'deviation').map((x) => x.before));
  const kept = differences.filter((x) => x.is === 'keep' && !x.earlier && x.reason).map((x) => keptAs(FIELD[x.field], x.after, x.before) + inNote(x.reason!));
  return [...(doc ? docPart(doc.after) : docPart(h.doc)), ...h.deviations.filter((x) => !dropped.has(x)), ...kept, ...(gone?.is === 'keep' && !gone.earlier ? [NOT_LISTED + inNote(gone.reason!)] : [])];
}

/** Whether the draft says something new of the signal, beside its place in the frame. */
export const saysMore = (x: Difference): boolean => (x.is === 'take' && ['name', 'doc', 'deviation'].includes(x.field)) || (x.is === 'keep' && !x.earlier);
