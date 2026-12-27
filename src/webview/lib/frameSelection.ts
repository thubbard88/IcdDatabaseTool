import type { Frame, Layout, LayoutField, Message, Project, Realization } from '../../core/model/types';
import { codeEntries, frameName, frameSignals, layoutSignals, placeOf, signalsOf } from '../../core/frames';
import { position, usage } from '../../core/layout';
import type { Target } from './router';
import { busByName, messageById, publishersOf, realizationsOf, signalById } from '../../core/routing';
import { receiversOf } from '../../core/connections';
import { realizationText } from '../../core/sources';

/** What can be selected in a frame, and how a link or an earlier choice is matched to the project as it is now. */

export type FrameItem =
  | { key: string; kind: 'signal' | 'protocol'; field: LayoutField; start: number; len: number }
  | { key: string; kind: 'spare'; start: number; len: number }
  /** Carried by the frame, but given no position in its layout. */
  | { key: string; kind: 'unplaced'; signalId: string };

export type Placed = Extract<FrameItem, { start: number }>;
export const isPlaced = (x: FrameItem): x is Placed => x.kind !== 'unplaced';

/** Signals one field carries: usually one, several when it packs them, none for a protocol field. */
export const fieldSignals = (f: LayoutField): string[] => [...new Set([f.signalId, ...codeEntries(f).map((c) => c.signalId)].filter((x): x is string => !!x))];

/** A field is known by its tag. Its start is added only where a frame uses one tag twice. */
export function fieldKey(l: Layout, f: LayoutField): string {
  return l.fields.filter((x) => x.tag === f.tag).length > 1 ? `${f.tag}@${f.start}` : f.tag;
}

/** Known by the range itself, so a spare run is one thing however many bytes it crosses. */
export const spareKey = (start: number, len: number) => `spare:${start}+${len}`;

/** Fields and spare runs in order of position, then signals without a position. */
export function frameItems(layout: Layout | undefined, carried: string[] = []): FrameItem[] {
  const placed: Placed[] = layout
    ? [
        ...layout.fields.map((f): Placed => ({ key: fieldKey(layout, f), kind: fieldSignals(f).length ? 'signal' : 'protocol', field: f, start: f.start, len: f.len })),
        ...usage(layout).gaps.map((g): Placed => ({ key: spareKey(g.start, g.len), kind: 'spare', ...g })),
      ].sort((a, b) => a.start - b.start)
    : [];
  const known = new Set(layoutSignals(layout));
  return [...placed, ...carried.filter((id) => !known.has(id)).map((id): FrameItem => ({ key: `signal:${id}`, kind: 'unplaced', signalId: id }))];
}

/** What was asked for: a link's target, or a choice made here. `item` is the key of a spare run or an unplaced signal. */
export type Wanted = Omit<Target, 'publisher'> & { item?: string };

export interface Choice {
  label: string;
  wanted: Wanted;
}

export interface Selection {
  realization?: Realization;
  frame?: Frame;
  item?: FrameItem;
  /** The signal looked at, where the item carries one or more. */
  signal?: string;
  receiver?: string;
  /** What was asked for and is not there. Nothing is put in its place. */
  missing?: { text: string; choices: Choice[] };
}

const nameOf = (p: Project, id: string) => signalById(p, id)?.name ?? id;

/**
 * Matches what was asked for to the project. With nothing asked for, the first
 * realization and frame are shown and no field is selected. Something asked for
 * that is gone is reported, with the records there are to choose from.
 */
export function resolveSelection(p: Project, m: Message, w: Wanted): Selection {
  const all = realizationsOf(p, m.id, true);
  const keep = w.finding ? { finding: w.finding } : {};
  const toRealization = (r: Realization): Choice => ({ label: `${realizationText(p, r)} (${r.id})`, wanted: { ...keep, realization: r.id } });
  const gone = (text: string, choices: Choice[], found: Selection = {}): Selection => ({ ...found, missing: { text, choices } });

  let realization: Realization | undefined;
  if (w.realization) {
    realization = all.find((r) => r.id === w.realization);
    if (!realization) return gone(`${m.name} is no longer on a bus as ${w.realization}.`, all.map(toRealization));
  } else if (w.frame) {
    realization = all.find((r) => r.frames.some((f) => f.id === w.frame));
    if (!realization) return gone(`Frame ${w.frame} is no longer in ${m.name}.`, all.map(toRealization));
  } else if (w.signal) {
    const having = all.filter((r) => !r.example && signalsOf(p, r).includes(w.signal!));
    if (having.length !== 1) {
      return gone(having.length ? `${nameOf(p, w.signal)} is on several buses. Choose one.` : `No frame of ${m.name} carries ${nameOf(p, w.signal)}.`,
        having.length ? having.map((r) => ({ ...toRealization(r), wanted: { ...w, realization: r.id } })) : all.map(toRealization));
    }
    [realization] = having;
  } else [realization] = all;
  if (!realization) return {};

  const r = realization;
  const bus = busByName(p, r.bus);
  const toFrame = (f: Frame): Choice => ({ label: frameName(bus, f) || f.id, wanted: { ...keep, realization: r.id, frame: f.id } });
  let frame: Frame | undefined;
  if (w.frame) {
    frame = r.frames.find((f) => f.id === w.frame);
    if (!frame) return gone(`Frame ${w.frame} is no longer in ${realizationText(p, r)}.`, r.frames.map(toFrame), { realization });
  } else if ((w.signal || w.field || w.item) && r.frames.length > 1) {
    const having = r.frames.filter((f) => (w.signal
      ? frameSignals(p, r, f).signalIds.includes(w.signal) || layoutSignals(f.layout).includes(w.signal)
      : frameItems(f.layout).some((x) => x.key === (w.field ?? w.item))));
    if (having.length !== 1) return gone(having.length ? 'Several frames match this link. Choose one.' : `No frame of ${realizationText(p, r)} carries ${w.signal ? nameOf(p, w.signal) : w.field ?? 'it'}.`, (having.length ? having : r.frames).map((f) => ({ ...toFrame(f), wanted: having.length ? { ...w, realization: r.id, frame: f.id } : toFrame(f).wanted })), { realization });
    [frame] = having;
  } else [frame] = r.frames;
  if (!frame) return { realization };

  const f = frame;
  const at = { ...keep, realization: r.id, frame: f.id };
  const here: Selection = { realization, frame };
  const items = frameItems(f.layout, frameSignals(p, r, f).signalIds);
  const toItem = (x: FrameItem): Choice[] =>
    x.kind === 'spare' ? [] : [{
      label: x.kind === 'unplaced' ? nameOf(p, x.signalId) : `${x.field.name}, ${position(f.layout!, x)}`,
      wanted: { ...at, ...(x.kind === 'unplaced' ? { item: x.key } : { field: x.key }) },
    }];
  const others = items.flatMap(toItem);
  const where = frameName(bus, f) || f.id;

  let item: FrameItem | undefined;
  if (w.field) {
    item = items.find((x) => (x.kind === 'signal' || x.kind === 'protocol') && x.key === w.field);
    const same = items.filter((x) => (x.kind === 'signal' || x.kind === 'protocol') && x.field.tag === w.field);
    if (!item && same.length > 1) return gone(`${same.length} fields in ${where} are tagged ${w.field}. Choose one.`, same.flatMap(toItem), here);
    if (!item) return gone(`Field ${w.field} is no longer in ${where}.`, others, here);
  } else if (w.item) {
    item = items.find((x) => x.key === w.item);
    if (!item) return gone(w.item.startsWith('spare:') ? 'The spare bits selected earlier have changed.' : `That signal is no longer in ${where}.`, others, here);
  } else if (w.signal) {
    const place = placeOf(f.layout, w.signal);
    item = items.find((x) => (x.kind === 'unplaced' ? x.signalId === w.signal : place && 'field' in x && x.field === place.field));
    if (!item) return gone(`${nameOf(p, w.signal)} is no longer in ${where}.`, others, here);
  }
  if (!item) return here;

  const signals = itemSignals(item);
  const picked: Selection = { ...here, item, ...(signals.length === 1 ? { signal: signals[0] } : {}) };
  if (w.signal && !signals.includes(w.signal)) {
    const now = items.filter((x) => itemSignals(x).includes(w.signal!));
    return gone(`${itemName(p, item)} no longer carries ${nameOf(p, w.signal)}.`, now.flatMap(toItem), picked);
  }
  if (w.signal) picked.signal = w.signal;
  if (w.receiver) {
    if (receiversOf(p, r).includes(w.receiver) && !r.example) picked.receiver = w.receiver;
    else return gone(`${w.receiver} no longer receives ${m.name} on ${r.bus}.`, [], picked);
  }
  return picked;
}

export const itemSignals = (x: FrameItem): string[] => (x.kind === 'unplaced' ? [x.signalId] : x.kind === 'spare' ? [] : fieldSignals(x.field));
export const itemName = (p: Project, x: FrameItem): string => (x.kind === 'unplaced' ? nameOf(p, x.signalId) : x.kind === 'spare' ? 'Spare' : x.field.name);

export interface TimingChoice {
  receivers: string[];
  /** Why there is no timing to compare. */
  reason?: string;
}

/** Which receivers a signal's timing can be compared for, or why it cannot be. */
export function timingChoice(p: Project, r: Realization, f: Frame, item: FrameItem, signalId: string | undefined): TimingChoice {
  const no = (reason: string): TimingChoice => ({ receivers: [], reason });
  if (item.kind === 'spare') return no('Spare bits carry no signal, so there is no timing to compare.');
  if (item.kind === 'protocol') return no('This field belongs to the protocol, not to a signal, so it has no delay of its own.');
  if (!signalId) return no('This field carries several signals. Choose one first.');
  const s = signalById(p, signalId);
  if (!s) return no(`Signal ${signalId} is not in the catalogue.`);
  if (r.example) return no('This frame is only an example. It is left out of timing.');
  const m = messageById(p, r.messageId);
  if (!m) return no('This frame belongs to no message.');
  if (!frameSignals(p, r, f).signalIds.includes(signalId)) return no(`The frame does not list ${s.name} among its signals.`);
  if (!publishersOf(p, m).length) return no(`No LRU publishes ${m.name}.`);
  const receivers = receiversOf(p, r);
  return receivers.length ? { receivers } : no(`${m.name} reaches no receiver on ${r.bus}.`);
}
