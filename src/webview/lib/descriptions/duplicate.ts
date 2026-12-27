import type { Frame, PortType, Project, Signal } from '../../../core/model/types';
import { placementOf, RAW_TYPES, type RawType } from '../addSignalFrames';
import { placeOf } from '../../../core/frames';
import { dbcPlace, wireBits } from '../../../core/dbc/bits';
import { codeSpan } from '../../../core/encoding';
import { emptyForm, isNumeric } from '../../../core/newSignal';
import { signalById } from '../../../core/routing';
import { benchBus, type SignalPick, type WordDraft } from './entry';
import { type FrameDraft, type FrameRow } from './frameEntry';

/**
 * A word, frame or signal to begin another from: what its form is filled with. Nothing is copied that names it: the
 * label or ID and the name of each signal are left to be given, and the edit and its checks are those of entry.
 */

/** A new signal like this one, without its name. What the aircraft requires of this one is not required of the copy, so it is left out, as is what the form does not show. */
export function likeSignal(s: Signal): SignalPick {
  return {
    id: '',
    form: { ...emptyForm(), type: s.type, unit: s.unit ?? '', min: s.min === undefined ? '' : String(s.min), max: s.max === undefined ? '' : String(s.max) },
    values: s.enumValues?.filter((v) => !v.reserved).map((v) => `${v.value} ${v.name}`).join(', ') ?? '',
  };
}

/** What a field of the word says besides where it is: "01 = this unit". */
const meant = (f: Frame, tag: string): string => {
  const text = f.layout?.fields.find((x) => x.tag === tag)?.detail.split(' · ').slice(1).join(' · ') ?? '';
  return /^[01]{2}\s*=/.test(text) ? text : '';
};

/**
 * The form of a word, filled from a word and one signal in it. `alone` is false for a signal of a word that several share:
 * its SDI and SSM are of the word, and would be refused should the copy join a word that has them.
 */
export function copyOfWord(p: Project, port: PortType, f: Frame, signalId: string, alone: boolean): { draft: Partial<WordDraft> } | { why: string } {
  const s = signalById(p, signalId);
  if (!s) return { why: `${signalId} does not exist.` };
  const at = placeOf(f.layout, signalId);
  const bnr = isNumeric(s.type);
  const placed = at && f.layout ? placementOf(benchBus(port), s, f.layout, at.field) : undefined;
  if (placed && Number(placed.offset)) return { why: 'Its value has an offset, which the form of a word has no box for.' };
  const start = placed ? Number(placed.start) : undefined;
  return {
    draft: {
      rate: String(f.rateHz), sdi: alone ? meant(f, 'SDI') : '', ssm: alone ? meant(f, 'SSM') : '',
      first: start === undefined ? '' : String(start + 1), last: start === undefined || bnr ? '' : String(start + Number(placed!.width)),
      scale: bnr && at?.code?.scale !== undefined ? String(at.code.scale) : '',
      signal: likeSignal(s),
    },
  };
}

/** The form of a CAN or CAN FD frame, filled from a frame and the signals given of it. */
export function copyOfFrame(p: Project, port: PortType, f: Frame, signalIds: string[]): { draft: Partial<FrameDraft> } | { why: string } {
  const big = f.layout?.byteOrder === 'big';
  const rows = signalIds.flatMap((id): FrameRow[] => {
    const s = signalById(p, id);
    if (!s) return [];
    const at = placeOf(f.layout, id);
    const code = at?.code;
    const { start: from, width: wide } = at ? codeSpan(f.layout!, at.field, code ?? { name: '', value: '', raw: '' }) : {};
    // The form counts the start bits of a Motorola frame as a DBC file does.
    const bits = big && from !== undefined ? wireBits(f.layout!, from, wide!) : undefined;
    return [{
      signal: likeSignal(s),
      start: big ? String((bits && dbcPlace(bits, false)?.start) ?? '') : String(from ?? ''), width: String(wide ?? ''),
      raw: (RAW_TYPES as readonly string[]).includes(code?.raw ?? '') && isNumeric(s.type) ? (code!.raw as RawType) : '',
      scale: isNumeric(s.type) && code?.scale !== undefined ? String(code.scale) : '', offset: isNumeric(s.type) && code?.offset ? String(code.offset) : '',
    }];
  });
  if (!rows.length) return { why: 'It carries no signal that exists.' };
  return { draft: { rate: String(f.rateHz), bytes: String(f.payloadBytes ?? 8), byteOrder: big ? 'big' : '', rows } };
}
