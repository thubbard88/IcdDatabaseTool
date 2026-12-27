import { emptyProject } from '../../../core/model/empty';
import type { DeviceType, Frame, PortType, Project, Signal } from '../../../core/model/types';
import { rangeShort } from '../../../core/encoding';
import { addressTwins, frameAddress, placeOf, wordOn } from '../../../core/frames';
import { reviseTogether } from '../../../core/instances/revisions';
import { trialIds } from '../../../core/instances/sharedEdit';
import type { DefinitionContent, DefinitionRevision, Edited, EncodingFrame, InstanceDesign, InterfaceRevision, NewId, SupplierSheet } from '../../../core/instances/types';
import { definitionRevision, interfaceRevision } from '../../../core/instances/values';
import { emptyForm, plainName, readNumber, type Problems } from '../../../core/newSignal';
import { isNumeric, layoutSignals } from '../../../core/onWire';
import { addressNormal } from '../../../core/protocols';
import { list } from '../../../core/routing';
import { pointsAfter, saysMore, saysOf, type Comparison, type Difference, type Gone, type RowResult } from '../../../core/supplier/compare';
import { addressKey, docPart, heldOn, portBus, withPoints, type Cells, type Column, type Held } from '../../../core/supplier/held';
import { rowsText, withSheet, type TakenRow } from '../../../core/supplier/kept';
import { withSource, type Source } from '../../../core/supplier/source';
import type { ReadCells } from './read';
import { chosenSignal, enterWord, explicit, takesWords, type MessagePick, type SignalPick, type WordDraft } from '../descriptions/entry';
import { enterFrame, type FrameDraft, type FrameRow } from '../descriptions/frameEntry';
import { draftOf, repack } from '../descriptions/repack';
import { typeOfCell } from '../descriptions/table/rows';

/**
 * The draft revision that a comparison makes. Each word or frame that differs is laid out by the rules of its form, in a
 * project that holds nothing else, so that two thousand of them take no longer than they have to. All of it is one edit.
 */

export interface DraftOrder {
  project: Project;
  /** The interface revision that was compared. */
  revisionId: string;
  type: DeviceType; port: PortType;
  held: Held[];
  comparison: Comparison;
  /** InterfaceOutput.id of the message that new words and frames go into. */
  output: string;
  /** Payload of a new frame. */
  bytes: string;
  source: Source;
  /** Decisions.short: the rows that are taken although their scale falls short. */
  accepted?: Record<string, true>;
}
/** What stands in the way, at the row or the signal that it is about. */
export interface Wrong { /** FileRow.key or Held.key. */ key: string; name: string; text: string }
/** A row whose scale does not hold the range that the aircraft requires. A person takes it over row by row, or settles it in another way. */
export interface Short { /** FileRow.key. */ key: string; reaches: string; required: string }
export type DraftMade = Edited & { revision?: string; wrong: Wrong[]; short: Short[] };

/** A signal on its way into a word or frame. */
interface Going { key: string; name: string; /** The new name that the supplier gives the field. */ called?: string; signal: Signal; cells: Cells; address: string; source?: string; output: string; points: string[] }
interface Place { definition: string; encoding: string; output: string; frame: Frame; held: Held[] }

const SHARED: Column[] = ['sdi', 'ssm', 'rate'];
const PICK: MessagePick = { output: '', name: 'bench', subsystem: 'bench', newSubsystem: '' };
const existing = (id: string): SignalPick => ({ id, form: emptyForm(), values: '' });
const taken = (differences: Difference[]): Cells => Object.fromEntries(differences.filter((x) => x.is === 'take').map((x) => [x.field, x.after]));
const bitsOf = (x: string | undefined) => /^\s*([01]{2})\b/.exec(x ?? '')?.[1];

const figure = (n: number) => String(Number(n.toPrecision(9))).replace('-', '−');
function reachIn(f: Frame, s: Signal): { min: number; max: number } | undefined {
  const at = placeOf(f.layout, s.id);
  return at && rangeShort(s, f.layout!, at.field, at.code);
}

export function makeDraft(d: InstanceDesign, x: DraftOrder, newId: NewId): DraftMade {
  const { project: p, port, comparison: c } = x;
  const words = takesWords(port);
  const bus = portBus(port);
  const wrong: Wrong[] = [];
  const say = (key: string, name: string, text: string) => { if (!wrong.some((y) => y.key === key && y.text === text)) wrong.push({ key, name, text }); };
  const rowOf = new Map<string, RowResult>();
  for (const r of c.rows) if (r.held && ['changed', 'kept', 'same'].includes(r.state)) rowOf.set(r.held.key, r);
  const goneOf = new Map<string, Gone>(c.gone.map((g) => [g.held.key, g]));
  const short: Short[] = [];
  const before = new Map(x.held.map((h) => [h.key, h]));
  const small = (signals: Signal[]): Project => ({ ...emptyProject(), ...(p.busTypes ? { busTypes: p.busTypes } : {}), signals, subsystems: [{ id: 'bench', name: 'bench' }] });

  const NO_DESIGN = { signals: [], subsystems: [{ id: 'bench', name: 'bench' }], deviceTypes: [x.type], definitions: [], interfaces: [], messages: [], devices: [], buses: [], realizations: [], subscriptions: [], mappings: [] } as unknown as InstanceDesign;

  // Every word or frame of the port, with the signals that the comparison knows in it.
  const places = new Map<string, Place>();
  for (const h of x.held) {
    const had = places.get(h.frame);
    if (had) { had.held.push(h); continue; }
    const frame = definitionRevision(d, h.definition)?.encodings.find((e) => e.id === h.encoding)?.frames.find((f) => f.id === h.frame);
    if (frame) places.set(h.frame, { definition: h.definition, encoding: h.encoding, output: h.output, frame: frame as Frame, held: [h] });
  }

  const fresh: Signal[] = [];
  /** Signal.id of each row that is new, by FileRow.key. */
  const signalOf = new Map<string, string>();
  const going: Going[] = [...newOnes()];

  /** The rows that are new, as signals that exist: those of the project, and new ones. */
  function newOnes(): Going[] {
    const known = new Map<string, Signal>();
    for (const s of p.signals) known.set(plainName(s.name), s);
    const here = new Set(x.held.map((h) => h.signal.id));
    const none = small([]);
    const names = new Set<string>();
    return c.rows.filter((r) => r.state === 'new').flatMap((r): Going[] => {
      const { row, read } = r;
      const cells = read.cells as ReadCells;
      const tell = (text: string) => say(row.key, row.name, text);
      for (const text of Object.values(read.doubts)) tell(text);
      const name = plainName(row.name);
      if (!name) { tell('The row has no name.'); return []; }
      if (names.has(name)) { tell('Two new rows have this name.'); return []; }
      names.add(name);
      let signal = r.uses;
      if (signal && here.has(signal.id)) { tell(`${signal.name} is sent through this port already. Choose it for this row.`); return []; }
      if (!signal) {
        const old = known.get(name);
        if (old) { tell(`${old.name} is in the project as ${old.id}, which is retired. Leave the row out, or use another name in the file.`); return []; }
        const type = typeOfCell(cells.type);
        const number = isNumeric(type);
        const out: Problems = {};
        signal = chosenSignal(none, { id: '', values: cells.values ?? '', form: { ...emptyForm(), name: row.name, type, unit: number ? cells.unit ?? '' : '', min: number ? cells.min ?? '' : '', max: number ? cells.max ?? '' : '' } }, cells.scale ?? '', out, newId);
        for (const text of Object.values(out)) tell(text);
        if (!signal) return [];
        fresh.push(signal);
      }
      signalOf.set(row.key, signal.id);
      // The resolution that the aircraft requires is not what the supplier sends.
      if (isNumeric(signal.type) && !cells.scale?.trim()) tell('The file gives no scale for it.');
      return [{ key: row.key, name: row.name, signal, cells, address: addressKey(bus, words, words ? cells.label : cells.address), ...(bitsOf(cells.sdi) ? { source: bitsOf(cells.sdi) } : {}), output: x.output, points: docPart(row.doc) }];
    });
  }

  // Which words and frames move to another label or ID as a whole, and which signals leave theirs.
  const changes = new Map<string, Cells>();
  for (const h of x.held) changes.set(h.key, taken(rowOf.get(h.key)?.differences ?? []));
  const goal = (h: Held) => { const to = changes.get(h.key)!; const text = words ? to.label : to.address; return text === undefined ? h.address : addressKey(bus, words, text); };
  interface Next { place: Place; rest: Held[]; address: string; to?: string; join: Going[]; shared: Cells }
  const nexts: Next[] = [];
  for (const place of places.values()) {
    const left = place.held.filter((h) => goneOf.get(h.key)?.is !== 'remove');
    const address = left.some((h) => goal(h) === h.address) || !left.length ? place.held[0].address : goal(left[0]);
    const rest = left.filter((h) => goal(h) === address);
    for (const h of left) {
      if (rest.includes(h)) continue;
      const row = rowOf.get(h.key)!;
      const cells = { ...h.cells, ...changes.get(h.key) };
      const called = row.differences.find((y) => y.field === 'name' && y.is === 'take')?.after;
      going.push({ key: h.key, name: h.signal.name, ...(called ? { called } : {}), signal: h.signal, cells, address: goal(h), ...(bitsOf(cells.sdi) ? { source: bitsOf(cells.sdi) } : {}), output: h.output, points: pointsAfter(h, row.differences, goneOf.get(h.key)) });
    }
    // Cells that are merged come with their text in the first row only. The word would then move for one of its signals alone.
    if (rest.length < left.length || address !== place.held[0].address) for (const h of left) {
      const row = rowOf.get(h.key);
      if (row && !row.read.cells.label && !row.read.cells.address) say(h.key, h.signal.name, `It has no ${words ? 'label' : 'ID'} in the sheet, and other signals of its ${words ? 'word' : 'frame'} get another one. Fill in the cell in the file.`);
    }
    // What a word or frame has once is said by each of its rows, and they have to agree.
    const shared: Cells = {};
    for (const col of SHARED) {
      const said = new Set(rest.flatMap((h) => { const row = rowOf.get(h.key); if (row?.read.cells[col] === undefined) return []; const text = changes.get(h.key)![col] ?? h.cells[col] ?? ''; return [(col === 'rate' ? readNumber(text)?.toString() : bitsOf(text)) ?? text]; }));
      if (said.size > 1) for (const h of rest) if (rowOf.get(h.key)?.differences.some((y) => y.field === col)) say(h.key, h.signal.name, `It is one ${words ? 'word' : 'frame'} with ${list(rest.filter((o) => o !== h).map((o) => o.signal.name))}, so all have one ${col === 'rate' ? 'rate' : col.toUpperCase()}. The rows say ${list([...said].map((y) => y || 'nothing'))}.`);
      const one = rest.map((h) => changes.get(h.key)![col]).find((y) => y !== undefined);
      if (one !== undefined) shared[col] = one;
    }
    const typed = rest.map((h) => (words ? changes.get(h.key)!.label : changes.get(h.key)!.address)).find((y) => y !== undefined);
    nexts.push({ place, rest, address, ...(typed === undefined ? {} : { to: typed }), join: [], shared });
  }

  // A flag joins the word with its label, and a signal the frame with its ID. All others make one of their own.
  const byAddress = new Map<string, Next[]>();
  for (const n of nexts) if (n.rest.length && n.address) byAddress.set(n.address, [...(byAddress.get(n.address) ?? []), n]);
  const groups = new Map<string, Going[]>();
  for (const g of going) {
    const there = (byAddress.get(g.address) ?? []).filter((n) => { const own = bitsOf(n.shared.sdi) ?? wordOn(bus, n.place.frame)?.source; return !g.source || !own || own === g.source; });
    const flags = !isNumeric(g.signal.type) && there.length === 1 && there[0].rest.every((h) => !isNumeric(h.signal.type));
    if (there.length === 1 && (words ? flags : true)) { there[0].join.push(g); continue; }
    const key = !g.address || (words && isNumeric(g.signal.type)) ? g.key : `${g.address} ${g.source ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), g]);
  }

  const frames = new Map<string, Frame | undefined>();
  const added = new Map<string, Frame[]>();
  const final: { f: Frame; keys: { key: string; name: string }[]; touched: boolean }[] = [];
  const labelText = (text: string) => (words ? addressNormal(bus, text).replace(/^0(?=[0-7]{3}$)/, '') : text);
  const tellAll = (problems: Problems, who: { key: string; name: string }[]) => {
    for (const [field, text] of Object.entries(problems)) {
      const at = /^other(\d+)\./.exec(field) ? Number(/\d+/.exec(field)![0]) + 1 : /^row(\d+)\./.exec(field) ? Number(/\d+/.exec(field)![0]) : 0;
      const one = who[at] ?? who[0];
      if (one) say(one.key, one.name, text);
    }
  };

  for (const n of nexts) {
    const { place, rest, join } = n;
    const who = [...rest.map((h) => ({ key: rowOf.get(h.key)?.row.key ?? h.key, name: h.signal.name })), ...join.map((g) => ({ key: g.key, name: g.name }))];
    if (!rest.length && !join.length) { frames.set(place.frame.id, undefined); continue; }
    const PLACE: Column[] = ['first', 'last', 'start', 'width', 'scale', 'offset'];
    const moved = rest.some((h) => PLACE.some((col) => changes.get(h.key)![col] !== undefined));
    let frame = place.frame;
    if (moved || n.to !== undefined || Object.keys(n.shared).length || join.length || rest.length !== place.held.length) {
      const got = again(n);
      tellAll(got.problems, who);
      if (!got.frame) { final.push({ f: place.frame, keys: who, touched: false }); continue; }
      frame = got.frame;
    }
    frame = said(frame, [...rest.map((h) => ({ signal: h.signal, key: h.key, name: h.signal.name, ...words2(h) })), ...join.map((g) => ({ signal: g.signal, key: g.key, name: g.name, ...(g.called ? { called: g.called } : {}), points: g.points }))]);
    if (frame !== place.frame) frames.set(place.frame.id, frame);
    for (const h of rest) { const row = rowOf.get(h.key); if (row) holds(frame, h.signal, row.row.key, row.row.name, h); }
    for (const g of join) holdsGoing(frame, g);
    final.push({ f: frame, keys: who, touched: frame !== place.frame });
  }
  for (const all of groups.values()) {
    const got = made(all);
    tellAll(got.problems, all);
    if (!got.frame) continue;
    const frame = said(got.frame, all);
    const output = all.find((g) => g.output !== x.output)?.output ?? all[0].output;
    added.set(output, [...(added.get(output) ?? []), { ...frame, id: '' }]);
    final.push({ f: frame, keys: all, touched: true });
    for (const g of all) holdsGoing(frame, g);
  }

  /** What a signal that joins a word or frame, or gets one, falls short of. It can be one that leaves another label or ID. */
  function holdsGoing(f: Frame, g: Going): void {
    const h = before.get(g.key);
    holds(f, g.signal, (h && rowOf.get(h.key)?.row.key) ?? g.key, g.name, h);
  }
  /** Asks for the word of a person where the field does not hold the required range. One that reaches no other than before is not asked about: it is for Checks. */
  function holds(f: Frame, signal: Signal, key: string, name: string, was?: Held): void {
    const got = reachIn(f, signal);
    if (!got) return;
    const old = was && places.get(was.frame) && reachIn(places.get(was.frame)!.frame, signal);
    if (old && old.min === got.min && old.max === got.max) return;
    const unit = signal.unit ? ` ${signal.unit}` : '';
    const span = (a: number, b: number) => `${figure(a)} to ${figure(b)}${unit}`;
    short.push({ key, reaches: span(got.min, got.max), required: span(signal.min!, signal.max!) });
    if (!x.accepted?.[key]) say(key, name, 'Its scale does not hold the required range. Take it into the draft all the same, keep the value of the project, or leave the row out.');
  }

  /** What becomes of the name and the note of a field. */
  function words2(h: Held): { called?: string; points?: string[] } {
    const row = rowOf.get(h.key);
    const gone = goneOf.get(h.key);
    const differences = row?.differences ?? [];
    if (!differences.some(saysMore) && !(gone?.is === 'keep' && !gone.earlier)) return {};
    const name = differences.find((y) => y.field === 'name' && y.is === 'take')?.after;
    return { ...(name ? { called: name } : {}), points: pointsAfter(h, differences, gone) };
  }
  function said(f: Frame, all: { signal: Signal; key: string; name: string; called?: string; points?: string[] }[]): Frame {
    const by = new Map(all.filter((g) => g.called !== undefined || g.points?.length || g.points).map((g) => [g.signal.id, g]));
    if (!by.size) return f;
    let changed = false;
    const fields = (f.layout?.fields ?? []).map((field) => {
      const ids = layoutSignals({ fields: [field] } as unknown as NonNullable<Frame['layout']>);
      const mine = ids.flatMap((id) => by.get(id) ?? []);
      if (!mine.length) return field;
      for (const g of mine) by.delete(g.signal.id);
      if (ids.length > 1) { for (const g of mine) say(g.key, g.name, 'It shares one field with another signal, so a name, text or reason has no place there. Take the values of the project for it.'); return field; }
      const [g] = mine;
      const detail = g.points ? withPoints(field.detail, g.points) : field.detail;
      const name = g.called ?? field.name;
      if (detail === field.detail && name === field.name) return field;
      changed = true;
      return { ...field, name, detail };
    });
    for (const g of by.values()) if (g.called !== undefined || g.points?.length) say(g.key, g.name, 'The frame has no layout for it, so a name, text or reason has no place there.');
    return changed ? { ...f, layout: { ...f.layout!, fields } } : f;
  }

  /** The word or frame that is there, entered again with what differs. */
  function again({ place, rest, to, join, shared }: Next): { problems: Problems; frame?: Frame } {
    const signals = [...place.held.map((h) => h.signal), ...join.map((g) => g.signal)];
    const was = definitionRevision(d, place.definition)!;
    const ids = place.held.map((h) => h.signal.id);
    const own: DefinitionRevision = { ...was, state: 'working', released: undefined, signalIds: ids, encodings: [{ ...was.encodings.find((e) => e.id === place.encoding)!, frames: [{ ...place.frame, signalIds: ids } as EncodingFrame] }] };
    const alone = { signals, subsystems: [], deviceTypes: [x.type], definitions: [{ id: 'draft', revisions: [own] }], interfaces: [], messages: [], devices: [], buses: [], realizations: [], subscriptions: [], mappings: [] } as unknown as InstanceDesign;
    const at = { definition: place.definition, encoding: place.encoding, frame: place.frame.id, type: x.type, port };
    const q = small(signals);
    const now = draftOf(q, alone, at);
    if ('why' in now) return { problems: { frame: now.why } };
    const change = (h: Held) => changes.get(h.key)!;
    if ('word' in now) {
      const w = now.word as WordDraft;
      const spots = [{ id: w.signal.id, first: w.first, last: w.last }, ...(w.others ?? [])];
      const flags = [
        ...rest.map((h) => { const s = spots.find((o) => o.id === h.signal.id)!; return { id: s.id, first: change(h).first ?? s.first, last: change(h).last ?? s.last }; }),
        ...join.map((g) => ({ id: g.signal.id, first: g.cells.first ?? '', last: g.cells.last ?? '' })),
      ];
      for (const g of join) disagree(g, { rate: shared.rate ?? w.rate, sdi: shared.sdi ?? w.sdi, ssm: shared.ssm ?? w.ssm });
      const [first, ...others] = flags;
      const draft: WordDraft = {
        ...w, ...(to === undefined ? {} : { label: labelText(to) }), rate: shared.rate ?? w.rate, sdi: shared.sdi ?? w.sdi, ssm: shared.ssm ?? w.ssm,
        first: first.first, last: first.last, scale: (rest[0] && change(rest[0]).scale) ?? w.scale, signal: { ...existing(first.id), was: first.id }, others, short: true,
      };
      return strip(repack(q, alone, at, { word: draft }, trialIds()), place, rest, join);
    }
    const f = now.frame as FrameDraft;
    const rows: FrameRow[] = [
      ...rest.map((h) => {
        const r = f.rows.find((o) => o.signal.id === h.signal.id)!;
        const y = change(h);
        const width = y.width ?? r.width;
        const kind = /^([iu])\d+$/.exec(r.raw)?.[1];
        const size = [8, 16, 32, 64].find((n) => n >= Number(width));
        // A field that states no scale counts in ones. Left empty, the form would take the resolution that is required.
        return { ...r, start: y.start ?? r.start, width, scale: y.scale ?? (r.scale || (isNumeric(h.signal.type) ? '1' : '')), offset: y.offset ?? r.offset, raw: y.width !== undefined && kind && size ? `${kind}${size}` as FrameRow['raw'] : r.raw };
      }),
      ...join.map(rowFor),
    ];
    for (const g of join) disagree(g, { rate: shared.rate ?? f.rate });
    return strip(repack(q, alone, at, { frame: { ...f, short: true, ...(to === undefined ? {} : { address: to }), rate: shared.rate ?? f.rate, rows } }, trialIds()), place, rest, join);
  }
  /** A signal that joins has the rate, SDI and SSM of the word or frame. */
  function disagree(g: Going, has: Cells): void {
    for (const col of SHARED) {
      const mine = g.cells[col];
      if (mine === undefined || has[col] === undefined) continue;
      const same = col === 'rate' ? readNumber(mine) === readNumber(has[col]!) : bitsOf(mine) === undefined || bitsOf(has[col]) === undefined || bitsOf(mine) === bitsOf(has[col]);
      if (!same) say(g.key, g.name, `It joins a ${words ? 'word' : 'frame'} that has the ${col === 'rate' ? 'rate' : col.toUpperCase()} ${has[col]}. The row says ${mine}.`);
    }
  }
  /** A list of signals is only written where there was one, or where it says something new. */
  function strip(got: { problems: Problems; frame?: Frame }, place: Place, rest: Held[], join: Going[]): { problems: Problems; frame?: Frame } {
    if (Object.keys(got.problems).length || !got.frame) return { problems: Object.keys(got.problems).length ? got.problems : { frame: 'It cannot be laid out from this.' } };
    if (place.frame.signalIds || join.length || rest.length !== place.held.length) return { problems: {}, frame: got.frame };
    const { signalIds: _all, ...frame } = got.frame;
    return { problems: {}, frame };
  }
  function rowFor(g: Going): FrameRow {
    return { signal: existing(g.signal.id), start: g.cells.start ?? '', width: g.cells.width ?? '', raw: '', scale: g.cells.scale ?? '', offset: g.cells.offset ?? '' };
  }
  /** A word or frame that the port did not have. */
  function made(all: Going[]): { problems: Problems; frame?: Frame } {
    const q = small(all.map((g) => g.signal));
    const empty = { ...NO_DESIGN, signals: q.signals };
    const at = { type: x.type, port };
    const [head, ...others] = all;
    const differ = SHARED.filter((col) => new Set(all.flatMap((g) => g.cells[col] ?? [])).size > 1);
    if (differ.length) return { problems: { rate: `The rows of one ${words ? 'word' : 'frame'} say different things: ${list(differ.map((y) => (y === 'rate' ? 'rate' : y.toUpperCase())))}.` } };
    const once = (col: Column) => all.map((g) => g.cells[col]).find((y) => y !== undefined) ?? '';
    if (!words) return enterFrame(q, empty, at, { address: head.cells.address ?? '', rate: once('rate'), bytes: x.bytes, byteOrder: 'little', message: PICK, rows: all.map(rowFor), short: true }, trialIds());
    const give = trialIds();
    let got = enterWord(q, empty, at, { label: labelText(head.cells.label ?? ''), rate: once('rate'), sdi: once('sdi'), ssm: once('ssm'), first: head.cells.first ?? '', last: head.cells.last ?? '', scale: head.cells.scale ?? '', signal: existing(head.signal.id), message: PICK, short: true }, give);
    for (const [i, g] of others.entries()) {
      if (Object.keys(got.problems).length) break;
      const design = got.result.design;
      const own = design.interfaces[0].revisions[0];
      got = enterWord(q, design, { ...at, revisionId: own.id }, { label: labelText(head.cells.label ?? ''), rate: '', sdi: '', ssm: '', first: g.cells.first ?? '', last: g.cells.last ?? '', scale: '', signal: existing(g.signal.id), message: { ...PICK, output: own.outputs[0].id } }, give);
      got = { ...got, problems: Object.fromEntries(Object.entries(got.problems).map(([k, text]) => [`other${i}.${k}`, text])) };
    }
    return { problems: got.problems, frame: Object.keys(got.problems).length ? undefined : got.result.design.definitions[0]?.revisions[0].encodings[0].frames[0] as Frame | undefined };
  }

  // Two words with one label. Those that were so before are for Checks.
  const at = new Map<string, typeof final>();
  for (const y of final) { const key = addressKey(bus, words, frameAddress(bus, y.f)); at.set(key, [...(at.get(key) ?? []), y]); }
  for (const all of at.values()) {
    if (all.length < 2) continue;
    for (const y of all) if (y.touched) for (const twin of addressTwins(bus, all, y.f)) {
      const o = all.find((z) => z.f === twin.f)!;
      if (y.keys[0]) say(y.keys[0].key, y.keys[0].name, `${o.keys[0]?.name ?? 'Another signal'} has the same ${words ? 'label' : 'ID'}.`);
    }
  }
  if (added.has('')) say('', '', 'Choose the message that the new signals go into.');
  if (wrong.length) return { design: d, problems: wrong.map((y) => (y.name ? `${y.name}: ${y.text}` : y.text)), notes: [], wrong, short };

  // One change for each message.
  const definitions = new Map<string, (content: DefinitionContent) => DefinitionContent | undefined>();
  const touched = new Set([...[...frames.keys()].map((id) => places.get(id)!.definition), ...[...added.keys()].map((o) => x.held.find((h) => h.output === o)!.definition)]);
  const dropped = new Set<string>();
  for (const definition of touched) {
    const mine = x.held.filter((h) => h.definition === definition);
    const extra = [...added].filter(([o]) => mine.some((h) => h.output === o)).flatMap(([, f]) => f);
    const encoding = mine[0].encoding;
    definitions.set(definition, (content) => {
      const before = explicit(content);
      const encodings = before.encodings.map((e) => ({
        ...e, frames: [...e.frames.flatMap((f) => { if (!frames.has(f.id) || !places.has(f.id)) return [f]; const now = frames.get(f.id); return now ? [{ ...now, id: f.id } as EncodingFrame] : []; }), ...(e.id === encoding ? extra as EncodingFrame[] : [])],
      }));
      const carried = new Set(encodings.flatMap((e) => e.frames.flatMap((f) => f.signalIds ?? layoutSignals(f.layout))));
      const here = new Set(mine.map((h) => h.signal.id));
      const signalIds = [...before.signalIds.filter((id) => carried.has(id) || !here.has(id)), ...[...carried].filter((id) => !before.signalIds.includes(id))];
      const left = encodings.filter((e) => e.frames.length || !before.encodings.find((o) => o.id === e.id)!.frames.length);
      for (const e of encodings) if (!left.includes(e)) dropped.add(e.id);
      if (!signalIds.length) return undefined;
      const same = signalIds.length === before.signalIds.length && signalIds.every((id, i) => id === before.signalIds[i]);
      // Where no signal comes or goes, the lists stay as they were written.
      return { ...before, signalIds, encodings: !same ? left : left.map((e) => { const old = content.encodings.find((o) => o.id === e.id); return old?.frames.length === 1 && !old.frames[0].signalIds && e.frames.length === 1 ? { ...e, frames: e.frames.map(({ signalIds: _all, ...f }) => f as EncodingFrame) } : e; }) };
    });
  }
  const protocolOf = new Set(x.held.map((h) => h.encoding));
  const done = reviseTogether(d, x.revisionId, {
    definitions, signals: fresh, sheets: (next, made) => withSheet(made.supplierSheets, sheetFor(next, made, x, fresh, signalOf)),
    content: (y) => ({
      ...y, description: withSource(y.description, port.id, x.source),
      outputs: y.outputs.map((o) => {
        if (!o.encodings.some((e) => dropped.has(e))) return o;
        const encodings = o.encodings.filter((e) => !dropped.has(e));
        return { ...o, encodings, ports: encodings.some((e) => protocolOf.has(e)) ? o.ports : o.ports.filter((id) => id !== port.id) };
      }),
    }),
  }, newId);
  return { ...done, wrong, short };
}

/** Which row each value is from, and why rows were left out. The frames have their IDs by now, and a signal can be in another one than before. */
function sheetFor(d: InstanceDesign, made: InterfaceRevision, x: DraftOrder, fresh: Signal[], signalOf: ReadonlyMap<string, string>): SupplierSheet {
  const now = heldOn(fresh.length ? { ...x.project, signals: [...x.project.signals, ...fresh] } : x.project, d, made, x.port);
  const keys = new Set(now.map((h) => h.key));
  const taken = x.comparison.rows.filter((r) => ['new', 'changed', 'kept', 'same'].includes(r.state));
  // What stayed in its frame is there by its key. Of the rest each row gets a place of its signal that no other row has.
  const stays = new Set(taken.flatMap((r) => (r.held && keys.has(r.held.key) ? [r.held.key] : [])));
  const free = new Map<string, Held[]>();
  for (const h of now) if (!stays.has(h.key)) free.set(h.signal.id, [...(free.get(h.signal.id) ?? []), h]);
  const placeFor = (r: RowResult): string | undefined => {
    if (r.held && stays.has(r.held.key)) return r.held.key;
    const all = free.get(r.held?.signal.id ?? signalOf.get(r.row.key) ?? '') ?? [];
    const cells = r.read.cells;
    const address = addressKey(portBus(x.port), takesWords(x.port), cells.label ?? cells.address);
    const one = all.find((h) => h.address === address) ?? (all.length === 1 ? all[0] : undefined);
    if (one) all.splice(all.indexOf(one), 1);
    return one?.key;
  };
  const rows = taken.flatMap((r): TakenRow[] => { const key = placeFor(r); return key === undefined ? [] : [{ key, row: r.row.n, id: r.row.id, ...(r.row.page ? { page: r.row.page } : {}) }]; });
  const left = x.comparison.rows.flatMap((r) => (r.state === 'out' && r.left?.reason.trim() ? [{ row: r.row.n, ...(r.row.page ? { page: r.row.page } : {}), ...(r.row.id ? { id: r.row.id } : {}), name: r.row.name, says: saysOf(r.row), reason: r.left.reason.trim() }] : []));
  return { port: x.port.id, ...x.source, rows: rowsText(rows), ...(left.length ? { left } : {}) };
}

/** What a revision is compared with, and whether it can take a change from here. */
export function takesDraft(d: InstanceDesign, revisionId: string): string | undefined {
  const r = interfaceRevision(d, revisionId);
  if (!r || r.state === 'released') return undefined;
  const pinned = d.devices.filter((o) => o.interfaceRevision === revisionId).map((o) => o.name ?? o.id);
  return pinned.length ? `${r.name} ${r.label} is a working revision that ${list(pinned.slice(0, 5))} ${pinned.length === 1 ? 'uses' : 'use'}. A change would reach ${pinned.length === 1 ? 'it' : 'them'} at once, so release ${r.label} first.` : undefined;
}
