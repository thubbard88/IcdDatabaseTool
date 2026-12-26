import type { Project } from '../../model/types';
import { editRecords } from '../editRecords';
import { edit } from '../instances/edit';
import type { InstanceDesign, NewId } from '../instances/types';
import { recordsBehind } from '../../../storage/records';
import { idSource, usedIds, type NumberedKind } from '../usedIds';
import { same } from '../diff';
import type { PreviewConflict, PreviewNote, PreviewRow, RowState } from '../guided/importPreview';
import { list, plural } from '../routing';
import { plainName } from '../newSignal';
import { conversion, sameUnit } from '../units';
import { readable } from './cells';
import { IN_ITS_UNIT, sheetOf, type Column, type Ref, type SheetKey } from './columns';
import type { FileRow } from './mapping';
import { at, put } from './rows';

/** What a person decided about a file, by the key of the conflict or the row. */
export interface Choices {
  answers: Record<string, string>;
  /** Rows to leave out. */
  without: string[];
}

type Obj = Record<string, unknown>;
type Detail = PreviewRow['details'][number];

/** A row, with what other rows said about the same record put into it. */
export interface Rec extends FileRow { details: Detail[] }

/** The records of one kind while the rows of its sheet are gone through. */
export interface Table<T> {
  all: Map<string, T>;
  /** By name, those in use. */
  named: Map<string, string[]>;
}

export const ROWS_LEFT_OUT = 'Rows that are left out';
export const UNREAD = 'Cells that could not be read';
export const KEPT = 'Cells that an import does not change';
const NOUN: Record<Ref, string> = { subsystem: 'subsystem', signal: 'signal', message: 'message', type: 'LRU type', bus: 'bus', lru: 'LRU', transmission: 'transmission', frame: 'frame', channel: 'analog channel',
  definition: 'message definition', revision: 'revision of a message definition', encoding: 'encoding', sharedFrame: 'frame of a message definition', interface: 'interface', interfaceRevision: 'revision of an interface', output: 'interface output', input: 'interface input',
};
const KIND: Partial<Record<Ref, NumberedKind>> = { signal: 'signals', message: 'messages', type: 'deviceTypes', bus: 'buses', lru: 'devices', transmission: 'realizations', definition: 'definitions', interface: 'interfaces' };
const FORM: Partial<Record<Ref, RegExp>> = { signal: /^ICD-SIG-\d{1,9}$/, message: /^ICD-MSG-\d{1,9}$/, type: /^ICD-LRU-\d{1,9}$/, bus: /^ICD-BUS-\d{1,9}$/, lru: /^ICD-DEV-\d{1,9}$/, transmission: /^ICD-PHY-\d{1,9}$/, definition: /^ICD-DEF-\d{1,9}$/, interface: /^ICD-IFC-\d{1,9}$/ };
/** Whether a text is an ID of the form that the project gives to such a record. */
export const formed = (ref: Ref, text: string | undefined): text is string => text !== undefined && !!FORM[ref]?.test(text);

/**
 * Goes through the rows of a file, sheet by sheet, and works out the project as it would be. Each sheet is read against
 * what the ones before it made, so a frame can be on a bus of the same file. The project itself is never changed.
 */
export class Planner {
  /** The project as it would be so far. */
  q: Project;
  readonly rows: PreviewRow[] = [];
  readonly conflicts: PreviewConflict[] = [];
  readonly notes: PreviewNote[] = [];
  private readonly refused = new Map<string, Set<string>>();
  /** New revisions that come in as released, and by whom the file says. */
  readonly released: { name: string; by: string }[] = [];
  readonly kept: string[] = [];
  /** Why an edit of the records was refused. There should be none, as with the faults of a plan. */
  readonly faults: string[] = [];
  /** What can only be put in once it is known who sends and receives. */
  /** Which source took the place of another, by message and receiver. */
  readonly instead = new Map<string, string>();
  /** The row that makes an LRU a receiver, by message and receiver. */
  readonly joining = new Map<string, Rec>();
  readonly later = { outputs: new Map<string, string | undefined>(), inputs: new Map<string, { messageId: string; device: string; input: string | undefined }>() };
  /** Every ID the project ever had, and those the file gives. */
  readonly used: Set<string>;
  private readonly claimed = new Set<string>();
  private readonly without: Set<string>;
  private readonly sources = new Map<NumberedKind, () => string>();
  /** What the file calls something, and what it is in the project. */
  private readonly alias = new Map<string, string>();
  private readonly found = new Map<Ref, { of: unknown; ids: Map<string, string>; names: Map<string, string[]> }>();
  private readonly sheets = new Map<SheetKey, FileRow[]>();

  constructor(readonly base: Project, rows: FileRow[], private readonly choices: Choices) {
    this.q = base;
    this.used = usedIds(base);
    this.without = new Set(choices.without);
    for (const r of rows) {
      const so = this.sheets.get(r.sheet);
      if (so) so.push(r); else this.sheets.set(r.sheet, [r]);
      for (const got of r.cells.values()) if ('value' in got && typeof got.value === 'string' && /^ICD-[A-Z]{3}-\d/.test(got.value)) this.claimed.add(got.value);
    }
  }

  has(sheet: SheetKey) { return this.sheets.has(sheet); }
  /** The rows of a sheet as they are, only to look at. */
  all(sheet: SheetKey): FileRow[] { return (this.sheets.get(sheet) ?? []).filter((r) => !this.without.has(r.key)); }

  // ------------------------------------------------------------------ cells

  text(r: FileRow, key: string): string | undefined {
    const got = r.cells.get(key);
    return got && 'value' in got && typeof got.value === 'string' ? got.value : undefined;
  }
  value<T>(r: FileRow, key: string): T | undefined {
    const got = r.cells.get(key);
    return got && 'value' in got ? (got.value as T) : undefined;
  }

  /** Values that say which record is meant and cannot be read. Without them nothing of the row can be used. */
  private lost(r: FileRow): string[] {
    const { columns, own } = sheetOf(r.sheet);
    return columns.flatMap((c) => {
      const got = r.cells.get(c.key);
      if (got && 'bad' in got && own.includes(c.key)) { this.unread(r, c, got.text, got.bad, 'The row is left out.'); return [c.heading]; }
      return [];
    });
  }
  /**
   * Figures of a row that are in the unit of its signal. One that the file has in another unit is not taken, as nothing is
   * converted, and one with that very unit after it is read.
   */
  inUnit(r: Rec, unit: string | undefined): Rec {
    if (!unit) return r;
    const cells = new Map(r.cells);
    for (const c of sheetOf(r.sheet).columns) {
      const got = r.cells.get(c.key);
      if (!got || 'none' in got || !IN_ITS_UNIT.has(c.key)) continue;
      const figure = 'bad' in got ? got.figure : undefined;
      if (figure && sameUnit(figure.unit, unit) && (c.min === undefined || figure.n > c.min || (figure.n === c.min && !c.above))) cells.set(c.key, { value: figure.n, text: got.text });
      const said = r.headed?.get(c.key);
      if (said && otherUnit(said, unit)) cells.set(c.key, { bad: `its heading says ${said}, and the signal is in ${unit}`, text: got.text });
    }
    return { ...r, cells };
  }
  unread(r: FileRow, c: Column, text: string, why: string, then: string) { this.refuse(r, c, UNREAD, `“${text.length > 60 ? `${text.slice(0, 59)}…` : text}”: ${why}. ${then}`); }
  /** A cell that says something, and the project does not take it. Told among the notes and on its row. */
  refuse(r: FileRow, c: Column, what: string, text: string) {
    this.notes.push({ what, place: `${r.place}, ${c.heading}`, text });
    const so = this.refused.get(r.key);
    const line = `${c.heading}: ${text}`;
    if (!so) this.refused.set(r.key, new Set([line])); else so.add(line);
  }
  /** The rows, each with its cells that are not taken. */
  told(): PreviewRow[] {
    if (!this.refused.size) return this.rows;
    return this.rows.map((r) => {
      const cells = this.refused.get(r.key);
      return !cells || r.state === 'out' ? r : { ...r, refused: cells.size, details: [...[...cells].map((text) => ({ text })), ...r.details] };
    });
  }

  // ------------------------------------------------------------------ rows

  tell(r: Rec, state: RowState, name: string, id?: string, why?: string) {
    this.rows.push({ key: r.key, kind: sheetOf(r.sheet).name, name: name || 'No name', ...(id ? { id } : {}), place: r.place, state, details: why ? [{ text: why }, ...r.details] : r.details });
  }
  out(r: Rec, name: string, why: string, id?: string) {
    this.tell(r, 'out', name, id, why);
    if (!this.without.has(r.key)) this.notes.push({ what: ROWS_LEFT_OUT, place: r.place, text: `${name || 'No name'}: ${why}` });
  }

  ask(r: Rec, kind: string, text: string, options: PreviewConflict['options']): string | undefined {
    const key = `${kind}:${r.key}`;
    const choice = options.find((o) => o.value === this.choices.answers[key])?.value;
    this.conflicts.push({ key, kind, place: r.place, text, options, ...(choice ? { choice } : {}) });
    return choice;
  }
  /** Tells of a row that waits for an answer, or that the answer left out. */
  waiting(r: Rec, choice: string | undefined, name: string, id?: string) {
    if (choice) this.tell(r, 'out', name, id, 'Left out, as decided.');
    else this.tell(r, 'conflict', name, id, 'Waits for your answer, under Conflicts to decide.');
  }

  /**
   * The rows of a sheet, one for each record. Rows that say the same about a record count as one. Where they disagree a
   * person says which one holds.
   */
  recs(sheet: SheetKey, keyOf: (r: FileRow) => string | undefined): Rec[] {
    const byKey = new Map<string, FileRow[]>();
    const out: Rec[] = [];
    for (const r of this.sheets.get(sheet) ?? []) {
      const rec: Rec = { ...r, details: [] };
      if (this.without.has(r.key)) { this.out(rec, this.nameIn(r), 'Left out by you.'); continue; }
      const lost = this.lost(r);
      if (lost.length) { this.out(rec, this.nameIn(r), `${list(lost)} cannot be read.`); continue; }
      const key = keyOf(r);
      if (key === undefined) { out.push(rec); continue; }
      const so = byKey.get(key);
      if (so) { so.push(r); continue; }
      byKey.set(key, [r]);
      out.push(rec);
    }
    return out.flatMap((rec): Rec[] => {
      const twins = byKey.get(keyOf(rec) ?? '');
      if (!twins || twins.length < 2 || twins[0].key !== rec.key) return [rec];
      const cells = new Map(rec.cells);
      const differ = new Set<string>();
      for (const t of twins.slice(1)) for (const [k, got] of t.cells) { const was = cells.get(k); if (!was) cells.set(k, got); else if (!same(plainGot(was), plainGot(got))) differ.add(k); }
      const others = twins.slice(1).map((t) => t.place);
      if (!differ.size) return [{ ...rec, cells, empty: rec.empty.filter((k) => !cells.has(k)), details: [{ text: `Said again in ${list(others.length > 3 ? [...others.slice(0, 3), plural(others.length - 3, 'more row', 'more rows')] : others)}.` }] }];
      const headings = sheetOf(sheet).columns.filter((c) => differ.has(c.key)).map((c) => c.heading);
      const choice = this.ask(rec, 'twice', `${this.nameIn(rec)} is in ${plural(twins.length, 'row')} that differ in ${list(headings)}`, [...twins.map((t) => ({ value: t.key, label: `Take ${t.place}` })), { value: 'omit', label: 'Leave all of them out' }]);
      const mine = twins.find((t) => t.key === choice);
      if (!mine) { this.waiting(rec, choice, this.nameIn(rec)); return []; }
      return [{ ...mine, key: rec.key, details: [{ text: `Taken from ${mine.place}, as decided.` }] }];
    });
  }
  /** Who sends a message, to tell it from others with its name. */
  sender(id: string): string { const from = Object.entries(this.q.roles[id] ?? {}).filter(([, x]) => x === 'P').map(([d]) => d); return from.length ? `, from ${list(from)}` : ''; }
  /** What to call a row before it is known what it is about. */
  nameIn(r: FileRow): string {
    const { own, columns } = sheetOf(r.sheet);
    const shown = (k: string) => { const got = r.cells.get(k); return got && !('none' in got) ? got.text.trim() : ''; };
    // A revision by its name, where the file has it beside the ID.
    const revision = own.includes('revision') && shown('revisionName');
    if (revision) return [revision, ...own.filter((k) => k !== 'revision' && k !== 'id' && (!/Id$/.test(k) || !shown(k.slice(0, -2)))).map(shown)].filter(Boolean).join(' ');
    if (own.includes('name') && own.includes('id')) return shown('name') || shown('id');
    return own.filter((k) => !/Id$/.test(k) || !shown(k.slice(0, -2))).map(shown).filter(Boolean).join(' ') || columns.map((c) => shown(c.key)).find(Boolean) || '';
  }

  // ------------------------------------------------------------------ references

  private index(ref: Ref) {
    const { q } = this;
    const shared = SHARED.has(ref) ? q.records ?? recordsBehind(q) : undefined;
    const of = shared ? (q.records ?? q) : { subsystem: q.subsystems, signal: q.signals, message: q.messages, type: q.deviceTypes, bus: q.buses, lru: q.devices, transmission: q.realizations, frame: q.realizations, channel: q.realizations }[ref as Exclude<Ref, SharedRef>];
    const so = this.found.get(ref);
    if (so && so.of === of) return so;
    const xs: { ids: (string | undefined)[]; name?: string; is: string }[] =
      shared ? sharedOf(shared, ref as SharedRef) : ref === 'lru' ? q.devices.map((d) => ({ ids: [d.uid], name: d.id, is: d.id })) : ref === 'bus' ? q.buses.map((b) => ({ ids: [b.id], name: b.name, is: b.name }))
        : ref === 'signal' ? q.signals.map((s) => ({ ids: [s.id], name: s.retiredBy ? undefined : s.name, is: s.id }))
          : ref === 'frame' ? q.realizations.flatMap((r) => r.frames.map((f) => ({ ids: [f.id], is: f.id }))) : ref === 'channel' ? q.realizations.flatMap((r) => (r.channels ?? []).map((c) => ({ ids: [c.id], is: c.id })))
            : ((of ?? []) as { id: string; name?: string }[]).map((x) => ({ ids: [x.id], name: x.name, is: x.id }));
    const next = { of, ids: new Map<string, string>(), names: new Map<string, string[]>() };
    for (const x of xs) {
      for (const id of x.ids) if (id) next.ids.set(id, x.is);
      if (x.name !== undefined) { const k = plainName(x.name); next.names.set(k, [...(next.names.get(k) ?? []), x.is]); }
    }
    this.found.set(ref, next);
    return next;
  }

  /** One edit of the records behind the project. A released revision that it would change refuses it, whoever asks. */
  change(work: (d: InstanceDesign, newId: NewId) => void) {
    const { project, result } = editRecords(this.q, (d, newId) => edit(d, (next) => work(next, newId)));
    this.faults.push(...result.problems);
    this.q = project;
  }

  /** What the file calls `text` is `is` in the project. */
  call(ref: Ref, text: string | undefined, is: string) { if (text) this.alias.set(`${ref}:${plainName(text)}`, is); }

  /** The record a text names, by ID or by name, as other records refer to it. */
  find(ref: Ref, text: string): { is: string } | { problem: string } {
    const { ids, names } = this.index(ref);
    const known = this.alias.get(`${ref}:${plainName(text)}`);
    if (known !== undefined) return { is: known };
    const id = ids.get(text);
    if (id !== undefined) return { is: id };
    const hits = names.get(plainName(text)) ?? [];
    if (hits.length === 1) return { is: hits[0] };
    return { problem: hits.length ? `More than one ${NOUN[ref]} is called ${text} (${list(hits)}). Give the ID.` : `There is no ${NOUN[ref]} ${text} in the project, or its row in the file is left out or waits for a decision.` };
  }

  /** A record given by ID, by name or by both. The two have to agree. */
  pick(r: FileRow, ref: Ref, idKey: string, nameKey: string): { is: string } | { problem: string } | undefined {
    const [id, name] = [this.text(r, idKey), this.text(r, nameKey)];
    if (id === undefined) return name === undefined ? undefined : this.find(ref, name);
    const byId = this.find(ref, id);
    if ('problem' in byId || name === undefined) return byId;
    const byName = this.find(ref, name);
    // A name the project no longer has says nothing against the ID.
    if ('problem' in byName || byName.is === byId.is) return byId;
    return { problem: `${id} is not the ${NOUN[ref]} called ${name}. Correct one of them.` };
  }

  // ------------------------------------------------------------------ new IDs

  fresh(ref: Ref): string {
    const kind = KIND[ref]!;
    let next = this.sources.get(kind);
    if (!next) this.sources.set(kind, next = idSource(this.base, kind));
    let id: string;
    do id = next(); while (this.used.has(id) || this.claimed.has(id));
    this.used.add(id);
    return id;
  }
  /** The first free ID made by `form` from a number counted from 1. */
  counted(form: (n: number) => string): string {
    let n = 1;
    while (this.used.has(form(n)) || this.claimed.has(form(n))) n++;
    this.used.add(form(n));
    return form(n);
  }

  table<T extends object>(xs: readonly T[], idOf: (x: T) => string, nameOf: (x: T) => string | undefined): Table<T> {
    const t: Table<T> = { all: new Map(), named: new Map() };
    for (const x of xs) this.enter(t, idOf(x), nameOf(x), x);
    return t;
  }
  enter<T>(t: Table<T>, id: string, name: string | undefined, x: T) {
    t.all.set(id, x);
    if (name === undefined) return;
    const k = plainName(name);
    const so = t.named.get(k);
    if (!so) t.named.set(k, [id]); else if (!so.includes(id)) so.push(id);
  }

  /** Which record a row is about: one that is there, or a new one under an ID that nothing ever had. Undefined when that is open or it is left out, which has then been told. With `beside`, others can have the name as well. */
  identify<T>(r: Rec, ref: Ref, t: Table<T>, beside = false): { id: string; was?: T } | undefined {
    const [given, name] = [this.text(r, 'id'), this.text(r, 'name')];
    const shown = this.nameIn(r);
    if (given && t.all.has(given)) return { id: given, was: t.all.get(given) };
    const mine = given !== undefined && !!FORM[ref]?.test(given);
    const twins = name === undefined || r.cells.has('retiredBy') ? [] : t.named.get(plainName(name)) ?? [];
    const use = twins.map((id) => ({ value: id, label: `It is ${id} of the project${ref === 'message' && twins.length > 1 ? this.sender(id) : ''}` }));
    const omit = { value: 'omit', label: 'Leave it out' };
    const made = (id: string) => { this.call(ref, given, id); return { id }; };
    const old = (id: string) => { this.call(ref, given, id); return { id, was: t.all.get(id) }; };
    if (mine && twins.length) {
      const choice = this.ask(r, 'other', `${shown} is ${given} in the file, and the project has ${list(twins)} with this name`, [...use, ...(beside && !this.used.has(given!) ? [{ value: 'beside', label: 'Add it as another message with this name' }] : []), omit]);
      if (choice === 'beside') { this.used.add(given!); return { id: given! }; }
      if (choice && choice !== 'omit') return old(choice);
      this.waiting(r, choice, shown, given);
      return undefined;
    }
    if (twins.length === 1) { r.details.push({ text: `Matched by name to ${twins[0]}.${given ? ` ${given} is used inside the file only.` : ''}` }); return old(twins[0]); }
    if (twins.length > 1) {
      const choice = this.ask(r, 'several', `${shown} can be any of ${list(twins)}`, [...use, omit]);
      if (choice && choice !== 'omit') return old(choice);
      this.waiting(r, choice, shown);
      return undefined;
    }
    if (mine && !this.used.has(given!)) { this.used.add(given!); return { id: given! }; }
    if (mine) {
      const choice = this.ask(r, 'gone', `${given} was in the project before and is gone, so ${shown} cannot have this ID again`, [{ value: 'new', label: 'Add it with a new ID' }, omit]);
      if (choice === 'new') return made(this.fresh(ref));
      this.waiting(r, choice, shown, given);
      return undefined;
    }
    // A subsystem can keep its ID, which is told where that is known.
    if (given && ref !== 'subsystem') r.details.push({ text: `${given} is not an ID of this project. It is used inside the file only.` });
    return made(FORM[ref] ? this.fresh(ref) : '');
  }

  // ------------------------------------------------------------------ values

  /**
   * The record with what the row says put into it. Told are the values that change; `missing` are those that a new one
   * cannot do without: none when nothing is needed, as of values that are otherwise those of a definition. What says nothing or cannot be read leaves the value as it is.
   */
  fill<T extends object>(r: Rec, was: T | undefined, start: T, only: (c: Column) => boolean = () => true, needs = true): { next: T; changed: boolean; missing: string[] } {
    let next = start;
    let changed = false;
    const missing: string[] = [];
    for (const c of sheetOf(r.sheet).columns) {
      if (c.path === undefined || !only(c)) continue;
      const got = r.cells.get(c.key);
      const before = at(was, c.path);
      const has = before !== undefined && before !== '' && !(Array.isArray(before) && !before.length);
      const needed = needs && c.needed;
      if (!got) {
        if (!was && needed) missing.push(c.heading);
        else if (has && !c.since && r.empty.includes(c.key)) r.details.push({ text: `${c.heading} is empty in the file and stays ${short(readable(c, before))}.` });
        continue;
      }
      const stays = was && has ? `It stays ${short(readable(c, before))}.` : 'It is not set.';
      if ('bad' in got) { this.unread(r, c, got.text, got.bad, stays); if (!was && needed) missing.push(c.heading); continue; }
      if ('none' in got) {
        if (needed) { this.unread(r, c, got.text, 'it is needed', stays); if (!was) missing.push(c.heading); continue; }
        if (has) { r.details.push({ text: `${c.heading}: ${short(readable(c, before))} → nothing` }); next = put(next, c.path, undefined); changed = true; }
        continue;
      }
      let { value } = got as { value: unknown };
      if (c.ref) {
        const hits = (Array.isArray(value) ? (value as string[]) : [value as string]).map((x) => this.find(c.ref!, x));
        const bad = hits.find((x) => 'problem' in x);
        if (bad && 'problem' in bad) { this.unread(r, c, got.text, bad.problem.replace(/\.$/, ''), stays); if (!was && needed) missing.push(c.heading); continue; }
        const is = hits.map((x) => (x as { is: string }).is);
        value = Array.isArray(value) ? is : is[0];
      }
      if (equal(before, value)) continue;
      if (was && c.once) { this.refuse(r, c, KEPT, `An import does not change it. It stays ${short(readable(c, before))}.`); continue; }
      if (was) { r.details.push({ text: `${c.heading}: ${short(readable(c, before))} → ${short(readable(c, value))}` }); changed = true; }
      next = put(next, c.path, value);
    }
    return { next, changed, missing };
  }

  /** The usual end of a row: told as new, changed or the same. False when it is left out because something is missing. */
  close(r: Rec, was: unknown, filled: { changed: boolean; missing: string[] }, name: string, id?: string): boolean {
    if (filled.missing.length) { this.out(r, name, `${list(filled.missing)} ${filled.missing.length === 1 ? 'is' : 'are'} missing, and a new ${sheetOf(r.sheet).row} needs ${filled.missing.length === 1 ? 'it' : 'them'}.`, was ? id : undefined); return false; }
    this.tell(r, !was ? 'new' : filled.changed ? 'changed' : 'same', name, id);
    return true;
  }

  /** Says what the project has and a sheet of the file does not. It stays. */
  stays(sheet: SheetKey, names: string[]) {
    if (this.has(sheet) && names.length) this.kept.push(`${sheetOf(sheet).name}: ${names.length > 20 ? `${names.slice(0, 20).join(', ')} and ${names.length - 20} more` : names.join(', ')}`);
  }
}

type SharedRef = 'definition' | 'revision' | 'encoding' | 'sharedFrame' | 'interface' | 'interfaceRevision' | 'output' | 'input';
const SHARED: ReadonlySet<Ref> = new Set<SharedRef>(['definition', 'revision', 'encoding', 'sharedFrame', 'interface', 'interfaceRevision', 'output', 'input']);
/** The definitions, the interfaces and their parts. A revision goes by its name and label as well. */
function sharedOf(d: Pick<InstanceDesign, 'definitions' | 'interfaces'>, ref: SharedRef): { ids: string[]; name?: string; is: string }[] {
  const [defined, offered] = [d.definitions.flatMap((x) => x.revisions), d.interfaces.flatMap((x) => x.revisions)];
  const ids = (xs: { id: string }[]) => [...new Set(xs.map((x) => x.id))].map((id) => ({ ids: [id], is: id }));
  const revisions = (xs: { id: string; name: string; label: string }[]) => xs.map((r) => ({ ids: [r.id], name: `${r.name} ${r.label}`, is: r.id }));
  switch (ref) {
    case 'definition': return ids(d.definitions);
    case 'interface': return ids(d.interfaces);
    case 'revision': return revisions(defined);
    case 'interfaceRevision': return revisions(offered);
    case 'encoding': return ids(defined.flatMap((r) => r.encodings));
    case 'sharedFrame': return ids(defined.flatMap((r) => r.encodings.flatMap((e) => e.frames)));
    case 'output': return ids(offered.flatMap((r) => r.outputs));
    case 'input': return ids(offered.flatMap((r) => r.inputs));
  }
}

/** Whether both are known and are not the same unit. The number of bits is no figure in any unit. */
const otherUnit = (said: string, unit: string) => { if (/^bits?$/i.test(said)) return !/^bits?$/i.test(unit); const c = conversion(said, unit); return 'problem' in c ? c.problem === 'unit-incompatible' : !sameUnit(said, unit); };
const plainGot = (g: object) => { const { text: _as, ...rest } = g as Obj; return rest; };
const short = (s: string) => (s.length > 80 ? `${s.slice(0, 79)}…` : s);
/** Blanks round a text and the way lines end are no difference. */
const equal = (a: unknown, b: unknown) => same(a, b) || (typeof a === 'string' && typeof b === 'string' && a.replace(/\r\n?/g, '\n').trim() === b.trim()) || ((a === undefined || a === '') && b === '') || (a === undefined && b === false);
export const idKey = (r: FileRow, p: Planner): string | undefined => { const id = p.text(r, 'id'); const name = p.text(r, 'name'); return id ? `#${id}` : name ? plainName(name) : undefined; };
