import { dbcPlace, wireBits } from '../dbc/bits';
import { asBus, encodingProtocols } from '../eligibility';
import { codeSpan, frameAddress, frameLabel, isNumeric, placeOf, wordOn } from '../onWire';
import { addressNormal, packingStyle } from '../protocols';
import { signalById } from '../routing';
import type { Bus, Frame, PortType, Project, Signal } from '../model/types';
import type { InstanceDesign, InterfaceRevision } from '../instances/types';
import { definitionRevision } from '../instances/values';

/** What a description sends through one port, signal by signal, in the words of a supplier's table. See docs/design/supplier-revision.md. */

/** The columns that are compared. `label` is of a word and `address` of a frame; bits of a word count from 1, of a frame from 0. */
export type Column = 'label' | 'address' | 'sdi' | 'ssm' | 'first' | 'last' | 'start' | 'width' | 'scale' | 'offset' | 'rate';
export type Cells = Partial<Record<Column, string>>;

export interface Held {
  /** Frame and signal. A signal in two words is there twice. */
  key: string;
  signal: Signal;
  /** The name of its field, which is that of the supplier. */
  called: string;
  /** Its label or frame ID, written in one way. */
  address: string;
  /** What tells it apart from another word with its label: the two bits of the SDI. */
  source?: string;
  cells: Cells;
  /** A frame with the highest byte first (Motorola). */
  big?: true;
  /** What the supplier says of it, from the note of the field. */
  doc: string;
  /** Deviations from an earlier workbook, as sentences. */
  deviations: string[];
  /** InterfaceOutput.id, DefinitionRevision.id, Encoding.id and EncodingFrame.id. */
  output: string; definition: string; encoding: string; frame: string;
}

/** A port as a bus, for the rules that ask a bus. */
export const portBus = (port: PortType): Bus => ({ ...asBus(port.protocol), name: port.id }) as Bus;
export const inWords = (port: PortType): boolean => packingStyle(asBus(port.protocol)) === 'words';

/** One label or ID however it is written. */
export function addressKey(bus: Bus, words: boolean, text: string | undefined): string {
  const x = text?.trim() ?? '';
  if (!x) return '';
  if (words) return addressNormal(bus, x);
  return Number.isFinite(Number(x)) ? String(Number(x)) : x.toLowerCase();
}

// ---------------------------------------------------------------------------
// The note of a field. What comes from a supplier begins with "Supplier", so it is told apart from what a person wrote.

const DOC = 'Supplier: ';
const APART = ' · ';
export const NOT_LISTED = 'Supplier does not list it, kept: ';
const isOurs = (x: string) => x.startsWith(DOC) || x.startsWith('Supplier states ') || x.startsWith(NOT_LISTED);
/** A text as it stands in a note, where a dot parts the points and "/LSB" marks a figure of the program. */
export const inNote = (text: string): string => text.replace(/\s+/g, ' ').replace(/·/g, '-').replace(/\s*(\/| per )LSB/gi, ' for one LSB').trim();
export const statedAs = (label: string, theirs: string): string => inNote(`Supplier states ${label} ${theirs || 'nothing'}`);
/** The beginning of the sentence that keeps a value against the supplier. The reason follows. */
export const keptAs = (label: string, theirs: string, ours: string): string => `${statedAs(label, theirs)}, kept ${inNote(ours) || 'nothing'}: `;
export const docPart = (doc: string): string[] => (inNote(doc) ? [DOC + inNote(doc)] : []);
/** A note with other points of the supplier. What anybody else wrote stays. */
export const withPoints = (detail: string, points: string[]): string => [...detail.split(APART).filter((x) => !isOurs(x)), ...points].join(APART);

function wordCells(bus: Bus, f: Frame, s: Signal): Cells {
  const said = (tag: string) => { const text = f.layout?.fields.find((x) => x.tag === tag)?.detail.split(APART).slice(1).join(APART) ?? ''; return /^[01]{2}\s*=/.test(text) ? text : ''; };
  const at = placeOf(f.layout, s.id);
  const out: Cells = { label: frameLabel(bus, f) ?? frameAddress(bus, f) ?? '', sdi: said('SDI'), ssm: said('SSM'), rate: f.rateHz ? String(f.rateHz) : '' };
  if (!at) return out;
  const { start, width } = codeSpan(f.layout!, at.field, at.code ?? { name: '', value: '', raw: '' });
  // A number ends at bit 28 with its sign in bit 29, whether or not the layout draws the sign by itself.
  if (isNumeric(s.type)) return { ...out, first: String(30 - width), scale: at.code?.scale === undefined ? '' : String(at.code.scale) };
  return { ...out, first: String(start + 1), last: String(start + width) };
}

function frameCells(bus: Bus, f: Frame, s: Signal): Cells {
  const at = placeOf(f.layout, s.id);
  const out: Cells = { address: frameAddress(bus, f) ?? '', rate: f.rateHz ? String(f.rateHz) : '' };
  if (!at) return out;
  const { start, width } = codeSpan(f.layout!, at.field, at.code ?? { name: '', value: '', raw: '' });
  // The start bit of a Motorola frame as a DBC file counts it, which is how the form of a frame does.
  const bits = f.layout!.byteOrder === 'big' ? wireBits(f.layout!, start, width) : undefined;
  const from = f.layout!.byteOrder === 'big' ? bits && dbcPlace(bits, false)?.start : start;
  return { ...out, start: from === undefined ? '' : String(from), width: String(width), ...(isNumeric(s.type) ? { scale: String(at.code?.scale ?? 1), offset: String(at.code?.offset ?? 0) } : {}) };
}

/** The signals that a revision sends through a port, each with its place. */
export function heldOn(p: Project, d: InstanceDesign, r: InterfaceRevision, port: PortType): Held[] {
  const bus = portBus(port);
  const words = inWords(port);
  const seen = new Set<string>();
  return r.outputs.filter((o) => o.ports.includes(port.id)).flatMap((o) => {
    const m = definitionRevision(d, o.definition);
    return (m?.encodings ?? []).filter((e) => o.encodings.includes(e.id) && encodingProtocols(p, m!, e).includes(port.protocol)).flatMap((e) => e.frames.flatMap((f) => {
      const ids = f.signalIds ?? (e.frames.length === 1 ? m!.signalIds : [...new Set(f.layout?.fields.flatMap((x) => x.signalId ?? []) ?? [])]);
      return ids.flatMap((id): Held[] => {
        const signal = signalById(p, id);
        const key = `${f.id}/${id}`;
        if (!signal || seen.has(key)) return [];
        seen.add(key);
        const frame = f as Frame;
        const field = placeOf(f.layout, id)?.field;
        const points = field?.detail.split(APART).filter(isOurs) ?? [];
        const cells = words ? wordCells(bus, frame, signal) : frameCells(bus, frame, signal);
        const source = wordOn(bus, frame)?.source;
        return [{
          key, signal, called: field?.name ?? signal.name, address: addressKey(bus, words, words ? cells.label : cells.address), ...(source === undefined ? {} : { source }), cells, ...(f.layout?.byteOrder === 'big' ? { big: true as const } : {}),
          doc: points.find((x) => x.startsWith(DOC))?.slice(DOC.length) ?? '', deviations: points.filter((x) => !x.startsWith(DOC)),
          output: o.id, definition: o.definition, encoding: e.id, frame: f.id,
        }];
      });
    }));
  });
}
