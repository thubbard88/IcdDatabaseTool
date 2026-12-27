import type { Frame, Signal } from '../../core/model/types';
import { frameAddress } from './frames';
import { isPositive } from './inputFaults';
import type { FrameAssignment, InstanceDesign, Transmission } from './instances/types';
import { definitionRevision, effectiveFrame, messageOf, outputOf, setHere, sharedFrame } from './instances/values';

/**
 * Where a figure comes from (issue 307), by what the stored field means today. It only reads: a side that the model does
 * not hold has no text, and is never filled from another side.
 *
 * On the signal, which every sender shares: `rateHz` ("slowest update rate that is acceptable"), `onChange`, `range`,
 * `min`, `max` and `resolution` ("smallest step that is needed") are Required; `latencyMs` ("specified delay of the
 * publishing LRU") is Specified; `endToEndMs` ("longest acceptable time") is Required.
 *
 * On a frame: its rate, address, layout and scale are Specified when an LRU description holds them, and what an
 * installed LRU sets for itself is Configured. Without a description nobody has said whose figure it is, so it is not
 * Specified: it is what this project sends.
 */
export type FigureOrigin = 'Specified' | 'Configured' | 'Required' | 'Calculated';

export const NOT_STATED = 'Not stated';

export interface Figure {
  origin: FigureOrigin;
  /** Absent: not stated. */
  text?: string;
  /** Of an installed LRU: true when set for it, false when it takes the shared value. Absent elsewhere. */
  here?: boolean;
}

export type SignalField = 'rate' | 'range' | 'resolution' | 'sourceDelay' | 'endToEnd';
export type FrameSetting = 'rate' | 'address' | 'layout';
type BusOf = Parameters<typeof frameAddress>[0];

const withUnit = (text: string, unit: string | undefined) => (unit ? `${text} ${unit}` : text);
const ms = (v: number | undefined) => (v === undefined ? undefined : `${v} ms`);

function requiredText(s: Signal, field: SignalField): string | undefined {
  switch (field) {
    case 'rate': return s.onChange ? 'On change' : s.rateHz === undefined ? undefined : `${s.rateHz} Hz`;
    case 'range': {
      const text = s.range || (s.min !== undefined && s.max !== undefined ? `${s.min} to ${s.max}` : undefined);
      return text === undefined ? undefined : withUnit(text, s.unit);
    }
    case 'resolution': return s.resolution ? withUnit(s.resolution, s.unit) : undefined;
    case 'endToEnd': return ms(s.endToEndMs);
    // No requirement of the aircraft is held for the delay inside the publisher.
    case 'sourceDelay': return undefined;
  }
}
export const requiredFigure = (s: Signal, field: SignalField): Figure => ({ origin: 'Required', text: requiredText(s, field) });

/**
 * The specified side of a signal's own fields: only the source delay, and it is one figure for the signal whatever LRU
 * sends it. A specified rate or resolution is of a frame: `specifiedFigure` and `specifiedStep`.
 */
export const specifiedSignalFigure = (s: Signal, field: SignalField): Figure => ({ origin: 'Specified', text: field === 'sourceDelay' ? ms(s.latencyMs) : undefined });

/** Whether a description holds this encoding of this revision: an interface offers it, or a supplier's package brought the revision. */
export function describedEncoding(d: InstanceDesign, revisionId: string, encodingId: string): boolean {
  return definitionRevision(d, revisionId)?.origin !== undefined
    || d.interfaces.some((x) => x.revisions.some((r) => r.outputs.some((o) => o.definition === revisionId && o.encodings.includes(encodingId))));
}

/** The same for what one installed LRU sends: its own description has to hold it, not one that another LRU is installed from. */
export function describedTransmission(d: InstanceDesign, r: Transmission): boolean {
  const m = messageOf(d, r.messageId);
  if (!m || r.encodingId === undefined) return false;
  return definitionRevision(d, m.definition)?.origin !== undefined || !!outputOf(d, m)?.encodings.includes(r.encodingId);
}

/** A frame's value as words. A rate of 0 is what an import writes when its file gives none. */
function frameText(f: Frame | undefined, setting: FrameSetting, bus: BusOf): string | undefined {
  if (!f) return undefined;
  if (setting === 'address') return frameAddress(bus, f);
  if (setting === 'layout') return f.layout ? `${f.layout.total} ${f.layout.unit}s` : undefined;
  return f.rateHz === 0 || f.rateHz === undefined ? undefined : `${f.rateHz} Hz`;
}

/** A shared frame on the page of a description. `described` is from `describedEncoding`. */
export const sharedFigure = (frame: Frame | undefined, setting: FrameSetting, described: boolean, bus?: BusOf): Figure =>
  ({ origin: 'Specified', text: described ? frameText(frame, setting, bus) : undefined });

/** What the description of an installed LRU says for one of its frames. */
export const specifiedFigure = (d: InstanceDesign, r: Transmission, f: FrameAssignment, setting: FrameSetting, bus?: BusOf): Figure =>
  sharedFigure(sharedFrame(d, r, f), setting, describedTransmission(d, r), bus);

/**
 * What an installed LRU sends. A value set for it is Configured. One that it takes from its description stays Specified,
 * and one from a shared definition that no description holds is how the project is set up: Configured.
 */
export function sentFigure(d: InstanceDesign, r: Transmission, f: FrameAssignment, setting: FrameSetting, bus?: BusOf): Figure {
  const here = setHere(f).includes(setting);
  const text = frameText(effectiveFrame(d, r, f), setting, bus);
  return { origin: !here && describedTransmission(d, r) ? 'Specified' : 'Configured', text, here };
}

/**
 * The step that a description packs a signal with. Only a scale that is written down counts, and only in a description.
 * Without one the step is not stated, also where the generated code reads the raw count as it is.
 */
export function specifiedStep(s: Signal, frame: Frame | undefined, described: boolean): Figure {
  const scales = new Set((described ? frame?.layout?.fields ?? [] : []).flatMap((x) => {
    const entries = Array.isArray(x.code) ? x.code : x.code ? [x.code] : [];
    return entries.filter((c) => (c.signalId ?? x.signalId) === s.id && c.scale !== undefined && isPositive(Math.abs(c.scale))).map((c) => Math.abs(c.scale!));
  }));
  // Two entries with different scales are no one step.
  return { origin: 'Specified', text: scales.size === 1 ? withUnit(String([...scales][0]), s.unit) : undefined };
}
