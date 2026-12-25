import type { Frame, PortType, Project, Signal } from '../../model/types';
import { buildPlan, type Plan } from '../addMessagePlan';
import { emptyLayout } from '../dbc/bits';
import { encodingBasis, type RawType } from '../addSignalFrames';
import { placeOf } from '../frames';
import type { Edited, InstanceDesign, NewId } from '../instances/types';
import { isNumeric, plainName, readNumber, type Problems } from '../newSignal';
import { apply, asMessage, bench, benchBus, chosenSignal, messageOn, type MessagePick, type Place, type SignalPick } from './entry';

/**
 * Entering a CAN or CAN FD frame on a port of a description, with no bus. The frame and its signals are judged as a
 * message is laid out on a bus in Add Message, one signal after the other.
 */
export interface FrameRow {
  signal: SignalPick;
  /** Bits of the payload, counted from 0. */
  start: string; width: string;
  /** Empty: unsigned, or signed for a signal that goes below zero with no offset. */
  raw: '' | RawType;
  scale: string; offset: string;
  /** Counts that a value of a frame that is changed never takes. They have no box. */
  invalid?: string; reserved?: string;
}
export interface FrameDraft {
  address: string; rate: string; bytes: string;
  /** Empty is Intel (little-endian). */
  byteOrder: '' | 'little' | 'big';
  /** How the start bits of a Motorola frame are counted: as in a DBC file (the default), or from the top bit of byte 0. */
  numbering?: 'dbc' | 'top';
  /** The frame is there already, and nobody has said its byte order. */
  orderOpen?: boolean;
  rows: FrameRow[]; message: MessagePick;
}

/**
 * The position in a Motorola layout, where bit 0 is the top bit of byte 0, of a start bit as typed. A DBC file numbers
 * the highest bit of a value with 7 as the top bit of byte 0. What is not a whole number stays as typed, to be refused.
 */
export function motorolaStart(x: Pick<FrameDraft, 'byteOrder' | 'numbering'>, typed: string): string {
  const n = readNumber(typed);
  return x.byteOrder !== 'big' || x.numbering === 'top' || n === undefined || !Number.isInteger(n) || n < 0 ? typed.trim() : String(n - (n % 8) + 7 - (n % 8));
}

export const takesFrames = (port: PortType): boolean => port.protocol === 'CAN' || port.protocol === 'CAN FD';

function rawFor(row: FrameRow, s: Signal): RawType {
  if (row.raw) return row.raw;
  const width = readNumber(row.width) ?? 8;
  const signed = isNumeric(s.type) && (s.min ?? 0) < 0 && !readNumber(row.offset);
  const size = width <= 8 ? 8 : width <= 16 ? 16 : width <= 32 ? 32 : 64;
  return `${signed ? 'i' : 'u'}${size}` as RawType;
}

/** The boxes of the frame by the names that the rules give them. */
const OF_FRAME: Record<string, string> = { address: 'address', rateHz: 'rate', payloadBytes: 'bytes', byteOrder: 'byteOrder' };
const OF_ROW: Record<string, string> = { start: 'start', width: 'width', scale: 'scale', offset: 'offset', raw: 'raw' };

export interface FrameEntry {
  /** By field; those of a signal as "row0.start". With any, nothing is made. */
  problems: Problems;
  result: Edited;
  /** The frame as far as it can be laid out, for the picture of its payload. */
  frame?: Frame;
}

export function enterFrame(p: Project, d: InstanceDesign, place: Place, x: FrameDraft, newId: NewId): FrameEntry {
  const problems: Problems = {};
  let frame: Frame | undefined;
  const refused = (): FrameEntry => {
    // Every empty box is told at once, also where the rules below stopped before it.
    if (!x.address.trim()) problems.address ??= 'Give the frame its ID.';
    if (!x.rate.trim()) problems.rate ??= 'Enter the transmit rate.';
    x.rows.forEach((row, i) => {
      const type = (row.signal.id ? p.signals.find((s) => s.id === row.signal.id)?.type : undefined) ?? row.signal.form.type;
      if (!row.start.trim()) problems[`row${i}.start`] ??= 'Enter the first position.';
      if (!row.width.trim() && type !== 'bool') problems[`row${i}.width`] ??= 'Enter the width.';
      if (isNumeric(type) && !row.signal.id && !row.scale.trim()) problems[`row${i}.scale`] ??= 'Enter the scale.';
    });
    return { problems, result: { design: d, problems: Object.values(problems), notes: [] }, frame };
  };
  const on = messageOn(p, d, place, x.message, problems);
  if (!on) return refused();
  const { output, message, encoding } = on;
  if (!x.rows.length) problems.frame = 'A frame carries at least one signal. Add one.';
  const signals = x.rows.map((row, i) => {
    const own: Problems = {};
    const scale = row.scale.trim() || (row.signal.id ? p.signals.find((s) => s.id === row.signal.id)?.resolution ?? '' : '');
    const s = chosenSignal(p, row.signal, scale, own, newId);
    for (const [field, text] of Object.entries(own)) problems[`row${i}.${field}`] = text;
    return s;
  });
  if (signals.some((s) => !s)) return refused();
  const all = signals as Signal[];
  all.forEach((s, i) => {
    // Signals that have no name yet are not one signal.
    if (all.findIndex((y) => y.id === s.id || (!!plainName(s.name) && plainName(y.name) === plainName(s.name))) < i) problems[`row${i}.${x.rows[i].signal.id ? 'signal' : 'name'}`] = `${s.name} is in this frame already.`;
    if (encoding?.frames.some((f) => placeOf(f.layout, s.id))) problems[`row${i}.signal`] = `${s.name} is in a frame of ${message!.name} already.`;
  });
  const bus = benchBus(place.port);
  const { project } = bench(p, d, place, { output: message ? output!.id : '', signals: all, name: x.message.name.trim() || 'New message' });
  const id = 'entry-F1';
  const plan: Plan = {
    realizationId: message && encoding ? `${output!.id} ${encoding.id}` : 'entry',
    // The order is put on the layout below: the places are judged the same way in both.
    frames: [{ id, label: '', address: x.address.trim(), rateHz: x.rate.trim(), payloadBytes: x.bytes.trim(), byteOrder: '' }],
    fields: all.map((s, i) => {
      const row = x.rows[i];
      const numeric = isNumeric(s.type);
      return {
        signalId: s.id, frameId: id, raw: rawFor(row, s), start: motorolaStart(x, row.start), width: row.width.trim() || (s.type === 'bool' ? '1' : ''),
        scale: numeric ? row.scale.trim() || (row.signal.id ? s.resolution ?? '' : '') : '1', offset: numeric ? row.offset.trim() || '0' : '0', invalid: row.invalid ?? '', reserved: row.reserved ?? '', basis: encodingBasis(s),
      };
    }),
  };
  const made = buildPlan(project, (signal) => asMessage(message ? output!.id : 'entry', signal), bus.name, plan);
  for (const { field, text } of made.problems) {
    const row = all.findIndex((s) => field?.startsWith(`${bus.name}-${s.id}-`));
    const key = field?.split('-').at(-1) ?? '';
    // The name of the frame or signal, with which each sentence begins, is said by where it stands.
    // Start bits typed as in a DBC file are not the numbers that the rules speak of.
    const said = text.replace(/^[^:]*: /, '') + (x.byteOrder === 'big' && x.numbering !== 'top' && /\bbits? \d/.test(text) ? ' These are the bits of the picture.' : '');
    if (row >= 0) problems[`row${row}.${OF_ROW[key] ?? 'signal'}`] ??= said;
    else problems[OF_FRAME[key] ?? 'frame'] ??= said;
  }
  if (!x.address.trim()) problems.address ??= 'Give the frame its ID.';
  if (place.port.variant && /2\.0\s*A\b/i.test(place.port.variant) && Number(x.address) > 0x7ff) problems.address ??= `${place.port.id} is ${place.port.variant}, which has 11-bit IDs only, up to 0x7FF.`;
  frame = made.frames[0]?.frame;
  if (frame?.layout && x.byteOrder === 'big') {
    const { fields: _none, total: _total, ...motorola } = emptyLayout(1, false);
    frame = { ...frame, layout: { ...frame.layout, ...motorola } };
  }
  if (Object.keys(problems).length) return refused();
  if (!frame) { problems.frame = 'The frame cannot be laid out from this.'; return refused(); }
  const fresh = all.filter((_, i) => !x.rows[i].signal.id);
  return { problems, frame, result: apply(p, d, place, x.message, fresh, all.map((s) => s.id), { ...frame, id: '' }, newId) };
}

export const frameEdit = (p: Project, place: Place, x: FrameDraft) => (d: InstanceDesign, newId: NewId): Edited => enterFrame(p, d, place, x, newId).result;
