/**
 * Reads a DBC file. It says what the file states and nothing about the project. A line that is not understood, or that
 * holds something with no place in what is returned, becomes a note with its number: nothing is dropped in silence.
 */

/** Something in the file that is not taken over. `what` is the kind, to list many of them together. */
export interface Note {
  line: number;
  what: string;
  text: string;
}

export interface Attribute {
  value: string | number;
  line: number;
}
interface Described {
  line: number;
  name: string;
  comment?: string;
  attributes: Map<string, Attribute>;
}
export interface DbcSignal extends Described {
  /** As in the file: the least significant bit for Intel order, the most significant one for Motorola. */
  start: number;
  length: number;
  intel: boolean;
  signed: boolean;
  /** Set when SIG_VALTYPE_ says that the bits are a floating-point number. */
  float?: 32 | 64;
  scale: number;
  offset: number;
  min: number;
  max: number;
  unit: string;
  receivers: string[];
  /** M, m3 or m3M. */
  multiplex?: string;
  values?: { value: number; text: string }[];
  valuesLine?: number;
}
export interface DbcMessage extends Described {
  id: number;
  extended: boolean;
  bytes: number;
  sender?: string;
  signals: DbcSignal[];
}
export type DbcNode = Described;
export interface Definition {
  line: number;
  type: string;
  choices?: string[];
  default?: string | number;
}
export type Owner = 'network' | 'node' | 'message' | 'signal' | 'other';
export interface Dbc {
  version: string;
  nodes: DbcNode[];
  messages: DbcMessage[];
  attributes: Map<string, Attribute>;
  /** By `owner/name`. */
  definitions: Map<string, Definition>;
  notes: Note[];
}

/** The name that stands for nobody. */
export const NOBODY = 'Vector__XXX';
const LOOSE_SIGNALS = 'VECTOR__INDEPENDENT_SIG_MSG';
export const EXTENDED = 0x80000000;
export const MAX_ID = { standard: 0x7ff, extended: 0x1fffffff };

interface Token {
  kind: 'text' | 'number' | 'word' | 'sign' | 'bad';
  value: string;
  line: number;
  /** The first of its line. */
  first: boolean;
}

/** Statements with no place in the workbench, by keyword, with what they are. */
const UNUSED: Record<string, string> = {
  EV_: 'Environment variable', ENVVAR_DATA_: 'Environment variable', EV_DATA_: 'Environment variable', SGTYPE_: 'Signal type', SGTYPE_VAL_: 'Signal type', SIG_TYPE_REF_: 'Signal type', SIGTYPE_VALTYPE_: 'Signal type',
  BA_DEF_SGTYPE_: 'Attribute of a signal type', BA_SGTYPE_: 'Attribute of a signal type', SIG_GROUP_: 'Signal group', CAT_DEF_: 'Category', CAT_: 'Category', FILTER: 'Filter',
  BA_DEF_REL_: 'Attribute of a relation', BA_DEF_DEF_REL_: 'Attribute of a relation', BA_REL_: 'Attribute of a relation', BU_SG_REL_: 'Relation', BU_EV_REL_: 'Relation', BU_BO_REL_: 'Relation',
};
const USED = ['VERSION', 'NS_', 'BS_', 'BU_', 'BO_', 'SG_', 'BO_TX_BU_', 'VAL_TABLE_', 'VAL_', 'SIG_VALTYPE_', 'SG_MUL_VAL_', 'CM_', 'BA_DEF_', 'BA_DEF_DEF_', 'BA_'];
const KEYWORDS = new Set([...USED, ...Object.keys(UNUSED)]);

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  const pattern = /(\s+)|"((?:\\"|[^"])*)"|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)(?![A-Za-z_])|([A-Za-z_][A-Za-z0-9_]*)|([:;|@()[\],+-])|([^\s:;|@()[\],"]+|")/gy;
  let line = 1;
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    if (m[1] === undefined) {
      const kind = m[2] !== undefined ? 'text' : m[3] !== undefined ? 'number' : m[4] !== undefined ? 'word' : m[5] !== undefined ? 'sign' : 'bad';
      const value = m[2] !== undefined ? m[2].replace(/\\"/g, '"').replace(/\r\n?/g, '\n') : m[0];
      out.push({ kind, value, line, first: line !== last });
    }
    line += m[0].match(/\r\n|\r|\n/g)?.length ?? 0;
    if (m[1] === undefined) last = line;
  }
  return out;
}

class Unread extends Error {
  constructor(readonly line: number, message: string) { super(message); }
}

class Reader {
  at = 0;
  constructor(readonly tokens: Token[]) {}
  get now(): Token | undefined { return this.tokens[this.at]; }
  /** Whether a new statement starts here. */
  get starts() { const t = this.now; return !t || (t.first && t.kind === 'word' && KEYWORDS.has(t.value)); }
  private fail(wanted: string): never {
    const t = this.now;
    throw new Unread(t?.line ?? this.tokens[this.tokens.length - 1]?.line ?? 1, t && !this.starts ? `Expected ${wanted}, found ${t.value.slice(0, 40)}.` : `Expected ${wanted}, and the statement ends.`);
  }
  private take(kind: Token['kind'], wanted: string): Token {
    const t = this.now;
    if (!t || t.kind !== kind || this.starts) this.fail(wanted);
    this.at++;
    return t;
  }
  word = (wanted: string) => this.take('word', wanted).value;
  text = (wanted: string) => this.take('text', wanted).value;
  number(wanted: string): number {
    const n = Number(this.take('number', wanted).value);
    return Number.isFinite(n) ? n : this.fail(wanted);
  }
  whole(wanted: string): number {
    const n = this.number(wanted);
    if (!Number.isSafeInteger(n) || n < 0) { this.at--; this.fail(wanted); }
    return n;
  }
  is = (value: string) => !!this.now && this.now.kind !== 'text' && this.now.value === value;
  accept(value: string): boolean { const yes = this.is(value); if (yes) this.at++; return yes; }
  sign(value: string): void { if (!this.accept(value)) this.fail(value); }
  /** Every line up to where the next statement starts. */
  skip(): number[] {
    const lines = new Set<number>();
    while (!this.starts) lines.add(this.tokens[this.at++].line);
    return [...lines];
  }
}

export function parseDbc(source: string): Dbc {
  const r = new Reader(tokenize(source.replace(/^\uFEFF/, '')));
  const dbc: Dbc = { version: '', nodes: [], messages: [], attributes: new Map(), definitions: new Map(), notes: [] };
  const note = (line: number, what: string, text: string) => void dbc.notes.push({ line, what, text });
  const byId = new Map<number, DbcMessage>();
  /** Raw IDs of messages that are not taken over, and for that reason not missed. */
  const dropped = new Set<number>();
  const tables = new Map<string, { value: number; text: string }[]>();
  let open: DbcMessage | 'dropped' | undefined;

  const messageAt = (raw: number, line: number): DbcMessage | undefined => {
    const m = byId.get(raw);
    if (!m) note(line, dropped.has(raw) ? 'Belongs to a message that is not read' : 'Refers to what the file does not have', `Message ${raw} ${dropped.has(raw) ? 'is not read' : 'is not in the file'}.`);
    return m;
  };
  const signalAt = (raw: number, name: string, line: number): DbcSignal | undefined => {
    const m = messageAt(raw, line);
    const s = m?.signals.find((x) => x.name === name);
    if (m && !s) note(line, 'Refers to what the file does not have', `Signal ${name} is not in ${m.name}.`);
    return s;
  };
  const nodeAt = (name: string, line: number): DbcNode | undefined => {
    const n = dbc.nodes.find((x) => x.name === name);
    if (!n) note(line, 'Refers to what the file does not have', `Node ${name} is not in the list of nodes.`);
    return n;
  };
  const pairs = () => {
    const out: { value: number; text: string }[] = [];
    while (!r.is(';')) {
      const value = r.number('a value');
      if (!Number.isSafeInteger(value)) throw new Unread(r.tokens[r.at - 1].line, `Value ${value} is not a whole number that can be kept exactly.`);
      if (out.some((x) => x.value === value)) throw new Unread(r.tokens[r.at - 1].line, `Value ${value} is there twice.`);
      out.push({ value, text: r.text('the text of a value') });
    }
    return out;
  };
  /** Which record a comment or an attribute is for. The outer undefined says that it is for the file. */
  const subject = (line: number): { of?: Described; owner: Owner } => {
    if (r.accept('BU_')) return { of: nodeAt(r.word('a node'), line), owner: 'node' };
    if (r.accept('BO_')) return { of: messageAt(r.whole('a message ID'), line), owner: 'message' };
    if (r.accept('SG_')) return { of: signalAt(r.whole('a message ID'), r.word('a signal'), line), owner: 'signal' };
    if (r.accept('EV_')) { note(line, 'Environment variable', `${r.word('a name')} has no place in the workbench.`); return { owner: 'other' }; }
    return { owner: 'network' };
  };

  const statements: Record<string, (line: number) => void> = {
    VERSION() { dbc.version = r.text('a version'); },
    NS_() {
      r.sign(':');
      // The names of keywords that the file may use, one to a line.
      while (r.now?.kind === 'word' && r.now.first && (r.tokens[r.at + 1]?.first ?? true)) r.at++;
    },
    BS_(line) {
      r.sign(':');
      if (!r.starts) { r.skip(); note(line, 'Bit timing', 'Bit timing in BS_ is not used. Set the bit rate on the bus.'); }
    },
    BU_() {
      r.sign(':');
      while (!r.starts) {
        const line = r.now!.line;
        const name = r.word('the name of a node');
        if (name === NOBODY) continue;
        if (dbc.nodes.some((n) => n.name === name)) note(line, 'There twice', `Node ${name} is listed twice.`);
        else dbc.nodes.push({ line, name, attributes: new Map() });
      }
    },
    VAL_TABLE_(line) {
      const name = r.word('the name of a value table');
      const values = pairs();
      r.sign(';');
      const had = tables.get(name);
      if (had && JSON.stringify(had) !== JSON.stringify(values)) note(line, 'There twice', `Value table ${name} is there twice, with other values. The first one is used.`);
      else tables.set(name, values);
      note(line, 'Value table of its own', `${name} is not kept as a table. Its values are taken where a signal uses them.`);
    },
    BO_(line) {
      open = 'dropped';
      const raw = r.whole('a message ID');
      dropped.add(raw);
      const name = r.word('the name of the message');
      r.sign(':');
      const bytes = r.whole('the length of the message');
      const sender = r.starts ? undefined : r.word('the sender');
      if (name === LOOSE_SIGNALS) return note(line, 'Signals without a message', 'Signals that are in no message have no place on a bus.');
      const extended = raw >= EXTENDED;
      const id = extended ? raw - EXTENDED : raw;
      const most = extended ? MAX_ID.extended : MAX_ID.standard;
      if (id > most) return note(line, 'Message ID that cannot be sent', `${name} has the ID 0x${id.toString(16).toUpperCase()}, above the largest ${extended ? '29' : '11'}-bit one.`);
      const twin = byId.get(raw);
      if (twin) return note(line, 'There twice', `${name} has the same ID as ${twin.name} in line ${twin.line}. Only that one is read.`);
      dropped.delete(raw);
      open = { line, name, id, extended, bytes, ...(sender && sender !== NOBODY ? { sender } : {}), signals: [], attributes: new Map() };
      byId.set(raw, open);
      dbc.messages.push(open);
    },
    SG_(line) {
      const name = r.word('the name of the signal');
      const multiplex = r.is(':') ? undefined : r.word('a colon');
      r.sign(':');
      const start = r.whole('the start bit');
      r.sign('|');
      const length = r.whole('the length');
      r.sign('@');
      const order = r.tokens[r.at]?.value;
      // "1+" can stand without a blank, and so can "1-".
      const joined = /^([01])$/.exec(order ?? '');
      if (!joined) throw new Unread(line, 'Expected the byte order, 0 or 1.');
      r.at++;
      const signed = r.accept('-');
      if (!signed) r.sign('+');
      r.sign('(');
      const scale = r.number('the factor');
      r.sign(',');
      const offset = r.number('the offset');
      r.sign(')'); r.sign('[');
      const min = r.number('the minimum');
      r.sign('|');
      const max = r.number('the maximum');
      r.sign(']');
      const unit = r.text('the unit');
      const receivers: string[] = [];
      while (!r.starts) { if (!r.accept(',')) { const x = r.word('a receiver'); if (x !== NOBODY) receivers.push(x); } }
      if (!open) throw new Unread(line, 'The signal is in no message.');
      if (open === 'dropped') return note(line, 'Belongs to a message that is not read', `Signal ${name}.`);
      if (open.signals.some((s) => s.name === name)) throw new Unread(line, `${open.name} has two signals called ${name}. Only the first one is read.`);
      open.signals.push({ line, name, start, length, intel: joined[1] === '1', signed, scale, offset, min, max, unit, receivers, ...(multiplex ? { multiplex } : {}), attributes: new Map() });
    },
    BO_TX_BU_(line) {
      const m = messageAt(r.whole('a message ID'), line);
      r.sign(':');
      const names: string[] = [];
      while (!r.is(';')) if (!r.accept(',')) names.push(r.word('a node'));
      r.sign(';');
      const more = names.filter((x) => x !== m?.sender && x !== NOBODY);
      if (m && more.length) note(line, 'More than one sender', `${m.name} is also sent by ${more.join(', ')}. A message here has one publisher, ${m.sender ? `and ${m.sender} is taken` : 'and the file names none first'}.`);
    },
    VAL_(line) {
      if (r.now?.kind === 'word' && !r.starts) {
        note(line, 'Environment variable', `The values of ${r.word('a name')} have no place in the workbench.`);
        pairs(); r.sign(';');
        return;
      }
      const s = signalAt(r.whole('a message ID'), r.word('a signal'), line);
      let values;
      if (r.now?.kind === 'word' && !r.starts) {
        const name = r.word('a value table');
        values = tables.get(name);
        if (!values) throw new Unread(line, `Value table ${name} is not in the file.`);
      } else values = pairs();
      r.sign(';');
      if (!s) return;
      if (s.values) throw new Unread(line, `${s.name} has two lists of values. Only the first one is read.`);
      s.values = values;
      s.valuesLine = line;
    },
    SIG_VALTYPE_(line) {
      const s = signalAt(r.whole('a message ID'), r.word('a signal'), line);
      r.accept(':');
      const type = r.whole('the kind of number');
      r.sign(';');
      if (!s || type === 0) return;
      const bits = type === 1 ? 32 : type === 2 ? 64 : undefined;
      if (bits === undefined || s.length !== bits) throw new Unread(line, `${s.name} has ${s.length} bits, which is not a floating-point number of kind ${type}.`);
      s.float = bits;
    },
    SG_MUL_VAL_(line) {
      const s = signalAt(r.whole('a message ID'), r.word('a signal'), line);
      if (s) s.multiplex ??= 'm';
      while (r.now && !r.is(';') && !r.starts) r.at++;
      r.sign(';');
      note(line, 'Multiplexing', `Ranges of a multiplexer${s ? ` for ${s.name}` : ''} have no place in the workbench.`);
    },
    CM_(line) {
      const { of, owner } = subject(line);
      const text = r.text('a comment');
      r.sign(';');
      if (owner === 'network') note(line, 'Comment on the whole file', 'It has no place in the workbench.');
      if (of?.comment !== undefined) throw new Unread(line, `${of.name} has two comments. Only the first one is read.`);
      if (of) of.comment = text;
    },
    BA_DEF_(line) {
      const owner = r.accept('BU_') ? 'node' : r.accept('BO_') ? 'message' : r.accept('SG_') ? 'signal' : r.accept('EV_') ? 'other' : 'network';
      const name = r.text('the name of an attribute');
      const type = r.word('the type of an attribute');
      if (!['INT', 'HEX', 'FLOAT', 'STRING', 'ENUM'].includes(type)) throw new Unread(line, `${type} is not a type of attribute.`);
      const choices: string[] = [];
      while (!r.is(';')) { if (type === 'ENUM') { if (!r.accept(',')) choices.push(r.text('a choice')); } else r.number('a limit'); }
      r.sign(';');
      dbc.definitions.set(`${owner}/${name}`, { line, type, ...(type === 'ENUM' ? { choices } : {}) });
    },
    BA_DEF_DEF_(line) {
      const name = r.text('the name of an attribute');
      const value = r.now?.kind === 'text' ? r.text('a value') : r.number('a value');
      r.sign(';');
      const defined = [...dbc.definitions].filter(([key]) => key.endsWith(`/${name}`) && key.indexOf('/') === key.length - name.length - 1);
      if (!defined.length) throw new Unread(line, `The attribute ${name} is not defined.`);
      for (const [key, d] of defined) dbc.definitions.set(key, { ...d, default: value });
    },
    BA_(line) {
      const name = r.text('the name of an attribute');
      const { of, owner } = subject(line);
      let value = r.now?.kind === 'text' ? r.text('a value') : r.number('a value');
      r.sign(';');
      const d = dbc.definitions.get(`${owner}/${name}`);
      if (!d) { if (owner !== 'other') note(line, 'Attribute that is not defined', `${name} is used here without a definition.`); return; }
      if (d.choices && typeof value === 'number') {
        const choice = d.choices[value];
        if (choice === undefined) throw new Unread(line, `${name} has no choice ${value}.`);
        value = choice;
      }
      if (owner === 'network') dbc.attributes.set(name, { value, line });
      else of?.attributes.set(name, { value, line });
    },
  };

  while (r.now) {
    const { line, value, kind } = r.now;
    if (!r.starts) { for (const l of r.skip()) note(l, 'Not understood', 'This line starts no statement of a DBC file.'); continue; }
    r.at++;
    if (kind === 'word' && UNUSED[value]) { r.skip(); note(line, UNUSED[value], `${value} has no place in the workbench.`); continue; }
    if (value !== 'SG_' && value !== 'BO_') open = undefined;
    try {
      statements[value](line);
      const { value: found } = r.now ?? { value: '' };
      for (const l of r.skip()) note(l, 'Not understood', `${found.slice(0, 40)} does not belong to the statement ${value} before it.`);
    } catch (e) {
      if (!(e instanceof Unread)) throw e;
      note(e.line, 'Not understood', e.message);
      for (const l of new Set([line, ...r.skip()])) if (l !== e.line) note(l, 'Not understood', `Part of the statement ${value} in line ${line}, which could not be read.`);
    }
  }
  longNames(dbc);
  return dbc;
}

/** Tools that hold names to 32 characters keep the whole one in an attribute. */
export const LONG_NAME = { node: 'SystemNodeLongSymbol', message: 'SystemMessageLongSymbol', signal: 'SystemSignalLongSymbol' } as const;
function longNames(dbc: Dbc): void {
  const whole = (x: Described, key: string) => { const v = x.attributes.get(key)?.value; return typeof v === 'string' && /^[A-Za-z_]\w*$/.test(v) ? v : x.name; };
  const nodes = new Map(dbc.nodes.map((n) => [n.name, whole(n, LONG_NAME.node)]));
  for (const n of dbc.nodes) n.name = nodes.get(n.name)!;
  for (const m of dbc.messages) {
    m.name = whole(m, LONG_NAME.message);
    if (m.sender) m.sender = nodes.get(m.sender) ?? m.sender;
    for (const s of m.signals) { s.name = whole(s, LONG_NAME.signal); s.receivers = s.receivers.map((x) => nodes.get(x) ?? x); }
  }
}

/** The value of an attribute: what is set on the record, or else the default. */
export function attribute(dbc: Dbc, owner: Owner, of: { attributes: Map<string, Attribute> }, name: string): Attribute | undefined {
  const d = dbc.definitions.get(`${owner}/${name}`);
  const own = of.attributes.get(name);
  return own ?? (d?.default === undefined || d.default === '' ? undefined : { value: typeof d.default === 'number' && d.choices ? d.choices[d.default] ?? '' : d.default, line: d.line });
}
