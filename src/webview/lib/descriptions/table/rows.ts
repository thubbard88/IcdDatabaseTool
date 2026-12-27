import type { Frame, PortType, Project, Signal } from '../../../../core/model/types';
import { frameAddress, layoutSignals } from '../../../../core/frames';
import { editInterface } from '../../../../core/instances/revisions';
import type { Edited, EncodingFrame, InstanceDesign, InterfaceRevision, NewId, Note } from '../../../../core/instances/types';
import { definitionRevision, interfaceRevision } from '../../../../core/instances/values';
import { sizeBnr } from '../../../../core/bnr';
import { emptyForm, isNumeric, plainName, readNumber, type Problems, type SignalForm } from '../../../../core/newSignal';
import { addressNormal } from '../../../../core/protocols';
import { signalById } from '../../../../core/routing';
import { encodingProtocols } from '../../../../core/eligibility';
import { benchBus, enterWord, enumRows, SDI_USUAL, ssmUsual, takesWords, type MessagePick, type Place } from '../entry';
import { enterFrame } from '../frameEntry';
import { takeWaiting } from '../../../../core/descriptions/waiting';

/**
 * Many words or frames on one port at once, one row for each signal. What a row leaves open is proposed, and the rows
 * are judged and made by the rules of the single forms, one after the other, so that the table takes nothing they refuse.
 */

export type Col = 'label' | 'address' | 'sdi' | 'ssm' | 'first' | 'last' | 'start' | 'width' | 'scale' | 'offset' | 'rate' | 'name' | 'type' | 'unit' | 'min' | 'max' | 'values';
export type Cells = Partial<Record<Col, string>>;
/** What is wrong with a pasted cell although it can be read. `row` stands for no cell. */
export type Doubts = Partial<Record<Col | 'row', string>>;

export interface TableRow {
  key: string;
  /** InterfaceOutput.id of the message it goes into. Empty: the new message of the table. */
  output: string;
  /** Signal.id. Empty: a new signal, described by its cells. */
  signalId: string;
  /** `send`: a word or frame for this protocol carries it already, and only the port is missing on the output. */
  kind: 'add' | 'send';
  /** What the other port has. Proposals follow it. */
  from?: Cells;
  /** What was pasted. It stands before any proposal. */
  given?: Cells;
  /** What a person has to settle in what was pasted. Typing in the cell settles it. */
  doubts?: Doubts;
  /** Cells that are empty in a pasted column that has figures elsewhere. They are not proposed. */
  empty?: Col[];
  /** What the pasted table says and the row does not keep. */
  note?: string;
  /** The other port sends it with a sign. */
  signed?: boolean;
}

/** What one frame of the table has in common, shown above it. */
export interface TableSettings { bytes: string; message: MessagePick }

const protocolFrames = (p: Project, d: InstanceDesign, definition: string, encodings: string[], protocol: string): EncodingFrame[] => {
  const m = definitionRevision(d, definition);
  return m ? m.encodings.filter((e) => encodings.includes(e.id) && encodingProtocols(p, m, e).includes(protocol)).flatMap((e) => e.frames) : [];
};

const carries = (f: EncodingFrame, id: string) => (f.signalIds ?? layoutSignals(f.layout)).includes(id);

const codeOf = (f: EncodingFrame, id: string) => {
  const code = f.layout?.fields.find((x) => x.signalId === id)?.code;
  return Array.isArray(code) ? code.find((c) => c.signalId === id) : code;
};

/** What a frame says of one signal, as cells of a port that takes words or frames. */
function cellsOf(f: EncodingFrame, id: string): Cells {
  const field = f.layout?.fields.find((x) => x.signalId === id);
  const code = codeOf(f, id);
  // What is sent as a floating point number has no count, so its scale and width say nothing here.
  if (code?.raw === 'float' || code?.raw === 'double') return f.rateHz ? { rate: String(f.rateHz) } : {};
  return {
    ...(f.rateHz ? { rate: String(f.rateHz) } : {}),
    // A field that states none counts in ones from zero.
    ...(code ? { scale: String(code.scale ?? 1), offset: String(code.offset ?? 0) } : {}),
    ...(f.layout?.unit === 'bit' && field ? { width: String(field.len) } : {}),
  };
}

/** The signals that the description sends on another port and not yet on this one, each once. */
export function fromOtherPorts(p: Project, d: InstanceDesign, r: InterfaceRevision, port: PortType): TableRow[] {
  const rows: TableRow[] = [];
  const seen = new Set<string>();
  for (const o of r.outputs) {
    const m = definitionRevision(d, o.definition);
    if (!m || !o.ports.some((x) => x !== port.id)) continue;
    const here = protocolFrames(p, d, o.definition, o.encodings, port.protocol);
    for (const id of m.signalIds) {
      const s = signalById(p, id);
      const placed = here.some((f) => carries(f, id));
      if (!s || seen.has(id) || (placed && o.ports.includes(port.id))) continue;
      seen.add(id);
      const encoding = m.encodings.find((e) => o.encodings.includes(e.id) && e.frames.some((f) => carries(f, id)));
      const source = encoding?.frames.find((f) => carries(f, id));
      const own = source && cellsOf(source, id);
      // The width in a word leaves out the sign, and that in a frame says nothing of a word.
      if (own && (takesWords(port) || encodingProtocols(p, m, encoding!).some((x) => takesWords({ ...port, protocol: x })))) delete own.width;
      rows.push({ key: id, output: o.id, signalId: id, kind: placed ? 'send' : 'add', ...(own ? { from: own } : {}), ...(s.min === undefined && /^i/.test((source && codeOf(source, id))?.raw ?? '') ? { signed: true } : {}) });
    }
  }
  return rows;
}

/** What is known of the signal of a row, whether it exists or is new. */
interface Known { type: Signal['type']; min?: number; max?: number; resolution?: string; rate?: number; codes: number }
function known(p: Project, row: TableRow, cells: Cells): Known {
  const s = row.signalId ? signalById(p, row.signalId) : undefined;
  if (s) return { type: s.type, min: s.min, max: s.max, resolution: s.resolution, rate: s.rateHz, codes: Math.max(0, ...(s.enumValues ?? []).map((v) => v.value)) };
  return {
    type: typeOfCell(cells.type), min: readNumber(cells.min ?? ''), max: readNumber(cells.max ?? ''),
    codes: Math.max(0, ...enumRows(cells.values ?? '').map((v) => Number(v.value))),
  };
}
export const typeOfCell = (text: string | undefined): Signal['type'] => (text === 'bool' || text === 'enum' || text === 'uint' ? text : 'float');

const bitsFor = (codes: number) => Math.max(1, Math.ceil(Math.log2(codes + 1)));
const positive = (text: string | undefined) => { const n = readNumber(text ?? ''); return n !== undefined && n > 0 ? n : undefined; };

/** The step of one count: what the signal requires, else what the other port sends, else one that fits the range into 18 bits. */
function scaleFor(k: Known, from: Cells | undefined): string {
  if (positive(k.resolution) !== undefined) return k.resolution!.trim();
  if (positive(from?.scale) !== undefined) return from!.scale!;
  const most = Math.max(Math.abs(k.min ?? 0), Math.abs(k.max ?? 0));
  return most > 0 ? String(2 ** Math.ceil(Math.log2(most / (2 ** 18 - 1)))) : '';
}

/** Bits of a number with its sign, if it goes below zero. */
function numberBits(k: Known, scale: number, offset: number): number | undefined {
  if (k.min === undefined || k.max === undefined || !(scale > 0) || !Number.isFinite(k.max - k.min)) return undefined;
  const signed = k.min < 0 && !offset;
  const counts = signed ? Math.max(Math.abs(k.min), Math.abs(k.max)) / scale : (k.max - offset) / scale;
  return Math.max(1, Math.ceil(Math.log2(counts + 1) - 1e-9)) + (signed ? 1 : 0);
}

/** What the two bits usually say. */
const meanings = (usual: string[]): Record<string, string> => Object.fromEntries(usual.map((x) => [x.slice(0, 2), x.slice(5)]));
export const SDI_MEANS = meanings(SDI_USUAL);
export const SSM_MEANS: Record<'number' | 'discrete', Record<string, string>> = { number: meanings(ssmUsual(true)), discrete: meanings(ssmUsual(false)) };
const SDI = SDI_USUAL[0];
const SSM = { number: ssmUsual(true)[0], discrete: ssmUsual(false)[0] };
const FIRST_DATA = 11;

interface Word { bits: [number, number][]; sdi: string; ssm: string }

/** The words that the unit sends through the port already, by label, with the data bits that are taken. */
function wordsHere(p: Project, d: InstanceDesign, place: Place): Map<string, Word> {
  const out = new Map<string, Word>();
  const bus = benchBus(place.port);
  const r = place.revisionId ? interfaceRevision(d, place.revisionId) : undefined;
  for (const o of r?.outputs ?? []) {
    if (!o.ports.includes(place.port.id)) continue;
    for (const f of protocolFrames(p, d, o.definition, o.encodings, place.port.protocol)) {
      const label = frameAddress(bus, f as Frame);
      const said = (tag: string) => /[01]{2}\s*=.*/.exec(f.layout?.fields.find((x) => x.tag === tag)?.detail ?? '')?.[0] ?? '';
      if (label) out.set(label, { bits: (f.layout?.fields ?? []).filter((x) => x.signalId).map((x) => [x.start + 1, x.start + x.len]), sdi: said('SDI'), ssm: said('SSM') });
    }
  }
  return out;
}

/** One ID however it is written. */
const idKey = (text: string | undefined): string => { const x = text?.trim().toLowerCase() ?? ''; return x && Number.isFinite(Number(x)) ? String(Number(x)) : x; };

/** The message, of those that a description sends on this port, that has a frame with each of these IDs. Empty: none has, so they are of a new one. */
export function messageWith(p: Project, d: InstanceDesign, place: Place, outputs: { id: string; definition: string; encodings: string[] }[], ids: string[]): string {
  const bus = benchBus(place.port);
  return outputs.find((o) => {
    const frames = protocolFrames(p, d, o.definition, o.encodings, place.port.protocol).map((f) => idKey(frameAddress(bus, f)));
    return ids.every((id) => frames.includes(idKey(id)));
  })?.id ?? '';
}

export interface Filled {
  cells: Cells;
  /** It is a flag in a word that an earlier row or the port has, which has its rate, SDI and SSM already. */
  joins: boolean;
  /** What is left to settle of what was pasted, by column. */
  doubts: Doubts;
}

/** Every cell of every row: what was typed, else what was pasted, else what can be proposed. A label or an ID is never made up. */
export function fill(p: Project, d: InstanceDesign, place: Place, rows: TableRow[], typed: Record<string, Cells>, on: (key: string) => boolean): Filled[] {
  const words = takesWords(place.port);
  const bus = benchBus(place.port);
  const taken = words ? wordsHere(p, d, place) : new Map<string, Word>();
  /** For frames: the next free bit and the rate of each ID. */
  const next = new Map<string, { bit: number; rate: string }>();
  return rows.map((row) => {
    const mine = typed[row.key] ?? {};
    const set: Cells = { ...row.given, ...mine };
    const doubts: Doubts = Object.fromEntries(Object.entries(row.doubts ?? {}).filter(([col]) => mine[col as Col] === undefined));
    /** Nothing is proposed for a cell that is empty in the pasted table. */
    const blank = (col: Col) => { if (!row.empty?.includes(col) || set[col] !== undefined) return false; doubts[col] ??= 'Empty in the pasted table.'; return true; };
    const k = known(p, row, set);
    const number = isNumeric(k.type);
    const rate = set.rate ?? row.from?.rate ?? (k.rate ? String(k.rate) : '');
    const scale = set.scale ?? (number ? scaleFor(k, row.from) : '');
    if (words) {
      const label = set.label?.trim() ? addressNormal(bus, set.label) : '';
      const there = label ? taken.get(label) : undefined;
      const joins = !number && !!there;
      let first = set.first;
      if (first === undefined && number) {
        const bits = positive(scale) !== undefined && k.min !== undefined && k.max !== undefined && k.max > k.min ? sizeBnr(k.min, k.max, positive(scale)!).dataBits : 18;
        first = String(29 - (set.width !== undefined ? readNumber(set.width) || bits : bits));
      }
      const size = k.type === 'bool' ? 1 : bitsFor(k.codes);
      if (first === undefined) {
        let bit = FIRST_DATA;
        while (there?.bits.some(([a, b]) => bit <= b && bit + size - 1 >= a)) bit += 1;
        first = String(bit);
      }
      const from = readNumber(first);
      const last = number ? '28' : set.last ?? (from === undefined ? '' : String(from + (positive(set.width) ?? size) - 1));
      // A flag that joins a word repeats its SDI and SSM in many tables. Only another one is a problem.
      const code = (part: 'sdi' | 'ssm', proposed: string) => {
        if (!joins) return set[part] ?? (blank(part) ? '' : proposed);
        if (mine[part] !== undefined || !set[part]) return set[part] ?? '';
        if (set[part]!.slice(0, 2) === there!.sdi.slice(0, 2) && part === 'sdi') return '';
        if (set[part]!.slice(0, 2) === there!.ssm.slice(0, 2) && part === 'ssm') return '';
        return set[part]!;
      };
      const sdi = code('sdi', SDI), ssm = code('ssm', number ? SSM.number : SSM.discrete);
      const own = joins ? set.rate ?? '' : set.rate ?? (blank('rate') ? '' : rate);
      if (label && on(row.key) && row.kind === 'add') taken.set(label, { sdi: there?.sdi ?? sdi, ssm: there?.ssm ?? ssm, bits: [...(there?.bits ?? []), [from ?? 0, readNumber(last) ?? from ?? 0]] });
      return { joins, doubts, cells: { ...set, rate: own, sdi, ssm, first, last, scale } };
    }
    const id = idKey(set.address);
    const before = id ? next.get(id) : undefined;
    const offset = set.offset ?? (number ? row.from?.offset ?? '0' : '');
    let width = set.width ?? row.from?.width;
    if (width === undefined) {
      const bits = number ? numberBits(k, positive(scale) ?? 0, readNumber(offset) || 0) : k.type === 'bool' ? 1 : bitsFor(k.codes);
      width = bits === undefined ? '' : String(number ? [8, 16, 32, 64].find((x) => x >= bits) ?? bits : bits);
    }
    const start = set.start ?? String(before?.bit ?? 0);
    const own = set.rate ?? before?.rate ?? (blank('rate') ? '' : rate);
    if (id && on(row.key) && row.kind === 'add') next.set(id, { bit: Math.max(before?.bit ?? 0, (readNumber(start) || 0) + (readNumber(width) || 0)), rate: before?.rate ?? own });
    return { joins: false, doubts, cells: { ...set, rate: own, start, width, scale, offset } };
  });
}

export interface Checked {
  /** By row key, by column. `row` for what no column stands for. Only rows that are ticked and refused. */
  problems: Record<string, Problems>;
  /** What is wrong with the new message of the table. */
  message: Problems;
  /** What the good rows make. */
  result: Edited;
}

const NEW_COLS: Record<string, Col> = { name: 'name', min: 'min', max: 'max', unit: 'unit', values: 'values', type: 'type', signal: 'name', resolution: 'scale', label: 'label', address: 'address', rate: 'rate', sdi: 'sdi', ssm: 'ssm', first: 'first', last: 'last', start: 'start', width: 'width', scale: 'scale', offset: 'offset' };
const MESSAGE_KEYS = ['messageName', 'subsystem', 'newSubsystem'];

/** The type on the wire, where the signal has no range that tells its sign and the other port does. */
function signedRaw(row: TableRow, cells: Cells): '' | 'i8' | 'i16' | 'i32' | 'i64' {
  const width = readNumber(cells.width ?? '');
  return !row.signed || !width ? '' : width <= 8 ? 'i8' : width <= 16 ? 'i16' : width <= 32 ? 'i32' : 'i64';
}

/** The signal of a row, as the single forms take it. */
function pickOf(row: TableRow, cells: Cells) {
  if (row.signalId) return { id: row.signalId, form: emptyForm(), values: '' };
  const type = typeOfCell(cells.type);
  const form: SignalForm = { ...emptyForm(), name: cells.name ?? '', type, unit: isNumeric(type) ? cells.unit ?? '' : '', min: isNumeric(type) ? cells.min ?? '' : '', max: isNumeric(type) ? cells.max ?? '' : '' };
  return { id: '', form, values: cells.values ?? '' };
}

/**
 * Makes the rows that are ticked, in their order, each on what the one before left. Rows of frames with one ID make one
 * frame. A row that is refused is left out and told of. `place.revisionId` may be absent, as in the single forms.
 */
export function enterRows(p: Project, d: InstanceDesign, place: Place, rows: TableRow[], filled: Filled[], settings: TableSettings, on: (key: string) => boolean, newId: NewId): Checked {
  const words = takesWords(place.port);
  const problems: Record<string, Problems> = {};
  const message: Problems = {};
  const notes: Note[] = [];
  let design = d, project = p, at = place, made = '';
  const tell = (key: string, field: string, text: string) => {
    if (MESSAGE_KEYS.includes(field)) message[field] ??= text;
    (problems[key] ??= {})[MESSAGE_KEYS.includes(field) ? 'row' : NEW_COLS[field] ?? 'row'] ??= text;
  };
  let chosen = rows.map((row, i) => ({ row, ...filled[i] })).filter((x) => on(x.row.key));
  // A message that waits for a description is taken once, for all rows that go into it.
  const waits = settings.message.output;
  const taken = chosen.some((x) => x.row.output === waits) ? takeWaiting(p, d, place, waits, newId) : undefined;
  if (taken && !taken.problems.length) {
    design = taken.design;
    at = taken.place;
    chosen = chosen.map((x) => (x.row.output === waits ? { ...x, row: { ...x.row, output: taken.carrier } } : x));
  }
  const names = new Set<string>();
  const groups: (typeof chosen)[] = [];
  const byId = new Map<string, typeof chosen>();
  for (const x of chosen) {
    for (const [col, text] of Object.entries(x.doubts)) (problems[x.row.key] ??= {})[col] ??= text;
    if (!x.row.signalId) {
      const name = plainName(x.cells.name ?? '');
      if (name && names.has(name)) { tell(x.row.key, 'name', `${x.cells.name} is in the table twice.`); continue; }
      names.add(name);
    }
    const id = `${x.row.output} ${idKey(x.cells.address)}`;
    const group = !words && x.row.kind === 'add' && x.cells.address?.trim() ? byId.get(id) : undefined;
    if (group) group.push(x);
    else { groups.push([x]); if (x.cells.address?.trim()) byId.set(id, groups.at(-1)!); }
  }
  const revision = () => (at.revisionId ? interfaceRevision(design, at.revisionId) : undefined);
  const take = (result: Edited) => {
    design = result.design;
    notes.push(...result.notes);
    project = { ...project, signals: design.signals, subsystems: design.subsystems };
    if (!at.revisionId) at = { ...at, revisionId: design.interfaces.at(-1)?.revisions[0].id };
  };
  for (const group of groups) {
    const [head] = group;
    const keys = group.map((x) => x.row.key);
    if (head.row.kind === 'send') {
      const sent = editInterface(design, at.revisionId!, (y) => ({ ...y, outputs: y.outputs.map((o) => (o.id === head.row.output && !o.ports.includes(place.port.id) ? { ...o, ports: [...o.ports, place.port.id] } : o)) }), newId);
      if (sent.problems.length) tell(head.row.key, 'row', sent.problems.join(' '));
      else take(sent);
      continue;
    }
    const output = head.row.output || made;
    const pick: MessagePick = output ? { ...settings.message, output } : { ...settings.message, output: '' };
    const before = new Set(revision()?.outputs.map((o) => o.id));
    let got: { problems: Problems; result: Edited };
    if (words) {
      const c = head.cells;
      got = enterWord(project, design, at, {
        label: c.label ?? '', rate: c.rate ?? '', sdi: c.sdi ?? '', ssm: c.ssm ?? '', first: c.first ?? '', last: c.last ?? '', scale: c.scale ?? '',
        signal: pickOf(head.row, c), message: pick,
      }, newId);
      // The single form says to take another frame, which a table has not.
      for (const [field, text] of Object.entries(got.problems)) tell(head.row.key, field, field === 'label' && /word of its own/.test(text) ? 'This label has a word already. A number has a word to itself.' : text);
    } else {
      const uneven = group.find((x) => x.cells.rate !== head.cells.rate);
      if (uneven) { tell(uneven.row.key, 'rate', `Frame ${head.cells.address} has one rate. The first row says ${head.cells.rate || 'none'}.`); continue; }
      got = enterFrame(project, design, at, {
        address: head.cells.address ?? '', rate: head.cells.rate ?? '', bytes: settings.bytes,
        byteOrder: 'little', message: pick,
        rows: group.map(({ row, cells }) => ({ signal: pickOf(row, cells), start: cells.start ?? '', width: cells.width ?? '', raw: signedRaw(row, cells), scale: cells.scale ?? '', offset: cells.offset ?? '' })),
      }, newId);
      for (const [field, text] of Object.entries(got.problems)) {
        const row = /^row(\d+)\.(.+)$/.exec(field);
        if (row) tell(keys[Number(row[1])], row[2], text);
        else tell(keys[0], field, text);
      }
    }
    if (Object.keys(got.problems).length) continue;
    if (got.result.problems.length) { tell(keys[0], 'row', got.result.problems.join(' ')); continue; }
    take(got.result);
    if (!output) made = revision()?.outputs.find((o) => !before.has(o.id))?.id ?? '';
  }
  const bad = Object.keys(problems).length;
  return { problems, message, result: { design, problems: bad ? [`${bad} ${bad === 1 ? 'row has' : 'rows have'} a problem.`] : [], notes } };
}

/** The edit that Save applies. With a problem nothing is changed. */
export const rowsEdit = (p: Project, place: Place, rows: TableRow[], typed: Record<string, Cells>, settings: TableSettings, on: (key: string) => boolean) => (d: InstanceDesign, newId: NewId): Edited => {
  const got = enterRows(p, d, place, rows, fill(p, d, place, rows, typed, on), settings, on, newId);
  return got.result.problems.length ? { ...got.result, design: d } : got.result;
};
