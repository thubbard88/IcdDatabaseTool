import type { CodeField, DeviceType, Frame, Layout, LayoutField, PortType, Project, Signal } from '../../../core/model/types';
import { makeTag } from '../../../core/autoAssign';
import { sameBits, wireBits } from '../../../core/dbc/bits';
import { alsoExpected, describedIn } from '../../../core/expected/ownCopy';
import { codeEntries, codeSpan, frameAddress, frameLabel, isNumeric, layoutSignals, representable, UNIT } from '../../../core/onWire';
import { edit } from '../../../core/instances/edit';
import { nextLabel } from '../../../core/instances/labels';
import { reachOf } from '../../../core/instances/preview';
import { editDefinition, editInterface, reviseFrom } from '../../../core/instances/revisions';
import { inTurn, trialIds } from '../../../core/instances/sharedEdit';
import type { DefinitionContent, DefinitionRevision, Edited, Encoding, InstanceDesign, NewId } from '../../../core/instances/types';
import { definitionRevision, interfaceRevision } from '../../../core/instances/values';
import { overlaps, position } from '../../../core/layout';
import { readNumber, type Problems } from '../../../core/newSignal';
import { addressChange } from '../../../core/protocols';
import { list, signalById } from '../../../core/routing';
import { copyOfFrame, copyOfWord } from './duplicate';
import { benchBus, enterWord, explicit, takesWords, type Entry, type WordDraft } from './entry';
import type { Place } from '../../../core/descriptions/waiting';
import { enterFrame, motorolaStart, takesFrames, type FrameDraft, type FrameRow } from './frameEntry';

/**
 * Changing how a word or frame that exists is packed (issue 370). The form and its rules are those by which one is
 * entered: the word is taken out of its message on a bench and entered again. What the form does not show stays as it
 * was: names in code, counts that are set aside, checksums and counters. What is not touched keeps its very record.
 */

/** A word or frame of a definition, and where it is shown. */
export interface Packed {
  /** DefinitionRevision.id, Encoding.id and EncodingFrame.id. */
  definition: string; encoding: string; frame: string;
  type: DeviceType; port: PortType;
  /** The description whose message it is: a new revision of the message is made for it. */
  revisionId?: string;
}
export type Draft = { word: Partial<WordDraft> } | { frame: Partial<FrameDraft> };

const found = (d: InstanceDesign, at: Packed) => {
  const revision = definitionRevision(d, at.definition);
  const encoding = revision?.encodings.find((e) => e.id === at.encoding);
  const frame = encoding?.frames.find((f) => f.id === at.frame);
  return revision && encoding && frame ? { revision, encoding, frame: frame as Frame } : undefined;
};
/** An only frame that names no signals carries all of the message. */
export const carries = (revision: DefinitionRevision, e: Encoding, f: Frame): string[] => f.signalIds ?? (e.frames.length === 1 ? revision.signalIds : layoutSignals(f.layout));

/** Whether there is a form for what goes through such a port. */
export const canRepack = (port: PortType): boolean => takesWords(port) || takesFrames(port);

/** What the form begins with, or why there is none for this word or frame. */
export function draftOf(p: Project, d: InstanceDesign, at: Packed): Draft | { why: string } {
  const x = found(d, at);
  if (!x) return { why: 'It is no longer in the project.' };
  const { frame: f, revision, encoding } = x;
  const ids = carries(revision, encoding, f);
  const bus = benchBus(at.port);
  // What the form cannot show would be lost without a word.
  const lost = [...new Set([...ids, ...layoutSignals(f.layout)])].filter((id) => !signalById(p, id));
  if (lost.length) return { why: `It carries ${list(lost)}, which ${lost.length === 1 ? 'is' : 'are'} not in the project.` };
  const unlisted = layoutSignals(f.layout).filter((id) => !ids.includes(id));
  if (unlisted.length) return { why: `Its layout has ${list(unlisted.map((id) => signalById(p, id)!.name))}, which the message does not carry.` };
  if (!takesWords(at.port)) {
    const made = copyOfFrame(p, at.port, f, ids);
    if ('why' in made) return made;
    const order = f.layout?.byteOrder;
    return { frame: {
      ...made.draft, address: frameAddress(bus, f) ?? '', byteOrder: order ?? '', ...(f.layout && !order ? { orderOpen: true } : {}),
      rows: made.draft.rows!.map((r, i): FrameRow => {
        const code = f.layout?.fields.flatMap((y) => codeEntries(y).filter((c) => (c.signalId ?? y.signalId) === ids[i]))[0];
        return { ...r, start: order === 'big' ? r.start : fromLowest(f.layout, r), signal: { ...r.signal, id: ids[i], was: ids[i] }, ...setAside(code) };
      }),
    } };
  }
  const words = ids.map((id) => ({ id, made: copyOfWord(p, at.port, f, id, true) }));
  const wrong = words.map((w) => w.made).find((m) => 'why' in m);
  if (wrong && 'why' in wrong) return wrong;
  if (!words.length) return { why: 'It carries no signal that exists.' };
  const [first, ...others] = words.map((w) => ({ id: w.id, draft: (w.made as { draft: Partial<WordDraft> }).draft }));
  return { word: {
    ...first.draft, label: frameLabel(bus, f) ?? '', signal: { ...first.draft.signal!, id: first.id, was: first.id },
    ...(others.length ? { others: others.map((o) => ({ id: o.id, first: o.draft.first ?? '', last: o.draft.last ?? '' })) } : {}),
  } };
}
/** The form counts from the lowest bit of each byte. Where the layout counts from the highest, the number is another one for the same bits. */
function fromLowest(l: Layout | undefined, { start, width }: FrameRow): string {
  if (l?.bitNumbering !== 'msb0' || !start) return start;
  const [from, wide] = [Number(start), Number(width)];
  if (from % 8 === 0 && wide % 8 === 0) return start;
  const bits = wireBits(l, from, wide);
  return bits && sameBits(bits, bits.map((_, i) => bits[0] + i)) ? String(bits[0]) : '';
}
/** Counts that a value never takes. The form has no box for them, and the rules have to know them. */
const setAside = (c: CodeField | undefined): Pick<FrameRow, 'invalid' | 'reserved'> => ({
  ...(c?.invalid?.length ? { invalid: c.invalid.join(', ') } : {}),
  ...(c?.reserved?.length ? { reserved: c.reserved.map((r) => (r.from === r.to ? String(r.from) : `${r.from}-${r.to}`)).join(', ') } : {}),
});

const OUTPUT = 'repack-O';
/** The design in which the word is entered again: its message without it, sent by a description that is there only for that. */
function benchOf(d: InstanceDesign, at: Packed, x: NonNullable<ReturnType<typeof found>>, address: string): { design: InstanceDesign; place: Place } {
  const { revision, encoding } = x;
  const message: DefinitionRevision = {
    ...revision, state: 'working',
    encodings: revision.encodings.flatMap((e) => { const frames = e.id === encoding.id ? e.frames.filter((f) => f.id !== at.frame) : e.frames; return frames.length ? [{ ...e, ...(e.id === encoding.id ? { name: at.port.protocol } : {}), frames }] : []; }),
  };
  const output = { id: OUTPUT, definition: revision.id, required: true, ports: [at.port.id], encodings: message.encodings.some((e) => e.id === encoding.id) ? [encoding.id] : [], configurable: [] };
  // What else has the label or ID counts once it is another one: two words can share a label already, told apart by their SDI.
  const bus = benchBus(at.port);
  const moved = frameAddress(bus, { ...x.frame, ...addressChange(bus, x.frame, address) }) !== frameAddress(bus, x.frame);
  const own = moved && at.revisionId ? interfaceRevision(d, at.revisionId)?.outputs.filter((o) => o.definition !== revision.id) ?? [] : [];
  return {
    design: {
      ...d, devices: [], messages: [], realizations: [], subscriptions: [],
      definitions: d.definitions.map((o) => (o.revisions.includes(revision) ? { ...o, revisions: o.revisions.map((r) => (r === revision ? message : r)) } : o)),
      interfaces: [{ id: 'repack', revisions: [{ id: 'repack-R', label: '1.0', state: 'working', name: '', typeIds: [at.type.id], outputs: [output, ...own], inputs: [] }] }],
    },
    place: { type: at.type, port: at.port, revisionId: 'repack-R' },
  };
}

/** The word or frame as the form has it, by the rules of entering one. */
export function repack(p: Project, d: InstanceDesign, at: Packed, x: { word: WordDraft } | { frame: FrameDraft }, newId: NewId): Entry & { frame?: Frame } {
  const was = found(d, at);
  const before = was && draftOf(p, d, at);
  const refused = (problems: Problems, frame?: Frame) => ({ problems, result: { design: d, problems: Object.values(problems), notes: [] }, ...(frame ? { frame } : {}) });
  if (!was || !before || 'why' in before) return refused({ frame: before && 'why' in before ? before.why : 'It is no longer in the project.' });
  const trial = trialIds();
  const give: NewId = (kind, within) => (kind === 'signal' ? newId(kind, within) : trial(kind, within));
  const { design, place } = benchOf(d, at, was, 'word' in x ? x.word.label : x.frame.address);
  const pick = { output: OUTPUT, name: '', subsystem: '', newSubsystem: '' };
  let done: Entry & { frame?: Frame };
  if ('word' in x) {
    done = enterWord(p, design, place, { ...x.word, message: pick }, give);
    // The other flags join the word one after the other, as they do when they are entered.
    for (const [i, o] of (x.word.others ?? []).entries()) {
      if (Object.keys(done.problems).length) break;
      const next = enterWord(p, done.result.design, place, { ...x.word, rate: '', sdi: '', ssm: '', scale: '', first: o.first, last: o.last, signal: { ...x.word.signal, id: o.id }, message: pick }, give);
      done = { ...next, problems: Object.fromEntries(Object.entries(next.problems).map(([k, text]) => [k === 'word' ? k : `other${i}.${k === 'last' ? 'last' : 'first'}`, text])) };
    }
  } else {
    // Counts that are set aside belong to the signal that had them.
    const rows = x.frame.rows.map((r) => (r.signal.id && r.signal.id === r.signal.was ? r : { ...r, invalid: undefined, reserved: undefined }));
    done = enterFrame(p, design, place, { ...x.frame, rows, message: pick }, give);
  }
  if (Object.keys(done.problems).length) return refused(done.problems, done.frame);

  const kept = new Set(design.definitions.flatMap((o) => o.revisions).find((r) => r.id === at.definition)!.encodings.flatMap((e) => e.frames.map((f) => f.id)));
  const laid = definitionRevision(done.result.design, at.definition)!.encodings.flatMap((e) => e.frames).find((f) => !kept.has(f.id)) as Frame;
  const problems: Problems = {};
  const frame = 'word' in x ? wordOver(p, at, was.frame, laid, x.word, (before as { word: Partial<WordDraft> }).word, problems)
    : frameOver(p, at, was.frame, laid, x.frame, (before as { frame: Partial<FrameDraft> }).frame, problems);
  if (Object.keys(problems).length) return refused(problems, frame);
  const fresh = done.result.design.signals.filter((s) => !d.signals.some((o) => o.id === s.id));
  const steps: ((so: InstanceDesign, id: NewId) => Edited)[] = fresh.length ? [(so) => edit(so, (next) => { next.signals.push(...fresh); })] : [];
  return { problems, frame, result: inTurn([...steps, (so, id) => put(so, at, was, laid.signalIds ?? layoutSignals(laid.layout), frame, id)])(d, newId) };
}

/** Puts the frame in the place of the one that was there. What is released stays, and a new revision of it takes the change. */
function put(d: InstanceDesign, at: Packed, was: NonNullable<ReturnType<typeof found>>, signalIds: string[], frame: Frame, newId: NewId): Edited {
  let definition = was.revision.id;
  let own = at.revisionId;
  const revise = (id: string, then: (made: string) => void) => (so: InstanceDesign, give: NewId): Edited => {
    const owner = [...so.definitions, ...so.interfaces].find((o) => o.revisions.some((r) => r.id === id))!;
    const next = reviseFrom(so, id, nextLabel(owner.revisions, owner.revisions.find((r) => r.id === id)!.label), give);
    if (!next.problems.length) then([...next.design.definitions, ...next.design.interfaces].find((o) => o.id === owner.id)!.revisions.at(-1)!.id);
    return next;
  };
  const steps: ((so: InstanceDesign, give: NewId) => Edited)[] = [];
  if (was.revision.state === 'released') steps.push(revise(definition, (id) => { definition = id; }));
  steps.push((so, give) => editDefinition(so, definition, (content): DefinitionContent => {
    const y = explicit(content);
    const encodings = y.encodings.map((e) => (e.id === at.encoding ? { ...e, frames: e.frames.map((f) => (f.id === at.frame ? { ...frame, id: at.frame } : f)) } : e));
    // A signal that was taken out leaves the message, unless another frame has it.
    const gone = carries(was.revision, was.encoding, was.frame).filter((id) => !signalIds.includes(id) && !encodings.some((e) => e.frames.some((f) => (f.signalIds ?? layoutSignals(f.layout)).includes(id))));
    // Where no signal comes or goes, the lists stay as they were written.
    const same = !gone.length && signalIds.every((id) => y.signalIds.includes(id)) && was.frame.signalIds === undefined;
    return { ...y, signalIds: [...new Set([...y.signalIds, ...signalIds])].filter((id) => !gone.includes(id)), encodings: same ? content.encodings.map((e) => (e.id === at.encoding ? { ...e, frames: e.frames.map((f) => { if (f.id !== at.frame) return f; const { signalIds: _all, ...rest } = frame; return { ...rest, id: at.frame }; }) } : e)) : encodings };
  }, give));
  // A message that was only changed is still the one that the description names.
  if (at.revisionId && was.revision.state === 'released') {
    if (interfaceRevision(d, at.revisionId)?.state === 'released') steps.push(revise(at.revisionId, (id) => { own = id; }));
    steps.push((so, give) => editInterface(so, own!, (y) => ({ ...y, outputs: y.outputs.map((o) => (o.definition === was.revision.id ? { ...o, definition } : o)) }), give));
  }
  return inTurn(steps)(d, newId);
}

/** The revision by which the preview of a change counts what it reaches. Undefined where no LRU or other description is reached. */
export function reachedBy(d: InstanceDesign, after: InstanceDesign, at: Packed): string | undefined {
  const id = definitionRevision(d, at.definition)?.state === 'working' ? at.definition : at.revisionId;
  if (id === undefined || (id === at.revisionId && interfaceRevision(d, id)?.state === 'released')) return undefined;
  const { installations, transmissions, subscriptions } = reachOf(d, id);
  return installations.length || transmissions.length || subscriptions.length || alsoExpected(d, after).length || describedIn(d, after).length ? id : undefined;
}

// ---------------------------------------------------------------------------
// What stays of the frame that was there

const isData = (f: LayoutField) => layoutSignals({ fields: [f] } as unknown as Layout).length > 0;
const WORD_PARTS = ['PAD', 'SGN'];
const sameNumber = (a: string, b: string, empty: string) => readNumber(a.trim() || empty) === readNumber(b.trim() || empty);

/** What a layout writes of a number by itself: "unsigned · 0.0625 kt/LSB · offset 0 kt". Anything else is what a person wrote. */
const FIGURES = /^(BNR|(un)?signed|u?int\d+|float\d*|sign in bit \d+|offset [\d.−-]+.*|.*(\/| per )LSB.*)$/;
/** The note of a field, with where it is and its figures as they are now, and the words of a person as they were. */
function noteOf(now: LayoutField, from: LayoutField, s: Signal | undefined): string {
  const [place, ...figures] = now.detail.split(' · ');
  const said = from.detail.split(' · ').slice(1);
  if (!s || !isNumeric(s.type)) return said.length ? [place, ...said].join(' · ') : now.detail;
  return [place, ...figures, ...said.filter((x) => x !== s.unit && !FIGURES.test(x))].join(' · ');
}
/** A field that was laid out anew, called and coloured as before. How it is held in software only changes with what it holds. */
function likeBefore(p: Project, now: LayoutField, old: Layout | undefined, id: string, taken: Set<string>): LayoutField {
  const from = old?.fields.find((f) => layoutSignals({ fields: [f] } as unknown as Layout).includes(id));
  const own = from && codeEntries(from).find((c) => (c.signalId ?? from.signalId) === id);
  const alone = from && layoutSignals({ fields: [from] } as unknown as Layout).length === 1;
  const code = codeEntries(now)[0];
  const tag = alone ? from.tag : makeTag(now.name, taken);
  taken.add(tag);
  if (!own || !code) return { ...now, tag };
  const s = signalById(p, id);
  // The form shows the raw value of a number only.
  const raw = s && !isNumeric(s.type) && Number(/\d+$/.exec(own.raw)?.[0] ?? 0) >= now.len ? own.raw : code.raw;
  return {
    ...now, tag, ...(alone ? { name: from.name, color: from.color, detail: noteOf(now, from, s) } : {}),
    code: {
      ...code, name: own.name, raw, ...(own.unit === undefined ? {} : { unit: own.unit }), value: own.value === 'double' || (own.raw === raw && own.value !== own.raw) ? own.value : code.value,
      ...(own.invalid ? { invalid: own.invalid } : {}), ...(own.reserved ? { reserved: own.reserved } : {}),
    },
  };
}

/** Fields of the frame that are of no signal must not be written over. One that only says that bits are not used gives way. */
function standing(l: Layout, others: LayoutField[], problems: Problems, field: (id: string) => string): Layout {
  const note = (f: LayoutField) => !f.code && /spare|pad|reserved|not used|unused/i.test(`${f.name} ${f.detail}`);
  const data = l.fields.filter((f) => !others.includes(f));
  const left = others.filter((o) => !note(o) || !data.some((f) => o.start < f.start + f.len && f.start < o.start + o.len));
  for (const [a, b] of overlaps({ ...l, fields: [...data, ...left] })) {
    const [signal, other] = left.includes(a) ? [b, a] : [a, b];
    if (left.includes(other) && !left.includes(signal)) problems[field(layoutSignals({ fields: [signal] } as unknown as Layout)[0] ?? '')] ??= `It overlaps ${other.name} at ${position(l, other)}. ${other.name} is not moved.`;
  }
  for (const o of left) if (o.start + o.len > l.total) problems.bytes ??= `${o.name} is at ${position(l, o)}, past the end of the frame.`;
  return { ...l, fields: [...data, ...left].sort((a, b) => a.start - b.start) };
}

function wordOver(p: Project, at: Packed, was: Frame, laid: Frame, x: WordDraft, before: Partial<WordDraft>, problems: Problems): Frame {
  const bus = benchBus(at.port);
  const named = x.label.trim() === before.label ? was : { ...was, ...addressChange(bus, was, x.label) };
  const old = named.layout;
  const next = laid.layout!;
  const flags = (y: Partial<WordDraft>) => [{ id: y.signal!.id, first: y.first!, last: y.last! }, ...(y.others ?? [])];
  const [mine, theirs] = [flags(x), flags(before)];
  const still = (f: { id: string; first: string; last: string }, i: number) => { const o = theirs[i]; return !!o && o.id === f.id && sameNumber(o.first, f.first, '') && sameNumber(o.last, f.last, o.first); };
  const unmoved = !!old && mine.length === theirs.length && mine.every(still) && sameNumber(x.scale, before.scale!, '');
  let layout: Layout;
  if (!old) layout = next;
  else {
    const part = (tag: string, same: boolean) => (same ? old : next).fields.filter((f) => f.tag === tag && !isData(f));
    const others = [
      ...old.fields.filter((f) => !isData(f) && !['SDI', 'SSM', ...(unmoved ? [] : WORD_PARTS)].includes(f.tag)),
      ...part('SDI', x.sdi.trim() === before.sdi), ...part('SSM', x.ssm.trim() === before.ssm),
    ];
    const taken = new Set(others.map((f) => f.tag));
    const data = unmoved ? old.fields.filter(isData) : [
      ...next.fields.filter(isData).map((f) => likeBefore(p, f, old, f.signalId!, taken)),
      ...next.fields.filter((f) => WORD_PARTS.includes(f.tag) && !isData(f)).map((f) => old.fields.find((o) => o.tag === f.tag && o.start === f.start && o.len === f.len) ?? f),
    ];
    const box = (id: string) => { const i = mine.findIndex((f) => f.id === id); return i > 0 ? `other${i - 1}.first` : 'first'; };
    layout = standing({ ...old, fields: [...data, ...others] }, others, problems, box);
    for (const f of unmoved ? [] : data.filter(isData)) for (const c of codeEntries(f)) {
      const range = representable({ ...c, scale: 1, offset: 0 }, codeSpan(layout, f, c).width);
      const over = [...(c.invalid ?? []), ...(c.reserved ?? []).flatMap((r) => [r.from, r.to])].filter((n) => range && (n < range.min || n > range.max));
      if (over.length) problems[box(c.signalId ?? f.signalId!)] ??= `Count ${over[0]} is set aside, and does not fit in these bits.`;
    }
  }
  return { ...named, rateHz: laid.rateHz, ...(was.signalIds ? { signalIds: laid.signalIds } : {}), layout, code: named.code ?? laid.code };
}

/** The order that a layout has to have for its bits to be counted as the form counts them. */
const agrees = (l: Layout, big: boolean) => l.unit === 'bit' && (l.bitNumbering === undefined || l.bitNumbering === (big ? 'msb0' : 'lsb0'));

function frameOver(p: Project, at: Packed, was: Frame, laid: Frame, x: FrameDraft, before: Partial<FrameDraft>, problems: Problems): Frame {
  const bus = benchBus(at.port);
  const old = was.layout;
  const big = x.byteOrder === 'big';
  const next = laid.layout!;
  const bytes = laid.payloadBytes!;
  const sameOrder = !!old && x.byteOrder === before.byteOrder;
  const rows = before.rows!;
  const still = (r: FrameRow) => {
    const o = sameOrder && rows.find((y) => y.signal.id === r.signal.id);
    if (!o) return false;
    const type = signalById(p, r.signal.id)?.type;
    return motorolaStart(x, r.start) === motorolaStart(before as FrameDraft, o.start) && sameNumber(r.width, o.width, type === 'bool' ? '1' : '') && r.raw === o.raw
      && (!type || !isNumeric(type) || (sameNumber(r.scale, o.scale, '1') && sameNumber(r.offset, o.offset, '0')));
  };
  const total = (l: Layout) => (bytes === was.payloadBytes ? l.total : (bytes * 8) / UNIT[l.unit]);
  let layout: Layout;
  if (old && x.rows.length === rows.length && x.rows.every(still)) {
    layout = standing({ ...old, total: total(old) }, old.fields.filter((f) => !isData(f)), problems, () => 'frame');
  } else {
    const stay = sameOrder && agrees(old, big);
    // Nobody has said the order, and the form was not asked to.
    const { byteOrder: _o, bitNumbering: _n, ...open } = next;
    const unsaid: Layout = old?.bitNumbering ? { ...open, bitNumbering: 'lsb0' } : open;
    const base: Layout = stay ? { ...old, total: total(old), ...(old.byteOrder && !old.bitNumbering ? { bitNumbering: next.bitNumbering } : {}) } : x.byteOrder || !x.orderOpen ? next : unsaid;
    const others = (old?.fields.filter((f) => !isData(f)) ?? []).flatMap((f): LayoutField[] => {
      const to = stay ? f : moved(old!, base, f);
      if (!to) { problems.byteOrder ??= `${f.name} at ${position(old!, f)} has no place in this byte order.`; return []; }
      return [to];
    });
    // A field of several signals stays whole only while none of them changes.
    const untouched = new Set(stay ? old.fields.filter((f) => isData(f) && layoutSignals({ fields: [f] } as unknown as Layout).every((id) => x.rows.some((r) => r.signal.id === id && still(r)))) : []);
    const keeps = new Set([...untouched].flatMap((f) => layoutSignals({ fields: [f] } as unknown as Layout)));
    const lost = (old?.fields ?? []).filter((f) => isData(f) && !untouched.has(f)).flatMap((f) => codeEntries(f).filter((c) => !c.signalId && !f.signalId).map((c) => c.name));
    if (lost.length) problems.frame = `${list(lost)} ${lost.length === 1 ? 'shares' : 'share'} a field with a signal, and the form cannot show that. Nothing was changed.`;
    const taken = new Set([...others, ...untouched].map((f) => f.tag));
    const data = next.fields.filter((f) => isData(f) && !keeps.has(f.signalId!)).map((f) => likeBefore(p, f, old, f.signalId!, taken));
    layout = standing({ ...base, fields: [...untouched, ...data, ...others] }, others, problems, (id) => `row${x.rows.findIndex((r) => (r.signal.id || '') === id)}.start`);
  }
  const address = x.address.trim() === before.address ? {} : addressChange(bus, was, x.address.trim());
  return { ...was, ...address, rateHz: laid.rateHz, payloadBytes: bytes, ...(was.signalIds ? { signalIds: laid.signalIds } : {}), layout, code: { ...(was.code ?? laid.code!), bytes } };
}

/** The same bits in a layout that counts them in another way. Undefined for a field across bytes that does not fill them. */
function moved(from: Layout, to: Layout, f: LayoutField): LayoutField | undefined {
  const [start, len] = [f.start * UNIT[from.unit], f.len * UNIT[from.unit]];
  const flip = (from.bitNumbering ?? to.bitNumbering) !== to.bitNumbering;
  const whole = start % 8 === 0 && len % 8 === 0;
  if (flip && !whole && Math.floor(start / 8) !== Math.floor((start + len - 1) / 8)) return undefined;
  const at = !flip || whole ? start : start - (start % 8) + (8 - (start % 8) - len);
  const place = { start: at / UNIT[to.unit], len: len / UNIT[to.unit] };
  return { ...f, ...place, detail: f.detail.replace(position(from, f), position(to, place)) };
}
