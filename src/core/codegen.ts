import { analogCode, type AnalogCodeMessage } from './analogCode';
import type { Bus, Frame, Project, Realization, Signal } from './model/types';
import { byteOrderOf, orderComment } from './byteOrder';
import { recordsOf } from './codeInstances';
import { enumClash, enumEntries, namedEnum, sameEnum } from './codeEnums';
import { refusedName } from './codeNames';
import { payloadEnum, sharedPayloads, type SharedPayloads } from './codePayloads';
import { assessFrame, boundsProblems } from './encoding';
import { addressTwins, beside00, codeEntries, frameAddress, frameName, frameProblem, frameSignals, sourcesDiffer, wordOn } from './frames';
import { FILTERS } from './jinja';
import { once } from './once';
import { overlaps } from './layout';
import { parseAddress } from './protocols/read';
import { addressCode, addressesClash, addressNormal, addressProblem, addressWords, carriesChannels, carriesFrames, withBusTypes } from './protocols';
import { busByName, messageById } from './routing';
import type { CodeLanguage } from './codeTemplates';
import { fromSource } from './sources';

/**
 * Builds the context a header template sees: one message per frame that is
 * complete and valid. Frames left out are listed with the reason, and a header
 * that is missing any of them says so in a banner. So does one with a frame that
 * is valid code but wrong in the design, which is kept for a look at the output.
 */

export type StructMode = 'values' | 'raw';

export interface CodegenField {
  name: string;
  type: string;
  unit: string;
  start_bit: number;
  bit_length: number;
  scale: number;
  offset: number;
  note: string;
}

export interface CodegenMessage {
  name: string;
  icd_id: string;
  id: string;
  rate_hz: number;
  bytes: number;
  fields: CodegenField[];
  /** The shared struct with the same fields. '' when it has one of its own. */
  payload: string;
  /** A sentence for each other word with the same label that only the SDI tells from this one. */
  shares: string[];
}

export interface CodegenEnum {
  name: string;
  values: { name: string; value: number }[];
  /** The shared enumeration with the same values. '' when it is declared here. */
  payload: string;
}

export interface CodegenContext {
  icd: { source: string };
  bus: { name: string; ident: string; namespace: string };
  language: CodeLanguage;
  /** Files of shared payloads that the header needs. */
  includes: string[];
  enums: CodegenEnum[];
  messages: CodegenMessage[];
  /** Messages on an analog link, which have channels in place of frames. Empty on a bus. */
  analog: AnalogCodeMessage[];
}

const INTS: Record<string, string> = {
  u8: 'uint8_t', u16: 'uint16_t', u32: 'uint32_t', u64: 'uint64_t',
  i8: 'int8_t', i16: 'int16_t', i32: 'int32_t', i64: 'int64_t',
};
const PRIMITIVE = new Set(['float', 'double', 'bool', ...Object.keys(INTS)]);
export const isBasicType = (type: string) => PRIMITIVE.has(type);

/** Identifier for code: CAN-A becomes CAN_A. */
export const busIdent = (name: string) => name.replace(/[^A-Za-z0-9_]/g, '_');
/** What the bus is called in lower case, as the namespace in C++ and in the name of the file: can_a. */
export const busNamespace = (name: string) => busIdent(name).toLowerCase();

/** Why the header of one language cannot use what it makes of a bus name, with another name to use, or undefined when it can. */
export function busNameProblem(buses: Bus[], name: string, cpp: boolean): string | undefined {
  const made = cpp ? busNamespace(name) : busIdent(name);
  const why = refusedName(made, cpp, cpp ? 'namespace' : 'prefix');
  if (!why) return undefined;
  const base = /^[0-9]/.test(made) ? `BUS-${name}` : `${name}-BUS`;
  let other = base;
  for (let n = 2; buses.some((b) => busNamespace(b.name) === busNamespace(other)); n++) other = `${base}-${n}`;
  return `${name} gives the ${cpp ? `C++ header the namespace ${made}` : `names in the C header the start ${made}_`}, which cannot be used: ${why}. Rename the bus, for example to ${other}.`;
}

/** What a frame is called in code: by its own name, or by that of its message, told apart when there are several. */
export const frameCodeName = (r: { frames: unknown[] }, f: Frame, message: string) => f.code?.name ?? (r.frames.length > 1 ? `${message}_${busIdent(f.label ?? f.id)}` : message);

/** What the names of all frames rest on, worked out once for each version of the project: every bus asks. */
const namedBy = once((p: Project) => {
  const records = recordsOf(p);
  const revisions = new Map(records?.definitions.flatMap((x) => x.revisions.map((r, order) => [r.id, { definition: x.id, order }] as const)));
  const onBus = new Map<string, Realization[]>();
  for (const r of p.realizations) { const same = onBus.get(r.bus); if (same) same.push(r); else onBus.set(r.bus, [r]); }
  return {
    onBus,
    published: new Map(records?.messages.map((m) => [m.id, revisions.get(m.definition)])),
    ownAddress: new Set(records?.realizations.flatMap((r) => r.frames.filter((f) => f.of !== undefined && f.address !== undefined).map((f) => f.id))),
    messageNames: new Map(p.messages.map((m) => [m.id, m.name])),
  };
});

/**
 * What each frame on a bus is called in code, by frame ID. One LRU can send two messages of one definition, as with two
 * IDs: one of them keeps the name, and each other one ends in its ID or label. Which one keeps it follows from the
 * records and not from their order: the one of the earliest revision, then one without an ID of its own, then the lowest
 * message ID. `beside` is the frame that kept the name.
 */
export function frameNames(p: Project, busName: string, examples = false): Map<string, { name: string; beside?: string }> {
  const out = new Map<string, { name: string; beside?: string }>();
  const bus = busByName(p, busName);
  const { onBus, published, ownAddress, messageNames } = namedBy(p);
  const here = onBus.get(busName) ?? [];
  const groups = new Map<string, { r: Realization; f: Frame; order: number }[]>();
  for (const r of here.filter((x) => examples || !x.example)) {
    const from = published.get(r.messageId);
    for (const f of r.frames) {
      if (!f.layout || !f.code) continue;
      const name = frameCodeName(r, f, messageNames.get(r.messageId) ?? r.messageId);
      out.set(f.id, { name });
      if (!from) continue;
      const key = JSON.stringify([from.definition, name]);
      groups.set(key, [...(groups.get(key) ?? []), { r, f, order: from.order }]);
    }
  }
  const byId = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  for (const all of groups.values()) {
    const [first, ...others] = [...all].sort((a, b) => Number(!!a.r.example) - Number(!!b.r.example) || a.order - b.order
      || Number(ownAddress.has(a.f.id)) - Number(ownAddress.has(b.f.id)) || byId(a.r.messageId, b.r.messageId) || byId(a.f.id, b.f.id));
    // Two frames of one message are for whoever made the layout to tell apart.
    const later = others.filter((x) => x.r.messageId !== first.r.messageId);
    const endOf = (f: Frame) => { const address = frameAddress(bus, f); return address && bus ? busIdent(addressCode(bus, address)) : undefined; };
    for (const x of later) {
      const end = endOf(x.f);
      const alone = end && later.filter((y) => endOf(y.f) === end).length === 1;
      out.set(x.f.id, { name: `${out.get(first.f.id)!.name}_${alone ? end : busIdent(x.f.id)}`, beside: first.f.id });
    }
  }
  // One label can be two words, told apart by their SDI. The one without an SDI or with the lowest keeps the name.
  const words = (bus ? here.flatMap((x) => x.frames) : []).flatMap((f) => { const now = out.get(f.id); return now ? [{ f, now, sdi: wordOn(bus!, f)?.source ?? '' }] : []; });
  const lowest = new Map<string, string>();
  for (const { now, sdi } of words) lowest.set(now.name, [lowest.get(now.name) ?? sdi, sdi].sort()[0]);
  for (const { f, now, sdi } of words) {
    if (sdi === lowest.get(now.name)) continue;
    const [, label, end] = /^(Label_[0-7]+)?(.*)$/.exec(now.name)!;
    out.set(f.id, { ...now, name: label ? `${label}_SDI_${sdi}${end}` : `${end}_SDI_${sdi}` });
  }
  return out;
}

export const headerFileName = (busName: string, lang: CodeLanguage) =>
  'icd_' + busNamespace(busName) + (lang === 'c' ? '.h' : '.hpp');

/** Other buses that would have the same name in code. */
export const sameInCode = (p: Project, bus: Pick<Bus, 'name'>): Bus[] => p.buses.filter((b) => b.name !== bus.name && busNamespace(b.name) === busNamespace(bus.name));
export const sameInCodeText = (a: Pick<Bus, 'name'>, b: Pick<Bus, 'name'>) => `${a.name} and ${b.name} both become ${busIdent(a.name)} in code. Rename one of them.`;

/** Buses that carry at least one realization, in project order. */
export function codegenBuses(project: Project): Bus[] {
  return project.buses.filter((b) => project.realizations.some((r) => r.bus === b.name));
}

/** "A", "A and B", "A, B and C". */
export function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

export interface Definition {
  frameId: string;
  realizationId: string;
  messageId: string;
  /** "AirData_Status, frame 2" */
  title: string;
  /**
   * Omitted: incomplete, or an example. Blocked: complete, but it would not be valid code. Draft: in the header, but
   * Checks has an error against its ID or its encoding, so the header is not fit for use.
   */
  state: 'included' | 'draft' | 'omitted' | 'blocked';
  example: boolean;
  /** Why it was left out, or what is wrong with it. */
  notes: string[];
}

export interface GeneratedHeader {
  context: CodegenContext;
  definitions: Definition[];
  /** Problems with the bus as a whole. */
  problems: string[];
  /** Every active frame is in and nothing is an example: fit to build against. */
  ready: boolean;
}

export interface CodegenOptions {
  /** Include example layouts, for a look at the output. The header is then marked as not for use. */
  examples?: boolean;
  /** What the header says it comes from, in place of the working copy. */
  source?: string;
  /** Take the structs that installations share from headers of their own, see codePayloads.ts. */
  shared?: boolean;
}

/** A frame as the header has it, for the shared payloads. */
export interface HeaderPart {
  frameId: string;
  message: CodegenMessage;
  /** The signals whose enumerations it uses, by the type as it is written in the header. */
  enums: Map<string, Signal>;
}

/** Whether the header has it, right or wrong. */
const isShown = (d: Definition) => d.state === 'included' || d.state === 'draft';

const isIdentifier = (s: string, cpp: boolean) => !refusedName(s, cpp);

/** Text that goes in a comment must not be able to end it. */
export const comment = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/\*\//g, '* /').replace(/\\/g, '/');

export function generateHeader(project: Project, busName: string, lang: CodeLanguage, mode: StructMode, options: CodegenOptions = {}): GeneratedHeader {
  return headerWithParts(project, busName, lang, mode, options, options.shared ? sharedPayloads(project, lang, mode, options) : undefined).header;
}

export const headerWithParts = (project: Project, busName: string, lang: CodeLanguage, mode: StructMode, options: CodegenOptions, shared?: SharedPayloads) =>
  withBusTypes(project.busTypes, () => headerFor(project, busName, lang, mode, options, shared));

function headerFor(project: Project, busName: string, lang: CodeLanguage, mode: StructMode, options: CodegenOptions, shared?: SharedPayloads): { header: GeneratedHeader; parts: HeaderPart[] } {
  const cpp = lang === 'cpp';
  const ident = busIdent(busName);
  const bus = busByName(project, busName);
  const enums = new Map<string, CodegenEnum>();
  /** Whose values each of them has. */
  const owners = new Map<CodegenEnum, Signal>();
  const messages: CodegenMessage[] = [];
  const definitions: Definition[] = [];
  const parts: HeaderPart[] = [];
  const includes = new Set<string>();
  /** Symbol → what declared it, in the scope of the whole header. */
  const symbols = new Map<string, string>(cpp ? [['std', 'the C++ library']] : []);
  const problems = sameInCode(project, { name: busName }).map((b) => sameInCodeText({ name: busName }, b));
  const unusable = busNameProblem(project.buses, busName, cpp);
  if (unusable) problems.push(unusable);

  const designed = project.realizations.filter((r) => r.bus === busName && !r.example).flatMap((r) => r.frames.map((f) => ({ r, f })));
  const messageName = (r: Realization) => messageById(project, r.messageId)?.name ?? r.messageId;

  const names = frameNames(project, busName, options.examples);

  const enumSymbols = (e: CodegenEnum) => (cpp ? [e.name] : [`${ident}_${e.name}_t`, ...e.values.map((v) => `${ident}_${String(FILTERS.snake(e.name)).toUpperCase()}_${v.name}`)]);

  for (const r of project.realizations.filter((x) => x.bus === busName)) {
    const msgName = messageName(r);
    // Several LRUs that send one definition each have a frame here, so what is said about one names its sender.
    const said = msgName + fromSource(project, r.messageId);
    for (const f of r.frames) {
      const part = frameName(bus, f);
      const notes: string[] = [];
      const definition = (state: Definition['state']) => definitions.push({
        frameId: f.id, realizationId: r.id, messageId: r.messageId, title: part ? `${said}, ${part}` : said, state, example: !!r.example, notes,
      });
      if (r.example && !options.examples) { notes.push('Example layout, not part of the design.'); definition('omitted'); continue; }
      if (!f.layout || !f.code) {
        notes.push(!f.layout ? 'No field layout yet.' : 'No code settings yet.');
        definition('omitted');
        continue;
      }
      const { layout } = f;
      const name = names.get(f.id)?.name ?? frameCodeName(r, f, msgName);
      const newEnums: CodegenEnum[] = [];
      const used = new Map<string, Signal>();
      const typeName = (t: string, signalId: string | undefined, field: string): string => {
        if (INTS[t]) return (cpp ? 'std::' : '') + INTS[t];
        if (PRIMITIVE.has(t)) return t;
        const meant = namedEnum(project, t, signalId);
        if (!meant) { notes.push(`${field} has type ${t}, which is neither a basic type nor an enumeration in Signals.`); return t; }
        const e = enums.get(t) ?? newEnums.find((x) => x.name === t) ?? { name: t, values: enumEntries(meant.signal), payload: '' };
        // One name is declared once, and has to be right for every field that uses it.
        const owner = owners.get(e) ?? meant.signal;
        owners.set(e, owner);
        const other = meant.rival ?? (sameEnum(owner, meant.signal) ? undefined : owner);
        const clash = other && enumClash(t, other, meant.signal);
        if (clash && !notes.includes(clash)) notes.push(clash);
        if (!enums.has(t) && !newEnums.includes(e)) newEnums.push(e);
        const written = cpp ? t : `${ident}_${t}_t`;
        used.set(written, meant.signal);
        return written;
      };

      const bad = frameProblem(bus, f);
      if (bad) notes.push(bad);
      // A header must not declare a number nobody has checked.
      const readable = bus && addressProblem(bus, '0');
      if (readable?.status === 'unassessed') notes.push(readable.reason);
      if (readable?.status === 'none' && bus && carriesFrames(bus)) notes.push(`Frames on ${busName} have no ID, and the header declares one for each.`);
      const id = frameAddress(bus, f);
      if (!bad && id && parseAddress(addressCode(bus, id)) === undefined) notes.push(`The header declares ${addressWords(bus).noun} ${id} as a number, and it is not one.`);
      if (bus) notes.push(...boundsProblems(bus, f));
      notes.push(...overlaps(layout).map(([a, b]) => `${a.name} and ${b.name} overlap.`));
      if (!isIdentifier(name, cpp)) notes.push(`${name} cannot be used as a name in code.`);

      const unitBits = layout.unit === 'byte' ? 8 : 1;
      const members = new Set<string>();
      const fields = layout.fields.flatMap((lf) => {
        const entries = codeEntries(lf);
        if (!entries.length && lf.signalId) notes.push(`${lf.name} has no code entry.`);
        return entries.map((cf): CodegenField => {
          const s = (cf.startBit ?? lf.start * unitBits) + layout.origin;
          const len = cf.bitLength ?? lf.len * unitBits;
          const e = s + len - 1;
          const scale = cf.scale ?? 1;
          const offset = cf.offset ?? 0;
          const unit = comment(cf.unit ?? '');
          if (!isIdentifier(cf.name, cpp)) notes.push(`${lf.name}: ${cf.name || '(blank)'} cannot be used as a name in code.`);
          if (members.has(cf.name)) notes.push(`Two fields are named ${cf.name}.`);
          members.add(cf.name);
          const note = [unit, s === e ? 'bit ' + s : 'bits ' + s + '-' + e, scale !== 1 || offset !== 0 ? scale + ' per count' : '', offset ? 'offset ' + offset : '', cf.invalid?.length ? 'invalid ' + cf.invalid.join(' ') : '', cf.reserved?.length ? 'reserved ' + cf.reserved.map((r) => (r.from === r.to ? r.from : `${r.from}-${r.to}`)).join(' ') : '', orderComment(byteOrderOf(bus, layout, lf, cf))]
            .filter((x) => x)
            .join(', ');
          // Resolve the value type even for raw structs, so its enum is still declared.
          const whose = cf.signalId ?? lf.signalId;
          const valueType = typeName(cf.value, whose, lf.name);
          const type = mode === 'raw' ? typeName(cf.raw, whose, lf.name) : valueType;
          return { name: cf.name, unit, start_bit: s, bit_length: len, scale, offset, type, note };
        });
      });
      if (!fields.length) notes.push('No field has a code entry.');
      const missing = frameSignals(project, r, f).signalIds.filter((id) => !layout.fields.some((lf) => lf.signalId === id || codeEntries(lf).some((c) => c.signalId === id)));
      if (missing.length) notes.push(`The layout has no field for ${joinList(missing.map((id) => project.signals.find((s) => s.id === id)?.name ?? id))}.`);

      for (const e of newEnums) {
        if (!isIdentifier(e.name, cpp)) notes.push(`Enumeration ${e.name} cannot be used as a name in code.`);
        for (const v of e.values) {
          if (refusedName(v.name, cpp, 'value')) notes.push(`${e.name}: value ${v.name || '(blank)'} cannot be used as a name in code.`);
          if (!Number.isInteger(v.value) || v.value < 0 || v.value > (cpp ? 255 : 0x7fffffff)) notes.push(`${e.name}: ${v.name} = ${v.value} does not fit the enumeration's type.`);
        }
        if (!e.values.length) notes.push(`${e.name} has no values.`);
        if (new Set(e.values.map((v) => v.name)).size < e.values.length) notes.push(`${e.name} has two values with the same name.`);
      }

      // In C the ID macro is upper case, so names that differ only in case collide.
      const own = [...newEnums.flatMap((e) => enumSymbols(e).map((x) => [x, `enumeration ${e.name}`])), ...(cpp ? [name] : [`${ident}_${name}_t`, `${ident}_${name.toUpperCase()}_ID`]).map((x) => [x, `${r.id} (${part || msgName})`])];
      const mine = new Set<string>();
      for (const [x] of own) {
        const other = symbols.get(x) ?? (mine.has(x) ? 'this same frame' : undefined);
        if (other) notes.push(`${x} is already declared by ${other}.`);
        mine.add(x);
      }

      const valid = !notes.length;
      const shares: string[] = [];
      if (bus && id && !bad && !r.example) {
        const named = (x: (typeof designed)[number]) => `${names.get(x.f.id)?.name ?? frameCodeName(x.r, x.f, messageName(x.r))} (${x.f.id})`;
        const label = `${addressWords(bus).title} ${addressNormal(bus, id)}`;
        const word = wordOn(bus, f);
        const twins = addressTwins(bus, designed, f);
        const sure = twins.filter((x) => !beside00(word, wordOn(bus, x.f)));
        if (sure.length) notes.push(`${label} is also used by ${joinList(sure.map(named))}, so a receiver cannot tell them apart.`);
        else if (twins.length) {
          const other = beside00(word, wordOn(bus, twins[0].f))!;
          notes.push(`${label} is also used by ${named(twins[0])}, with SDI 00 beside ${other}. 00 can mean all receivers, so a receiver of ${other} may take both.`);
        }
        // Words that only their SDI tells apart are complete, and whoever decodes one has to look at it.
        for (const x of designed) {
          const there = wordOn(bus, x.f);
          if (x.f !== f && sourcesDiffer(word, there) && addressesClash(bus, frameAddress(bus, x.f) ?? '', frameAddress(bus, f) ?? '')) shares.push(comment(`${label} is also used by ${named(x)}. The two differ only in the SDI: ${word!.source} here, ${there!.source} there.`));
        }
      }
      notes.push(...assessFrame(project, f).filter((x) => x.got.status === 'fails').map(({ field, signal, got }) =>
        `${field.name} does not hold ${field.name === signal.name ? 'its signal' : signal.name}: ${got.reasons.join('; ')}.`));

      if (!valid) { definition('blocked'); continue; }
      own.forEach(([x, by]) => symbols.set(x, by));
      newEnums.forEach((e) => enums.set(e.name, e));
      definition(notes.length ? 'draft' : 'included');
      const address = frameAddress(bus, f)!;
      const payload = shared?.frames.get(f.id);
      if (payload) {
        includes.add(payload.file);
        for (const [t, e] of enums) {
          const s = used.get(cpp ? t : `${ident}_${t}_t`);
          // Two signals can have an enumeration of one name, such as one that replaces the other.
          if (s && payload.enums.includes(s) && sameEnum(owners.get(e)!, s)) e.payload = payloadEnum(s);
        }
      }
      const message: CodegenMessage = {
        name,
        // What the number leaves out, such as the cycles a slot is used in, is still said in the comment.
        icd_id: comment((f.code.icdId ?? (r.frames.length > 1 ? f.id : r.id)) + (addressCode(bus, address) === address ? '' : `, ${addressWords(bus).noun} ${address}`)),
        id: addressCode(bus, address),
        rate_hz: f.rateHz,
        bytes: f.code.bytes,
        fields,
        payload: payload?.struct ?? '',
        shares,
      };
      messages.push(message);
      parts.push({ frameId: f.id, message, enums: used });
    }
  }

  const analog = bus && carriesChannels(bus) ? analogCode(project, busName, lang, mode, (s) => isIdentifier(s, cpp)) : undefined;
  if (analog) definitions.push(...analog.definitions);

  const active = definitions.filter((d) => !d.example);
  const header: GeneratedHeader = {
    context: {
      icd: { source: options.source === undefined ? 'working copy on baseline ' + project.baseline : comment(options.source) },
      bus: { name: busName, ident, namespace: busNamespace(busName) },
      language: lang,
      includes: [...includes],
      enums: [...enums.values()],
      messages,
      analog: analog?.messages ?? [],
    },
    definitions,
    problems,
    ready: !problems.length && active.length > 0 && active.every((d) => d.state === 'included') && !definitions.some((d) => d.example && isShown(d)),
  };
  return { header, parts };
}

export const buildContext = (project: Project, busName: string, lang: CodeLanguage, mode: StructMode, options?: CodegenOptions): CodegenContext =>
  generateHeader(project, busName, lang, mode, options).context;

/** A comment to put above a header that is not fit to build against. Empty when it is. */
export function headerBanner(h: Pick<GeneratedHeader, 'definitions' | 'problems' | 'ready'>): string {
  if (h.ready) return '';
  const line = (d: Definition) => `  ${d.title} (${d.frameId}): ${d.notes.join(' ')}`;
  const out = h.definitions.filter((d) => !isShown(d) && !d.example);
  const wrong = h.definitions.filter((d) => d.state === 'draft');
  const lines = h.definitions.some((d) => d.example && isShown(d))
    ? ['EXAMPLE PREVIEW. NOT FOR INTEGRATION.', 'Contains example layouts that are not part of the design.']
    : [wrong.length && !out.length ? 'DRAFT PREVIEW. NOT FOR INTEGRATION.' : 'INCOMPLETE. NOT FOR INTEGRATION.'];
  lines.push(...h.problems);
  if (wrong.length) lines.push('Shown below, but wrong:', ...wrong.map(line));
  if (out.length) lines.push('Left out:', ...out.map(line));
  return ['/*', ...lines.map((l) => ' * ' + comment(l)), ' */', ''].join('\n');
}

const made = once((_: Project) => new Map<string, GeneratedHeader>());
/** The header as it is built, worked out once for each version of the project: Checks and Health both ask. */
export function builtHeader(p: Project, busName: string, lang: CodeLanguage, mode: StructMode): GeneratedHeader {
  const all = made(p);
  const key = JSON.stringify([busName, lang, mode]);
  let header = all.get(key);
  if (!header) all.set(key, (header = generateHeader(p, busName, lang, mode)));
  return header;
}
