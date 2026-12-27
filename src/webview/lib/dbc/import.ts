import type { Bus, CodeField, EnumValue, Frame, Layout, LayoutField, Message, Project, Signal } from '../../../core/model/types';
import { detailOf } from '../addSignalFrames';
import { codeUnit, makeTag, pascal, SIGNAL_COLORS } from '../../../core/autoAssign';
import { attachDevice, portProblem } from '../../../core/busEdit';
import { addDefinition, editDefinition, editEncoding, publish, subscribe, transmit, unsubscribe } from '../../../core/designEdits';
import { addDevice, deviceNameProblem, setDeviceTitle } from '../../../core/deviceEdit';
import { addSubsystem, explicitMembership, NEW_SUBSYSTEM } from '../../../core/editMessage';
import { fixedIn, formOf, replaceProblem, replaceSignal } from '../../../core/editSignal';
import { codeSpan } from '../../../core/encoding';
import { frameSignals, isExtended, realizationTitle } from '../../../core/frames';
import { portKey, portOf, wireProblem } from '../../../core/hardware';
import { wirePort } from '../../../core/interfaces';
import { bracketed, plainName } from '../../../core/newSignal';
import { endpointsOf } from '../../../core/ports';
import { addressChange, payloadProblem } from '../../../core/protocols';
import { instanceCodes } from '../../../core/codeInstances';
import { frameReach, reachProblem, setFrameFor } from '../../../core/frameReach';
import { definitionChanges } from '../../../core/instances/sharedChange';
import type { DefinitionRevision } from '../../../core/instances/types';
import { canonical } from '../../../core/sha256';
import { definitionKey, messageText } from '../../../core/sources';
import { dataBitRate } from '../../../core/protocols/canFd';
import { rateText } from '../../../core/protocols/read';
import { busByName, deviceById, list, messageById, plural, publishersOf, realizationsOn, roleOf, signalById } from '../../../core/routing';
import { newUnavailable, NOT_SUBSCRIBED, refusal, withoutUnavailable, type LeftOut } from '../../../core/subscribeGuard';
import { idSource } from '../../../core/usedIds';
import { dbcBits, dbcPlace, emptyLayout, wireBits, placeIn, sameBits, spansBytes } from '../../../core/dbc/bits';
import { alike, apart, entriesOf, enumText, enumValue, framesOn, ident, nodesOn, OWN_ID, safeText, type Entry, type FrameEntry } from '../../../core/dbc/names';
import { attribute, LONG_NAME, type Attribute, type Dbc, type DbcMessage, type DbcSignal, type Note, type Owner } from '../../../core/dbc/parse';

/**
 * What a DBC file would do to a project. Records are found by the ID a message has on the bus, never by name alone.
 * What the file does not say is left as it is, or open. What only a person can decide is a conflict, and a message with
 * an open one is not touched. See docs/dbc.md.
 */

export interface Conflict {
  key: string;
  kind: 'classic' | 'device' | 'port' | 'name' | 'moved' | 'message' | 'signal' | 'table' | 'fixed' | 'overlap' | 'publisher' | 'shared';
  line: number;
  item: string;
  text: string;
  options: { value: string; label: string }[];
  choice?: string;
}
export interface Detail {
  line: number;
  text: string;
}
export type RowState = 'new' | 'changed' | 'same' | 'conflict' | 'out';
export interface Row {
  /** Stays the same when the file is read again. */
  key: string;
  kind: 'message' | 'node';
  line: number;
  name: string;
  /** The ID on the bus. */
  id?: string;
  state: RowState;
  details: Detail[];
}
/** A receiver that the file names for a message, and what becomes of it. */
export interface Receiver {
  /** To leave it out, among Choices.without. */
  key: string;
  line: number;
  message: string;
  /** The LRU, or the node where it is not one. */
  lru: string;
  /** What the file calls it, where that is another name. */
  node?: string;
  /** `add`: it becomes a receiver. `off`: it could, and the person said not. */
  state: 'add' | 'off' | 'has' | 'no';
  /** Why not. */
  why?: string;
}
export interface Plan {
  /** The project as it would be. The same object when nothing changes. */
  project: Project;
  rows: Row[];
  conflicts: Conflict[];
  /** What the file holds and the project will not. */
  notes: Note[];
  /** Messages on the bus that the file does not have. */
  kept: string[];
  receivers: Receiver[];
}
export interface Choices {
  /** Option by Conflict.key. */
  answers: Record<string, string>;
  /** Row.key of what the person leaves out, and Receiver.key. */
  without: string[];
  /** Subsystem.id for new messages, or NEW_SUBSYSTEM for one called `newSubsystem`. */
  subsystem: string;
  newSubsystem: string;
}

const OMIT = { value: 'omit', label: 'Leave the message out' };
const hex = (id: number) => `0x${id.toString(16).toUpperCase()}`;
const place = (s: { start: number; length: number; intel: boolean }) => `${s.start}|${s.length}@${s.intel ? 1 : 0}`;
const minus = (n: number) => String(n).replace('-', '−');
const wholeNumber = (s: DbcSignal) => s.scale === 1 && s.offset === 0 && !s.float;
const rangeOf = (s: DbcSignal) => (s.max > s.min ? { min: s.min, max: s.max, range: `${minus(s.min)} to ${minus(s.max)}` } : undefined);
const readable = (text: string | undefined) => (text?.trim() ? text.trim() : undefined);
const named = (values: EnumValue[]) => values.filter((v) => !v.reserved).map((v) => v.name).join(', ');
const isNumber = (s: Pick<Signal, 'type'>) => s.type === 'float' || s.type === 'uint';

const USED: Record<Owner, string[]> = {
  network: ['BusType', 'DBName', 'Baudrate', 'BaudrateCANFD'], node: [OWN_ID.node, LONG_NAME.node], message: [OWN_ID.message, LONG_NAME.message, 'GenMsgCycleTime', 'VFrameFormat'], signal: [OWN_ID.signal, LONG_NAME.signal], other: [],
};

/** Every attribute that means nothing here, where it is defined and wherever it is set. */
function unusedAttributes(dbc: Dbc): Note[] {
  const out: Note[] = [];
  for (const [key, d] of dbc.definitions) {
    const [owner, name] = [key.slice(0, key.indexOf('/')) as Owner, key.slice(key.indexOf('/') + 1)];
    if (!USED[owner].includes(name)) out.push({ line: d.line, what: `Attribute ${name}`, text: `It is defined${d.default === undefined || d.default === '' ? '' : `, with ${d.default} as its default`}.` });
  }
  const set = (owner: Owner, item: string, attributes: Map<string, Attribute>) => {
    for (const [name, a] of attributes) if (!USED[owner].includes(name)) out.push({ line: a.line, what: `Attribute ${name}`, text: `${item} has ${a.value === '' ? 'an empty text' : a.value}.` });
  };
  set('network', 'The file', dbc.attributes);
  for (const n of dbc.nodes) set('node', n.name, n.attributes);
  for (const m of dbc.messages) { set('message', m.name, m.attributes); for (const s of m.signals) set('signal', `${s.name} in ${m.name}`, s.attributes); }
  return out;
}

/** What the file says about the bus itself. It is compared and never changed. */
function busNotes(bus: Bus, dbc: Dbc): Note[] {
  const out: Note[] = [];
  const say = (line: number, text: string) => void out.push({ line, what: 'Settings of the bus', text });
  const text = (name: string) => attribute(dbc, 'network', dbc, name);
  const type = text('BusType');
  if (type && String(type.value) !== bus.protocol && /can/i.test(String(type.value))) say(type.line, `The file is for ${type.value}, and ${bus.name} is ${bus.protocol}.`);
  for (const [name, own] of [['Baudrate', bus.bitRate], ['BaudrateCANFD', bus.protocol === 'CAN FD' ? dataBitRate(bus) : undefined]] as const) {
    const a = text(name);
    if (typeof a?.value === 'number' && a.value > 0 && a.value !== own) say(a.line, `The file gives ${rateText(a.value)} as ${name}. ${bus.name} has ${own ? rateText(own) : 'none set'}, which stays.`);
  }
  if (dbc.version) out.push({ line: 1, what: 'Version', text: `The version "${dbc.version}" is not kept.` });
  return out;
}

/** Why a message cannot be on this bus or in a layout. Nothing of it is taken then: half a message would look whole. */
function faults(bus: Bus, m: DbcMessage, format: Attribute | undefined): Detail[] {
  const out: Detail[] = [];
  const add = (line: number, text: string) => void out.push({ line, text });
  if (m.extended !== isExtended(bus)) add(m.line, `Its ID ${hex(m.id)} has ${m.extended ? 29 : 11} bits, and ${bus.name} is set to ${m.extended ? 11 : 29}-bit IDs. A bus here has one length for all.`);
  if (bus.protocol === 'CAN' && /_FD$/.test(String(format?.value ?? ''))) add(format!.line, `It is a CAN FD frame, and ${bus.name} is classic CAN.`);
  const size = payloadProblem(bus, m.bytes);
  if (size) add(m.line, size);
  const multiplexed = m.signals.filter((s) => s.multiplex);
  for (const s of multiplexed) add(s.line, `${s.name} is ${s.multiplex === 'M' ? 'a multiplexer' : 'multiplexed'}. A layout here has one meaning for every bit.`);
  const spans = { intel: undefined as DbcSignal | undefined, motorola: undefined as DbcSignal | undefined };
  const taken = new Map<number, DbcSignal>();
  for (const s of m.signals) {
    if (s.length < 1 || s.length > 64) { add(s.line, `${s.name} has ${s.length} bits. 1 to 64 are possible.`); continue; }
    if (s.scale === 0) add(s.line, `${s.name} has a factor of zero.`);
    const bits = dbcBits(s);
    if (bits.some((b) => b < 0 || b >= m.bytes * 8)) { add(s.line, `${s.name}, ${place(s)}, goes past the ${plural(m.bytes, 'byte')} of the message.`); continue; }
    if (spansBytes(bits)) spans[s.intel ? 'intel' : 'motorola'] ??= s;
    const other = multiplexed.length ? undefined : bits.map((b) => taken.get(b)).find(Boolean);
    if (other) add(s.line, `${s.name} overlaps ${other.name} in line ${other.line}.`);
    for (const b of bits) if (!taken.has(b)) taken.set(b, s);
  }
  if (spans.intel && spans.motorola) add(spans.motorola.line, `${spans.motorola.name} is in Motorola order and ${spans.intel.name} in Intel order. A layout here has one byte order.`);
  return out;
}

interface Match {
  sg: DbcSignal;
  entry?: Entry;
  signal?: Signal;
}
/** Pairs the signals of the file with what is in the frame and in the message: by permanent ID, then by name. */
function matchSignals(dbc: Dbc, m: DbcMessage, entries: Entry[], members: Signal[]): Match[] {
  const used = new Set<Entry | Signal>();
  const take = (sg: DbcSignal, entry: Entry | undefined, signal = entry?.signal): Match | undefined => {
    if ((!entry && !signal) || (entry && used.has(entry)) || (signal && used.has(signal))) return undefined;
    if (entry) used.add(entry);
    if (signal) used.add(signal);
    return { sg, ...(entry ? { entry } : {}), ...(signal ? { signal } : {}) };
  };
  const out = new Map<DbcSignal, Match>();
  const pass = (find: (sg: DbcSignal) => Match | undefined) => { for (const sg of m.signals) if (!out.has(sg)) { const got = find(sg); if (got) out.set(sg, got); } };
  pass((sg) => {
    const id = attribute(dbc, 'signal', sg, OWN_ID.signal)?.value;
    const s = id === undefined ? undefined : members.find((x) => x.id === id);
    return s && take(sg, entries.find((e) => e.signal === s), s);
  });
  pass((sg) => take(sg, entries.find((e) => e.name === sg.name)));
  pass((sg) => take(sg, entries.find((e) => alike(e.name, sg.name) && !used.has(e))));
  pass((sg) => { const s = members.find((x) => plainName(x.name) === plainName(sg.name) && !used.has(x)); return s && take(sg, entries.find((e) => e.signal === s), s); });
  return m.signals.map((sg) => out.get(sg) ?? { sg });
}

const table = (s: DbcSignal) => JSON.stringify([...s.values!].sort((a, b) => a.value - b.value).map((v) => [v.value, v.text]));

/** What a signal is, as far as the file says. The rest stays open. */
function newSignal(id: string, name: string, s: DbcSignal): Signal {
  const range = rangeOf(s);
  const unit = readable(s.unit);
  const text = readable(s.comment);
  const own = { id, name, ...(text ? { description: text } : {}) };
  if (s.values?.length && wholeNumber(s)) {
    const taken = new Set<string>();
    const enumValues = s.values.map((v) => enumValue(v.value, v.text, taken));
    return { ...own, type: 'enum', range: named(enumValues), enumValues };
  }
  if (s.length === 1 && !s.signed && wholeNumber(s) && !unit) return { ...own, type: 'bool', range: 'false, true' };
  const uint = wholeNumber(s) && !s.signed && (!range || (range.min >= 0 && Number.isInteger(range.min) && Number.isInteger(range.max)));
  return { ...own, type: uint ? 'uint' : 'float', ...(unit ? { unit } : {}), ...range };
}

/** What about a signal has no place in what it becomes. */
function signalNotes(s: Pick<Signal, 'type' | 'name'>, sg: DbcSignal, m: DbcMessage): Note[] {
  const out: Note[] = [];
  const item = `${sg.name} in ${m.name}`;
  if (sg.values?.length && s.type !== 'enum') out.push({ line: sg.valuesLine!, what: 'Named values of a number', text: `${item} is ${s.type === 'bool' ? 'a Boolean' : 'a number'}. The names of ${plural(sg.values.length, 'value')} are not kept.` });
  if (sg.max < sg.min || (sg.max === sg.min && sg.max !== 0)) out.push({ line: sg.line, what: 'Range that cannot be used', text: `${item} has the range [${sg.min}|${sg.max}]. The range is left open.` });
  else if (s.type === 'enum' && rangeOf(sg)) out.push({ line: sg.line, what: 'Range of an enumeration', text: `${item} has the range [${sg.min}|${sg.max}]. Its values say what it can be.` });
  if (!isNumber(s) && readable(sg.unit)) out.push({ line: sg.line, what: 'Unit without a number', text: `${item} has the unit ${sg.unit.trim()}, which is not kept.` });
  return out;
}

function rawType(s: DbcSignal): string {
  if (s.float) return s.float === 32 ? 'float' : 'double';
  return `${s.signed ? 'i' : 'u'}${[8, 16, 32].find((n) => s.length <= n) ?? 64}`;
}
/** The type of the value in code, as everywhere for a new field. */
const valueType = (s: Signal | undefined, sg: DbcSignal) => {
  if (s?.type === 'bool') return 'bool';
  if (s?.type === 'enum') return pascal(s.name);
  return wholeNumber(sg) ? rawType(sg) : rawType(sg) === 'double' || (!sg.float && sg.length > 24) ? 'double' : 'float';
};
const encoding = (s: DbcSignal) => ({ ...(s.scale === 1 ? {} : { scale: s.scale }), ...(s.offset === 0 ? {} : { offset: s.offset }) });
const sameSign = (c: CodeField, s: DbcSignal) => c.raw.startsWith(s.signed ? 'i' : 'u');
const sameEncoding = (c: CodeField, s: DbcSignal) => (c.scale ?? 1) === s.scale && (c.offset ?? 0) === s.offset
  && (s.float ? c.raw === rawType(s) : sameSign(c, s));

const bitsOf = (l: Layout | undefined, e: Entry) => { if (!l) return undefined; const { start, width } = codeSpan(l, e.field, e.code ?? { name: '', value: '', raw: '' }); return wireBits(l, start, width); };

/** The layout with every signal of the file where the file has it, or why it cannot be made. `gone` are taken out. The same one when it says so already. */
function arrange(m: DbcMessage, was: Layout | undefined, matches: (Match & { final?: Signal })[], gone: Entry[]): { layout?: Layout; why?: string } {
  if (!m.bytes) return { layout: was };
  const changed = matches.filter(({ sg, entry }) => !entry?.code || !sameBits(bitsOf(was, entry), dbcBits(sg)) || !sameEncoding(entry.code, sg));
  const total = m.bytes * 8 / (was?.unit === 'byte' ? 8 : 1);
  if (was && !changed.length && !gone.length && was.total === total) return { layout: was };
  const packed = changed.find((x) => Array.isArray(x.entry?.field.code)) ?? gone.find((e) => Array.isArray(e.field.code));
  if (packed) return { why: `${'field' in packed ? packed.field.name : packed.entry!.field.name} is packed with others into one field, which is not moved or resized on screen. Change it with a spreadsheet, under Baselines.` };

  let layout: Layout = was ? { ...was, total } : emptyLayout(m.bytes, true);
  if (!was || changed.some(({ sg }) => !placeIn(layout, dbcBits(sg)))) {
    const across = matches.find(({ sg }) => spansBytes(dbcBits(sg))) ?? matches[0];
    layout = { ...emptyLayout(m.bytes, across?.sg.intel ?? true), fields: [] };
    for (const f of was?.fields ?? []) {
      const bits = Array.isArray(f.code) ? undefined : bitsOf(was, { name: '', field: f, ...(f.code ? { code: f.code as CodeField } : {}) });
      const at = bits && placeIn(layout, bits);
      const mine = matches.some((x) => x.entry?.field === f) || gone.some((e) => e.field === f);
      if (!at && !mine) return { why: `${f.name}, which is not in the file, cannot be kept in the byte order of the file.` };
      layout.fields.push(at ? { ...f, ...at } : f);
    }
  }
  const old = was?.fields ?? [];
  // By place in the list: a layout that was made anew has copies of the fields.
  const fieldOf = (e: Entry) => layout.fields[old.indexOf(e.field)];
  const lost = new Set(gone.map(fieldOf));
  const next = new Map<LayoutField, LayoutField>();
  const added: LayoutField[] = [];
  const tags = new Set(old.map((f) => f.tag));
  const names = new Set(entriesNames(old));
  for (const { sg, entry, final: s } of changed) {
    const at = placeIn(layout, dbcBits(sg))!;
    const code = entry?.code;
    const f = entry && fieldOf(entry);
    // The bits of the layout are read in another way now, but this one is where it was.
    if (f && code && code.startBit === undefined && code.bitLength === undefined && f.start === at.start && f.len === at.len && sameEncoding(code, sg)) continue;
    const raw = code && !sg.float && sameSign(code, sg) && Number(code.raw.slice(1)) >= sg.length ? code.raw : rawType(sg);
    const value = code && (wholeNumber(sg) || !/^[ui]\d+$/.test(code.value)) ? code.value : valueType(s, sg);
    const { startBit: _start, bitLength: _length, scale: _scale, offset: _offset, ...rest } = code ?? { name: apart(ident(sg.name), '2', names), ...(s?.unit ? { unit: codeUnit(s.unit) } : {}), value: '', raw };
    const made: CodeField = { ...rest, value, raw, ...encoding(sg) };
    const typed = { raw: raw as 'u8', scale: String(sg.scale), offset: String(sg.offset) };
    const detail = s ? detailOf(s, layout, typed, at) : entry?.field.detail ?? '';
    if (f) next.set(f, { ...f, ...at, detail, code: made });
    else added.push({ tag: makeTag(s?.name ?? sg.name, tags), name: s?.name ?? sg.name, ...at, color: SIGNAL_COLORS[(old.length + added.length) % SIGNAL_COLORS.length], detail, ...(s ? { signalId: s.id } : {}), code: made });
  }
  const fields = [...layout.fields.filter((f) => !lost.has(f)).map((f) => next.get(f) ?? f), ...added].sort((a, b) => a.start - b.start);
  const over = fields.find((f) => f.start + f.len > layout.total);
  return over ? { why: `${over.name}, which is not in the file, ends past the ${plural(m.bytes, 'byte')} the file gives the message.` } : { layout: { ...layout, fields } };
}
const entriesNames = (fields: LayoutField[]) => fields.flatMap((f) => (f.code ? (Array.isArray(f.code) ? f.code : [f.code]) : []).map((c) => c.name.toLowerCase()));

/** Whether a revision no longer says what the file gave for a message that is sent in this encoding. Signals that joined are no contradiction. */
function contradicts(a: DefinitionRevision, b: DefinitionRevision, encodingId: string | undefined): boolean {
  const own = (r: DefinitionRevision) => canonical({ name: r.name, description: r.description ?? null, encoding: r.encodings.find((e) => e.id === encodingId) ?? null });
  return own(a) !== own(b);
}

const notSubscribed = (line: number, x: LeftOut): Note => ({ line, what: NOT_SUBSCRIBED, text: refusal(x) });

export function planImport(base: Project, busName: string, dbc: Dbc, choices: Choices): Plan {
  const bus = busByName(base, busName);
  const plan: Plan = { project: base, rows: [], conflicts: [], notes: [...dbc.notes], kept: [], receivers: [] };
  /** By Receiver.key. */
  const receipts = new Map<string, Receiver>();
  const receipt = (row: Row, node: string, lru: string, state: Receiver['state'], why?: string) => { const key = receiverKey(row, node); receipts.set(key, { key, line: row.line, message: row.name, lru, ...(lru === node ? {} : { node }), state, ...(why ? { why } : {}) }); };
  if (!bus) return plan;
  plan.notes.push(...unusedAttributes(dbc), ...busNotes(bus, dbc));
  const ids = { devices: idSource(base, 'devices'), signals: idSource(base, 'signals'), messages: idSource(base, 'messages'), realizations: idSource(base, 'realizations') };
  const ask = (c: Omit<Conflict, 'choice'>): string | undefined => {
    const choice = c.options.some((o) => o.value === choices.answers[c.key]) ? choices.answers[c.key] : undefined;
    plan.conflicts.push({ ...c, ...(choice ? { choice } : {}) });
    return choice;
  };
  let q = base;

  // -------------------------------------------------------------------------
  // Nodes are devices with a port on the bus.

  const called = nodesOn(base, bus);
  /** Device.id by the name in the file. */
  const devices = new Map<string, string>();
  /** Two nodes that are one LRU are one receiver. */
  const receiverKey = (row: Row, node: string) => `receive:${row.key}:${devices.get(node) ?? `node ${node}`}`;
  /** The nodes that receive a message, each LRU once. */
  const receiversOf = (m: DbcMessage) => { const of = (r: string) => devices.get(r) ?? `node ${r}`; const all = m.signals.flatMap((s) => s.receivers); return all.filter((r, i) => all.findIndex((x) => of(x) === of(r)) === i); };
  /** Nodes that wait for an answer. What they send and receive waits with them. */
  const undecided = new Set<string>();
  const ours = dbc.nodes.some((n) => !!attribute(dbc, 'node', n, OWN_ID.node)?.value);
  for (const n of dbc.nodes) {
    const key = `node:${n.name}`;
    const row: Row = { key, kind: 'node', line: n.line, name: n.name, state: 'same', details: [] };
    plan.rows.push(row);
    const say = (text: string, line = n.line) => void row.details.push({ line, text });
    if (choices.without.includes(key)) { row.state = 'out'; say('You left it out. Messages it sends or receives do not name it.'); continue; }
    const own = attribute(dbc, 'node', n, OWN_ID.node)?.value;
    // The name that an export gives to an LRU counts only in a file of ours: elsewhere FCC_1 can be FCC-1 or FCC_1.
    const known = base.devices.filter((d) => (ours && called.get(d.id)?.toLowerCase() === n.name.toLowerCase()) || alike(d.id, n.name));
    const exact = known.find((d) => d.uid !== undefined && d.uid === own) ?? (ours ? known.find((d) => called.get(d.id) === n.name) : undefined) ?? known.find((d) => d.id === n.name) ?? (known.length === 1 ? known[0] : undefined);
    let device = exact?.id;
    if (!device && known.length) {
      device = ask({ key: `device:${n.name}`, kind: 'device', line: n.line, item: n.name, text: `${list(known.map((d) => d.id))} could all be the node ${n.name}.`, options: known.map((d) => ({ value: d.id, label: `It is ${d.id}` })) });
      if (!device) { row.state = 'conflict'; undecided.add(n.name); continue; }
    }
    const title = readable(n.comment)?.replace(/\s+/g, ' ');
    const before = q;
    if (!device) {
      const wrong = deviceNameProblem(q, n.name);
      if (wrong) { row.state = 'out'; say(`It cannot be an LRU. ${wrong}`); continue; }
      q = addDevice(q, n.name, title ?? '', undefined, { uid: ids.devices() });
      device = n.name;
      say(title ? `New LRU: ${title}` : 'New LRU. The file does not say what it is.');
    } else {
      const was = deviceById(q, device)!.title;
      if (title && title !== safeText(was).trim().replace(/\s+/g, ' ')) { q = setDeviceTitle(q, device, title); say(`Its description becomes "${title}", from "${was}".`); }
    }
    const d = deviceById(q, device)!;
    if (!d.ports.some((x) => x.bus === bus.name)) {
      const free = endpointsOf(q, d).filter((e) => !e.bus && !wireProblem(q, e, bus.name));
      let port: string | undefined = 'new';
      if (free.length) {
        port = ask({
          key: `port:${n.name}`, kind: 'port', line: n.line, item: n.name, text: `${device} is on the bus in the file, and has no port on ${bus.name} in the project.`,
          options: [...free.map((e) => ({ value: `port:${portKey(e)}`, label: `Wire ${e.name} to ${bus.name}` })), { value: 'new', label: 'Add a port to it' }, { value: 'none', label: 'Leave its wiring as it is' }],
        });
        if (!port) { q = before; row.state = 'conflict'; row.details = []; undecided.add(n.name); continue; }
      }
      if (port === 'none') say(`It is not wired to ${bus.name}.`);
      else if (port === 'new') {
        let name = bus.name;
        for (let i = 2; portProblem(q, device, name, bus.name); i++) name = `${bus.name}-${i}`;
        q = attachDevice(q, bus.name, device, name);
        say(`New port ${name} on ${bus.name}. The file does not name ports.`);
      } else {
        const end = portOf(q, device, port.slice(5))!;
        q = wirePort(q, end, bus.name);
        say(`Its port ${end.name} is wired to ${bus.name}.`);
      }
    }
    devices.set(n.name, device);
    row.state = !exact && !known.length ? 'new' : q === before ? 'same' : 'changed';
  }

  // -------------------------------------------------------------------------
  // Which message of the project each one of the file is

  interface Work {
    m: DbcMessage;
    row: Row;
    target?: FrameEntry;
    /** The message it is, with or without a frame on this bus. */
    message?: Message;
    name: string;
    rename?: true;
    matches: Match[];
    /** Unmatched signals that belong to a signal in the catalogue or need a name of their own. */
    waits: boolean;
  }
  const frames = framesOn(base, bus.name);
  const claimed = new Set<string>();
  const claim = (x: FrameEntry | undefined) => { if (x) claimed.add(x.f.id); return x; };
  const formats = new Map(dbc.messages.map((m) => [m, attribute(dbc, 'message', m, 'VFrameFormat')]));
  const classic = bus.protocol === 'CAN FD' ? dbc.messages.filter((m) => { const f = formats.get(m); return f && !/_FD$/.test(String(f.value)); }) : [];
  for (const [m, f] of formats) if (f && !/^(Standard|Extended)CAN(_FD)?$/.test(String(f.value))) plan.notes.push({ line: f.line, what: 'Frame format', text: `${m.name} has the format ${f.value || 'of an empty text'}, which is not kept. Its ID is taken as it is.` });
  const asFd = classic.length ? ask({
    key: 'classic', kind: 'classic', line: classic[0].line, item: plural(classic.length, 'message'),
    text: `The file sends ${classic.length === 1 ? classic[0].name : `${classic[0].name} and ${classic.length - 1} more`} in classic frames. Every frame on ${bus.name} counts as a CAN FD frame here.`,
    options: [{ value: 'fd', label: 'Take them as CAN FD frames' }, { value: 'omit', label: 'Leave them out' }],
  }) : undefined;

  const rowOf = new Map<DbcMessage, Row>();
  const good: DbcMessage[] = [];
  for (const m of dbc.messages) {
    const row: Row = { key: `message:${m.extended ? 'x' : ''}${m.id}`, kind: 'message', line: m.line, name: m.name, id: hex(m.id), state: 'same', details: faults(bus, m, formats.get(m)) };
    plan.rows.push(row);
    rowOf.set(m, row);
    if (row.details.length) row.state = 'out';
    else if (choices.without.includes(row.key)) { row.state = 'out'; row.details.push({ line: m.line, text: 'You left it out.' }); }
    else if (classic.includes(m) && asFd !== 'fd') { row.state = asFd ? 'out' : 'conflict'; row.details.push({ line: m.line, text: 'It is sent in a classic frame.' }); }
    else good.push(m);
  }
  /** Known by its ID on the bus, also when it is not taken: the frame is then not free for another message. */
  const byId = new Map(dbc.messages.map((m) => {
    const here = m.extended === isExtended(bus) ? frames.filter((x) => x.id === m.id) : [];
    const own = attribute(dbc, 'message', m, OWN_ID.message)?.value;
    return [m, claim(here.find((x) => x.f.id === own) ?? here.find((x) => x.name === m.name) ?? here[0])] as const;
  }));
  const newNames = new Set(base.messages.map((m) => plainName(m.name)));
  const codes = instanceCodes(base);
  /** The name that all who send a message share, from the one the file has for that of one LRU. */
  const commonName = (messageId: string, name: string) => { const end = `_${codes.get(messageId)}`; return codes.has(messageId) && name.endsWith(end) && name.length > end.length ? name.slice(0, -end.length) : name; };

  const works = good.flatMap((m): Work[] => {
    const row = rowOf.get(m)!;
    const conflict = (kind: Conflict['kind'], text: string, options: Conflict['options']) => {
      const got = ask({ key: `${kind}:${row.key}`, kind, line: m.line, item: m.name, text, options: [...options, OMIT] });
      if (!got) row.state = 'conflict';
      if (got === 'omit') { row.state = 'out'; row.details.push({ line: m.line, text: 'You left it out.' }); }
      return got;
    };
    const twice = frames.filter((x) => x.id === m.id && m.extended === isExtended(bus));
    if (twice.length > 1) { row.state = 'out'; row.details.push({ line: m.line, text: `${plural(twice.length, 'frame')} on ${bus.name} have the ID ${hex(m.id)}. Mend that first.` }); return []; }
    const work: Work = { m, row, name: m.name, matches: [], waits: false };
    let target = byId.get(m);
    if (target) {
      const { messageId } = target.r;
      const now = messageById(base, messageId)?.name ?? messageId;
      // A file from elsewhere need not say which LRU's it is. The ID does.
      if (target.name !== m.name && !(codes.has(messageId) && ident(now) === m.name)) {
        const common = commonName(messageId, m.name);
        const free = !base.messages.some((x) => definitionKey(base, x.id) !== definitionKey(base, messageId) && plainName(x.name) === plainName(common));
        const got = conflict('name', `${hex(m.id)} on ${bus.name} is ${now} in the project and ${m.name} in the file.`, [{ value: 'keep', label: `It is the same message. Keep the name ${now}` }, ...(free ? [{ value: 'rename', label: `It is the same message. Call it ${common}` }] : [])]);
        if (got === 'rename') work.rename = true;
      }
    } else {
      const own = attribute(dbc, 'message', m, OWN_ID.message)?.value;
      const same = frames.filter((x) => !claimed.has(x.f.id) && x.name === m.name);
      target = same.find((x) => x.f.id === own) ?? same[0];
      if (target?.id !== undefined && conflict('moved', `${m.name} has the ID ${hex(target.id)} in the project and ${hex(m.id)} in the file.`, [{ value: 'move', label: `It is the same message. Its ID becomes ${hex(m.id)}` }]) !== 'move') { claim(target); return []; }
      claim(target);
    }
    if (target) { work.target = target; work.message = messageById(base, target.r.messageId); }
    else {
      const twins = base.messages.filter((x) => [x.name, `${x.name}_${codes.get(x.id) ?? ''}`].some((n) => plainName(n) === plainName(m.name)));
      const from = m.sender === undefined ? undefined : devices.get(m.sender);
      const twin = twins.find((x) => from !== undefined && publishersOf(base, x).includes(from)) ?? twins[0];
      if (twin) {
        const here = realizationsOn(base, bus.name).some((r) => r.messageId === twin.id);
        const got = conflict('message', `The project has a message ${messageText(base, twin)} already${here ? ` on ${bus.name}, with another ID` : ''}.`, [...(here ? [] : [{ value: 'same', label: `It is the same message. Send it on ${bus.name} too` }]), { value: 'apart', label: 'It is another message, with a name of its own' }]);
        if (got === 'same') work.message = twin;
      }
      if (!work.message) {
        for (let n = 1; newNames.has(plainName(work.name)); n++) work.name = `${m.name}_${n === 1 ? ident(bus.name) : `${ident(bus.name)}_${n}`}`;
        newNames.add(plainName(work.name));
      }
    }
    if (row.state === 'conflict' || row.state === 'out') return [];
    const members = (work.message?.signalIds ?? []).flatMap((id) => signalById(base, id) ?? []);
    work.matches = matchSignals(dbc, m, target ? entriesOf(base, target.f) : [], members);
    return [work];
  });

  // Two signals of one name on one bus are told apart by their message, but tables that differ are for a person to look at.
  const seen = new Map<string, { table: string; m?: DbcMessage; sg?: DbcSignal; isNew: boolean; where: string }[]>();
  const count = new Map<string, number>();
  const see = (name: string, x: { table: string; m?: DbcMessage; sg?: DbcSignal; isNew: boolean; where: string }) => void seen.set(plainName(name), [...(seen.get(plainName(name)) ?? []), x]);
  for (const x of frames) if (!claimed.has(x.f.id)) for (const e of entriesOf(base, x.f)) if (e.signal?.enumValues?.length) see(e.name, { table: table({ values: e.signal.enumValues.map((v) => ({ value: v.value, text: enumText(v) })) } as DbcSignal), isNew: false, where: x.name });
  for (const { m, matches } of works) for (const { sg, entry, signal } of matches) {
    count.set(plainName(sg.name), (count.get(plainName(sg.name)) ?? 0) + 1);
    if (sg.values?.length && wholeNumber(sg)) see(sg.name, { table: table(sg), m, sg, isNew: !entry && !signal, where: m.name });
  }
  const tablesLeft = new Map<DbcMessage, 'conflict' | 'out'>();
  /** The new messages that each question about a table is for. */
  const tableOf = new Map<string, DbcMessage[]>();
  for (const [name, all] of seen) {
    const fresh = all.filter((x) => x.isNew);
    if (!fresh.length || new Set(all.map((x) => x.table)).size < 2) continue;
    const { sg } = fresh[0];
    const got = ask({
      key: `table:${name}`, kind: 'table', line: sg!.valuesLine!, item: sg!.name, text: `${sg!.name} has different named values in ${list([...new Set(all.map((x) => x.where))])}.`,
      options: [{ value: 'apart', label: 'They are different signals, each named after its message' }, { value: 'omit', label: 'Leave the new messages out' }],
    });
    tableOf.set(`table:${name}`, fresh.map((x) => x.m!));
    if (got !== 'apart') for (const x of fresh) if (tablesLeft.get(x.m!) !== 'conflict') tablesLeft.set(x.m!, got ? 'out' : 'conflict');
    if (got === 'apart') count.set(name, Math.max(2, count.get(name)!));
  }

  // -------------------------------------------------------------------------
  // What changes in each

  const taken = new Set(base.signals.map((s) => plainName(s.name)));
  /** IDs of signals that replaced others here. The source of IDs does not know of them. */
  const replacing = new Set<string>();
  const signalId = () => { let id = ids.signals(); while (replacing.has(id)) id = ids.signals(); return id; };
  /** What the file said first about a signal that is in several messages. */
  const said = new Map<string, DbcSignal>();
  let subsystem = choices.subsystem;
  /** By definition revision, the messages that the file gave its content for: two LRUs that share one cannot each have their own. */
  const given = new Map<string, { m: DbcMessage; messageId: string; encodingId?: string }[]>();

  for (const work of works) {
    const { m, row, target, message } = work;
    const asked = plan.conflicts.length;
    const before = q;
    const subsystemBefore = subsystem;
    const details: Detail[] = [];
    const notes: Note[] = [];
    let open = false;
    let out: string | undefined;
    const say = (line: number, text: string) => void details.push({ line, text });
    const decide = (kind: Conflict['kind'], about: string, line: number, item: string, text: string, options: Conflict['options']) => {
      const got = ask({ key: `${kind}:${row.key}/${about}`, kind, line, item: `${item} in ${m.name}`, text, options: [...options, OMIT] });
      if (!got) open = true;
      if (got === 'omit') out ??= 'You left it out.';
      return got;
    };
    const left = tablesLeft.get(m);
    if (left === 'conflict') open = true;
    if (left === 'out') out = 'You left it out.';
    const names: string[] = [];
    /** Added together, as every change to the list has it indexed again. */
    let fresh: Signal[] = [];
    const addFresh = () => { if (fresh.length) q = { ...q, signals: [...q.signals, ...fresh] }; fresh = []; };

    const settled = work.matches.map((x): Match & { final?: Signal; unseen?: true } => {
      const { sg } = x;
      if (!x.entry && !x.signal) {
        const twin = base.signals.find((s) => plainName(s.name) === plainName(sg.name) && !s.retiredBy) ?? base.signals.find((s) => plainName(s.name) === plainName(sg.name));
        const several = (count.get(plainName(sg.name)) ?? 0) > 1;
        let own = several;
        if (twin && !several) {
          const can = !twin.retiredBy && !message?.signalIds.includes(twin.id);
          const got = decide('signal', sg.name, sg.line, sg.name, `The project has a signal ${twin.name} already, ${twin.id}${twin.retiredBy ? ', which is retired' : ''}.`, [...(can ? [{ value: 'same', label: 'It is the same signal' }] : []), { value: 'apart', label: `It is another signal, named after ${m.name}` }]);
          if (got === 'same') x = { sg, signal: signalById(q, twin.id) ?? twin };
          own = true;
        }
        if (!x.signal) {
          let name = own ? `${work.name} ${sg.name}` : sg.name;
          for (let n = 2; taken.has(plainName(name)) || names.includes(plainName(name)); n++) name = `${work.name} ${sg.name} ${n}`;
          names.push(plainName(name));
          const s = newSignal(signalId(), bracketed(name), sg);
          fresh.push(s);
          if (several) say(sg.line, `${sg.name} is in several messages of the file or has values of its own. This one is called ${s.name}.`);
          else say(sg.line, `New signal ${s.name}, ${s.type}${s.unit ? ` in ${s.unit}` : ''}.`);
          notes.push(...signalNotes(s, sg, m));
          return { sg, final: s, unseen: true };
        }
      }
      if (!x.signal) return x;
      const s = signalById(q, x.signal.id) ?? x.signal;
      if (x.entry && x.entry.name !== sg.name && !alike(x.entry.name, sg.name)) say(sg.line, `${s.name} is called ${sg.name} in the file. Its name stays.`);
      notes.push(...signalNotes(s, sg, m));
      if (!isNumber(s) && !wholeNumber(sg)) { out ??= `${s.name} is ${s.type === 'bool' ? 'a Boolean' : 'an enumeration'} in the project and a number with a factor or an offset in the file (line ${sg.line}).`; return x; }

      const range = isNumber(s) ? rangeOf(sg) : undefined;
      const unit = isNumber(s) ? readable(sg.unit) : undefined;
      const values = s.type === 'enum' ? sg.values : undefined;
      const first = said.get(s.id);
      if (first) {
        const other = rangeOf(first);
        const clash = unit && readable(first.unit) && unit !== readable(first.unit) ? 'unit' : range && other && (range.min !== other.min || range.max !== other.max) ? 'range' : values && first.values && table(sg) !== table(first) ? 'values' : undefined;
        if (clash) out ??= `Line ${sg.line} gives ${s.name} another ${clash} than line ${first.line}. It is one signal in the project.`;
      } else said.set(s.id, sg);

      const next: Signal = { ...s };
      const differ: string[] = [];
      if (unit && unit !== s.unit) { next.unit = unit; differ.push(`the unit ${unit}, not ${s.unit ?? 'set'}`); }
      if (range && (range.min !== s.min || range.max !== s.max)) { Object.assign(next, range); differ.push(`the range ${range.range}, not ${s.range ?? 'set'}`); }
      if (values) {
        const had = s.enumValues ?? [];
        const other = values.filter((v) => !had.some((h) => h.value === v.value && enumText(h) === v.text));
        if (other.length) {
          const stay = had.filter((h) => !other.some((v) => v.value === h.value));
          const used = new Set(stay.map((v) => v.name.toLowerCase()));
          next.enumValues = [...stay, ...other.map((v) => enumValue(v.value, v.text, used))].sort((a, b) => a.value - b.value);
          next.range = named(next.enumValues);
          differ.push(`other values: ${other.map((v) => `${v.value} ${v.text}`).join(', ')}`);
        }
        const more = had.filter((h) => !values.some((v) => v.value === h.value));
        if (more.length) say(sg.line, `${s.name} also has ${list(more.map((v) => `${v.value} ${v.name}`))} in the project, which stays.`);
      }
      let final = s;
      if (differ.length) {
        const fixed = fixedIn(q, s.id);
        const text = `The file gives ${s.name} ${list(differ)}.`;
        let how: string | undefined = 'edit';
        const form = { ...formOf(s), unit: next.unit ?? '', min: String(next.min ?? ''), max: String(next.max ?? ''), enumValues: formOf(next).enumValues };
        if (fixed) {
          how = decide('fixed', sg.name, sg.line, sg.name, `${text} Its definition is fixed in ${fixed}.`, [
            ...(replaceProblem(q, s.id, form) ? [] : [{ value: 'replace', label: `Retire ${s.id}, and make a new signal of that name` }]),
            ...(next.unit === s.unit ? [{ value: 'keep', label: 'Keep the definition, and take only the place and the scale' }] : []),
          ]);
        }
        if (how === 'replace' && !open && !out) {
          // First, so that the replacement gets an ID that none of them has.
          addFresh();
          q = replaceSignal(q, s.id, form);
          final = q.signals.find((y) => y.replaces === s.id)!;
          replacing.add(final.id);
          say(sg.line, `${text} ${final.id} replaces ${s.id}, everywhere it is used.`);
        } else if (how === 'edit') {
          final = next;
          q = { ...q, signals: q.signals.map((y) => (y.id === s.id ? next : y)) };
          say(sg.line, text);
        }
      }
      const comment = readable(sg.comment);
      if (comment && comment !== safeText(final.description ?? '').trim()) {
        const described = { ...final, description: comment };
        q = { ...q, signals: q.signals.map((y) => (y.id === final.id ? described : y)) };
        final = described;
        say(sg.line, `The description of ${s.name} changes.`);
      }
      return { ...x, signal: final, final };
    });

    // Where it sits. The frame is read again, as a signal in it may have been replaced.
    const frame = target && q.realizations.find((r) => r.id === target.r.id)?.frames.find((f) => f.id === target.f.id);
    const now = frame ? entriesOf(q, frame) : [];
    const matches = settled.map((x) => { const at = x.entry ? now[entriesOf(base, target!.f).findIndex((e) => e.name === x.entry!.name)] : undefined; return { ...x, ...(at ? { entry: at } : {}) }; });
    const mine = new Set(matches.map((x) => x.entry));
    const wanted = new Set(m.signals.flatMap(dbcBits));
    const gone: Entry[] = [];
    for (const e of now) {
      if (mine.has(e)) continue;
      const bits = bitsOf(frame!.layout, e);
      const hit = bits?.some((b) => wanted.has(b));
      if (bits === undefined) out ??= `The byte order of its layout in the project is not recorded, so where the bits of ${e.field.name} are is not known. Set the byte order with a spreadsheet first, under Baselines.`;
      else if (hit) {
        const other = m.signals.find((sg) => dbcBits(sg).some((b) => bits.includes(b)))!;
        if (decide('overlap', e.name, other.line, other.name, `${other.name}, ${place(other)}, needs the place of ${e.field.name}, which is in the project and not in the file.`, [{ value: 'take', label: `Take ${e.field.name} out of the frame` }]) === 'take') { gone.push(e); say(other.line, `${e.field.name} loses its place in the frame. ${e.signal ? 'It stays in the message.' : ''}`.trim()); }
      } else say(m.line, `${e.field.name} is in the project and not in the file. It is kept.`);
    }

    // Who sends and who receives it.
    const sender = m.sender === undefined ? undefined : devices.get(m.sender);
    if (m.sender !== undefined && !sender) { if (undecided.has(m.sender)) open = true; else say(m.line, `Its sender ${m.sender} is not taken over.`); }
    const receiving = [...new Set(m.signals.flatMap((s) => s.receivers))];
    for (const r of receiving) {
      if (undecided.has(r)) open = true;
      else if (!devices.has(r)) say(m.signals.find((s) => s.receivers.includes(r))!.line, `Its receiver ${r} is not ${dbc.nodes.some((n) => n.name === r) ? 'taken over' : 'in the list of nodes'}.`);
      const some = m.signals.filter((s) => s.receivers.includes(r));
      if (some.length < m.signals.length) notes.push({ line: some[0].line, what: 'Receiver of some signals only', text: `${r} receives ${some.length} of the ${m.signals.length} signals of ${m.name}. Here an LRU is a receiver of the whole message.` });
    }
    const publishers = message ? publishersOf(q, message) : [];
    let publisher = sender;
    if (sender && message && !publishers.includes(sender) && (publishers.length || roleOf(q, message.id, sender))) {
      const as = publishers.length ? `${list(publishers)} ${publishers.length === 1 ? 'publishes' : 'publish'} it` : `${sender} receives it, and nobody publishes it,`;
      if (decide('publisher', '', m.line, sender, `${sender} sends ${message.name} in the file. ${as} in the project.`, [{ value: 'take', label: `${sender} publishes it from now on` }, { value: 'keep', label: 'Keep the roles of the project' }]) === 'keep') publisher = undefined;
    }

    const arranged = arrange(m, frame?.layout, matches, gone);
    out ??= arranged.why;
    const leave = () => {
      // No answer would bring it in. One that was given stays, as another one may.
      if (out) plan.conflicts = plan.conflicts.filter((c, i) => i < asked || c.choice);
      q = before;
      subsystem = subsystemBefore;
      for (const n of names) taken.delete(n);
      row.state = out ? 'out' : 'conflict';
      row.details = out ? [{ line: m.line, text: out }] : [];
    };
    if (open || out) { leave(); continue; }

    // Everything is decided: the edits.
    const cycle = attribute(dbc, 'message', m, 'GenMsgCycleTime');
    const ms = typeof cycle?.value === 'number' && cycle.value > 0 ? cycle.value : undefined;
    const rateHz = ms === undefined ? undefined : 1000 / ms;
    addFresh();
    const added = matches.flatMap((x) => (x.unseen ? [x.final!] : []));
    for (const n of names) taken.add(n);
    const carried = matches.flatMap((x) => (x.final ? [x.final.id] : []));
    const text = readable(m.comment);
    let id = message?.id;
    if (!id) {
      if (subsystem === NEW_SUBSYSTEM) {
        const with_ = addSubsystem(q, choices.newSubsystem);
        const s = with_.subsystems.find((x) => plainName(x.name) === plainName(choices.newSubsystem));
        if (s) { q = with_; subsystem = s.id; }
      }
      id = ids.messages();
      q = addDefinition(q, { id, name: work.name, subsystemId: subsystem, ...(text ? { description: text } : {}), signalIds: carried, requirements: [] });
      if (work.name !== m.name) say(m.line, `It is called ${work.name}, because the name ${m.name} is taken.`);
    } else {
      const has = messageById(q, id)!;
      const more = carried.filter((x) => !has.signalIds.includes(x));
      if (more.length) q = editDefinition(explicitMembership(q, id), id, (x) => ({ ...x, signalIds: [...x.signalIds, ...more] }));
      if (text && text !== safeText(has.description ?? '').trim()) { q = editDefinition(q, id, (x) => ({ ...x, description: text })); say(m.line, 'Its description changes.'); }
      if (work.rename && !target?.f.code?.name) { const name = commonName(id, m.name); q = editDefinition(q, id, (x) => ({ ...x, name })); say(m.line, `${has.name} is called ${name} from now on.`); }
    }

    if (!frame) {
      const own = ids.realizations();
      const made: Frame = {
        id: `${own}-F1`, address: hex(m.id), rateHz: rateHz ?? 0, payloadBytes: m.bytes, signalIds: carried, ...(arranged.layout ? { layout: arranged.layout } : {}),
        code: { ...(messageById(q, id)!.name === m.name ? {} : { name: m.name }), bytes: m.bytes },
      };
      const r = { id: own, messageId: id, bus: bus.name, title: '', frames: [made] };
      q = transmit(q, { ...r, title: realizationTitle(q, r) });
      say(m.line, `Sent on ${bus.name} as ${hex(m.id)}, ${plural(m.bytes, 'byte')}, ${ms === undefined ? 'at a rate the file does not give. The rate stays open, as 0 Hz' : `every ${ms} ms`}.`);
    } else {
      const { r } = target!;
      const at = (l: Layout | undefined, e: Entry | undefined) => { const bits = l && e && bitsOf(l, e); const p = bits && dbcPlace(bits, l!.byteOrder !== 'big'); return p && place({ ...p, length: bits!.length }); };
      for (const { sg, entry, final: s } of matches) {
        const name = s?.name ?? entry?.field.name ?? sg.name;
        if (!entry) { if (s && !added.includes(s)) say(sg.line, `${name} gets the place ${place(sg)}.`); continue; }
        if (!sameBits(bitsOf(frame.layout, entry), dbcBits(sg))) { const from = at(frame.layout, entry); say(sg.line, from ? `${name} moves to ${place(sg)}, from ${from}.` : `${name} is at ${place(sg)}. Its byte order was not recorded.`); }
        if (!entry.code) say(sg.line, `${name} gets the encoding ${rawType(sg)}, factor ${sg.scale}, offset ${sg.offset}.`);
        else if (!sameEncoding(entry.code, sg)) say(sg.line, `${name} is encoded as ${rawType(sg)}, factor ${sg.scale}, offset ${sg.offset}. It was ${entry.code.raw}, factor ${entry.code.scale ?? 1}, offset ${entry.code.offset ?? 0}.`);
      }
      const resized = frame.payloadBytes !== m.bytes || (frame.code !== undefined && frame.code.bytes !== m.bytes);
      const renamed = work.rename && frame.code?.name;
      const lost = new Set(gone.map((e) => e.signal?.id));
      const member = frameSignals(q, r, frame).signalIds.filter((x) => !lost.has(x));
      const carries = [...new Set([...member, ...carried])];
      const recount = lost.size > 0 || (frame.signalIds !== undefined && carries.length !== frame.signalIds.length);
      if (arranged.layout !== frame.layout || resized || renamed || recount) {
        if (resized) say(m.line, `Its length becomes ${plural(m.bytes, 'byte')}, from ${frame.payloadBytes ?? 'one that was not set'}.`);
        if (renamed) say(m.line, `Code calls it ${m.name} from now on.`);
        q = editEncoding(q, r.id, 'definition', (fs) => fs.map((f) => (f.id !== frame.id ? f : {
          ...f, payloadBytes: m.bytes, ...(arranged.layout ? { layout: arranged.layout } : {}), code: { ...f.code, bytes: m.bytes, ...(renamed ? { name: m.name } : {}) }, ...(recount ? { signalIds: carries } : {}),
        })));
      }
      /** For this LRU alone where its interface permits that, and otherwise in the definition. */
      const set = (setting: 'address' | 'rate', values: Parameters<typeof setFrameFor>[4]) => {
        const reach = frameReach(q, frame.id, setting);
        const only = !!reach?.permitted;
        out ??= reachProblem(reach, only, setting);
        q = setFrameFor(q, frame.id, setting, only, values);
        return only && reach!.uses.installations.length > 1 ? ` This is for ${reach!.lru} only.` : '';
      };
      if (target!.id !== m.id) { const whose = set('address', addressChange(bus, frame, hex(m.id))); say(m.line, `Its ID becomes ${hex(m.id)}, from ${target!.id === undefined ? 'none' : hex(target!.id)}.${whose}`); }
      if (ms !== undefined && !(frame.rateHz > 0 && Math.abs(1000 / frame.rateHz - ms) < 1e-6)) { const whose = set('rate', { rateHz: rateHz! }); say(cycle!.line, `It is sent every ${ms} ms, ${frame.rateHz > 0 ? `not at ${frame.rateHz} Hz` : 'which was not set'}.${whose}`); }
    }

    const mid = id;
    if (publisher && roleOf(q, mid, publisher) !== 'P') {
      q = publish(unsubscribe(q, publishers.map((device) => ({ messageId: mid, device }))), [{ messageId: mid, device: publisher }]);
      say(m.line, `${publisher} publishes it.${publishers.length ? ` ${list(publishers)} no longer ${publishers.length === 1 ? 'does' : 'do'}.` : ''}`);
    }
    const receivers = [...new Set(receiving.flatMap((r) => devices.get(r) ?? []))];
    const each = receiversOf(m);
    const joining = receivers.filter((device) => roleOf(q, mid, device) === '');
    for (const r of each) {
      const device = devices.get(r);
      if (!device) receipt(row, r, r, 'no', dbc.nodes.some((n) => n.name === r) ? 'Its node is not taken over.' : 'It is not in the list of nodes.');
      else if (roleOf(q, mid, device) === 'P') receipt(row, r, device, 'no', 'It publishes the message, and an LRU has one role in a message.');
      else if (roleOf(q, mid, device) === 'S') receipt(row, r, device, 'has');
    }
    if (joining.length) {
      const join = (devices: string[]) => subscribe(q, devices.map((device) => ({ messageId: mid, device })));
      const left = newUnavailable(q, join(joining));
      const joined: string[] = [];
      for (const r of each) {
        const device = devices.get(r);
        if (!device || !joining.includes(device)) continue;
        const why = left.find((x) => x.device === device)?.why;
        const off = choices.without.includes(receiverKey(row, r));
        receipt(row, r, device, why ? 'no' : off ? 'off' : 'add', why);
        if (!why && !off) joined.push(device);
        else if (!why) say(m.line, `${device} is named as a receiver and is not made one, as you chose.`);
      }
      if (joined.length) q = join(joined);
      if (joined.length) say(m.line, `${list(joined)} ${joined.length === 1 ? 'receives' : 'receive'} it.`);
      notes.push(...left.map((x) => notSubscribed(m.line, x)));
    }
    for (const d of receivers) if (roleOf(q, mid, d) === 'P') say(m.line, `${d} is also a receiver of it in the file. An LRU here has one role in a message.`);
    if (!publisher && !publishers.length) say(m.line, 'The file names no sender that is taken over, so its publisher stays open.');

    // What the edits do to definitions that others use too.
    const [was, is] = [before.records, q.records];
    if (was && is && was.definitions !== is.definitions) {
      const { released, shared } = definitionChanges(was, is);
      const nameOf = (r: DefinitionRevision) => `${r.name} ${r.label}`;
      const other = [...released, ...shared].flatMap((x) => (given.get(x.before.id) ?? []).filter((g) => g.messageId !== mid && contradicts(x.before, x.after, g.encodingId)).map((g) => ({ g, x })))[0];
      if (released.length) out ??= `The file changes ${list(released.map((x) => nameOf(x.before)))}, which ${released.length === 1 ? 'is' : 'are'} released and cannot be changed. Make a new revision in Messages first.`;
      else if (other) out ??= `The file has ${other.g.m.name} in line ${other.g.m.line} otherwise. Both are ${nameOf(other.x.before)} in the project, which all its LRUs share.`;
      else if (shared.length) {
        const using = new Set(shared.map((x) => x.before.id));
        const senders = is.messages.filter((x) => using.has(x.definition)).map((x) => (x.publisher === undefined ? 'nobody yet' : q.devices.find((d) => d.uid === x.publisher)?.id ?? x.publisher));
        decide('shared', '', m.line, m.name, `The file changes ${list(shared.map((x) => nameOf(x.before)))}, which ${senders.length > 1 ? `${list(senders)} send` : 'a description or another revision goes by'}.`,
          [{ value: 'all', label: senders.length > 1 ? `Change it for all ${senders.length} of them` : 'Change it' }]);
      }
    }
    if (open || out) { leave(); continue; }
    const sent = is?.messages.find((x) => x.id === mid);
    if (sent && message) given.set(sent.definition, [...(given.get(sent.definition) ?? []), { m, messageId: mid, encodingId: is!.realizations.find((r) => r.id === target?.r.id)?.encodingId }]);

    row.details = details;
    row.state = !message ? 'new' : q === before ? 'same' : 'changed';
    plan.notes.push(...notes);
  }

  // Nor is a table asked about whose messages are all left out for another reason.
  plan.conflicts = plan.conflicts.filter((c) => c.choice || !tableOf.get(c.key)?.every((m) => rowOf.get(m)!.state === 'out'));
  // A message further down can change what one above it was judged by.
  const { project, left } = withoutUnavailable(base, q);
  // The subsystem that was chosen for the new messages is that of the new LRUs too (issue 381). Those that exist keep theirs.
  const had = new Set(base.devices.map((d) => d.id));
  plan.project = subsystem && project.subsystems.some((s) => s.id === subsystem) && project.devices.some((d) => !had.has(d.id))
    ? { ...project, devices: project.devices.map((d) => (had.has(d.id) ? d : { ...d, subsystemId: subsystem })) }
    : project;
  plan.notes.push(...left.map((x) => notSubscribed(plan.rows.find((r) => r.kind === 'message' && r.name === x.name)?.line ?? 1, x)));
  plan.receivers = dbc.messages.flatMap((m) => {
    const row = rowOf.get(m)!;
    return receiversOf(m).map((r): Receiver => {
      const lru = devices.get(r) ?? r;
      const why = row.state === 'out' ? 'The message is left out.' : row.state === 'conflict' ? 'The message waits for your decision.' : left.find((x) => x.name === row.name && x.device === lru)?.why;
      if (why) receipt(row, r, lru, 'no', why);
      return receipts.get(receiverKey(row, r))!;
    });
  });
  plan.notes.sort((a, b) => a.line - b.line);
  plan.kept = frames.filter((x) => !claimed.has(x.f.id)).map((x) => `${messageById(base, x.r.messageId)?.name ?? x.r.messageId}${x.id === undefined ? '' : `, ${hex(x.id)}`}`);
  return plan;
}
