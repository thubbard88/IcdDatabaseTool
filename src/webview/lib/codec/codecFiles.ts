import type { Project } from '../../model/types';
import { designOf } from '../../../storage/migrate';
import { stored } from '../../../storage/names';
import { GENERATOR } from '../baselines';
import { checksum } from '../sha256';
import { cHeader, codecFileName, cSource, optionsText, withUsableNames, type CodecOptions } from './cCodec';
import { PYTHON_VERSION, pythonFileName, pythonModule, withPythonNames } from './python';
import { vectorsOf, type Values, type Vector } from './vectors';
import { wireFrames, type WireBus, type WireFrame } from './wireFrames';
import { dissectable, WIRESHARK_VERSION, wiresharkFileName, wiresharkScript } from './wireshark';

/** The files of the wire codecs of one bus. The same source, options and version give the same bytes. */

/** Goes up with every change to what is generated from the same design. */
export const CODEC_VERSION = 1;

export interface CodecFile { name: string; title: string; type: string; text: string }
export interface Codec {
  /** Empty when no frame can be made. */
  files: CodecFile[];
  wire: WireBus;
  /** Every frame of the design is in. */
  ready: boolean;
}

/** What a codec made from the working copy says it comes from. */
export const workingSource = (p: Project) => `working copy on baseline ${p.baseline || 'none'}, checksum ${checksum(designOf(stored(p)))}`;

export function codecFor(p: Project, busName: string, options: CodecOptions, source: string): Codec {
  const found = wireFrames(p, busName);
  const wire = withUsableNames(found.problems.length ? { ...found, frames: [] } : found);
  const ready = !wire.problems.length && !wire.refused.length && wire.frames.length > 0;
  if (!wire.frames.length) return { files: [], wire, ready };
  const generator = `${GENERATOR}, wire codecs ${CODEC_VERSION}`;
  const identity = [`Source: ${source}`, `Generator: ${generator}`, `Options: ${optionsText(options, wire.protocol)}`];
  const text = 'text/plain';
  return {
    wire, ready,
    files: [
      { name: codecFileName(busName, '.h'), title: `Wire codec header, ${busName}`, type: text, text: cHeader(wire, identity) },
      { name: codecFileName(busName, '.c'), title: `Wire codec source, ${busName}`, type: text, text: cSource(wire, options, identity) },
      { name: codecFileName(busName, '_vectors.json'), title: `Wire codec test vectors, ${busName}`, type: 'application/json', text: vectorFile(wire, options, { source, generator }) },
    ],
  };
}

/** What a release is asked for: C, and other languages with it. */
export interface CodecChoice extends CodecOptions { python?: boolean; wireshark?: boolean }
export type CodecLanguage = 'c' | 'python' | 'wireshark';

/** The same for each language. What is refused differs, because a name that C takes can be a word of another language. */
export function filesFor(p: Project, busName: string, language: CodecLanguage, options: CodecOptions, source: string): Codec {
  if (language === 'c') return codecFor(p, busName, options, source);
  const python = language === 'python';
  const found = wireFrames(p, busName);
  const wire = (python ? withPythonNames : dissectable)(found.problems.length ? { ...found, frames: [] } : found);
  const generator = `${GENERATOR}, ${python ? `Python codec ${PYTHON_VERSION}` : `Wireshark dissector ${WIRESHARK_VERSION}`}`;
  const id = { source, generator, options: optionsText(options, wire.protocol) };
  return {
    wire, ready: !wire.problems.length && !wire.refused.length && wire.frames.length > 0,
    files: !wire.frames.length ? [] : [python
      ? { name: pythonFileName(busName), title: `Python codec, ${busName}`, type: 'text/plain', text: pythonModule(wire, options, id) }
      : { name: wiresharkFileName(busName), title: `Wireshark dissector, ${busName}`, type: 'text/plain', text: wiresharkScript(wire, id) }],
  };
}

const hexByte = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
/** Bytes in the order they are sent, or a word as one number. */
export const dataText = (f: Pick<WireFrame, 'protocol'>, data: number[]) => (f.protocol === 'ARINC 429' ? `0x${[...data].reverse().map(hexByte).join('')}` : data.map(hexByte).join(' '));
/** JSON has no number for these, and readers of it round whole numbers above 2 to the power of 53. */
const plain = (v: Values) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'bigint' ? (Number.isSafeInteger(Number(x)) ? Number(x) : String(x)) : typeof x === 'number' && !Number.isFinite(x) ? String(x) : x]));

function vectorFile(w: WireBus, options: CodecOptions, identity: { source: string; generator: string }): string {
  const vector = (f: WireFrame, v: Vector) => ({
    name: v.name, kind: v.kind,
    ...(v.encode ? { encode: { values: plain(v.values!), status: v.encode.status, ...(v.encode.field === undefined ? {} : { field: v.encode.field }) } } : {}),
    ...(v.data ? { data: dataText(f, v.data) } : {}),
    ...(v.decode ? { decode: { status: v.decode.status, ...(v.decode.field === undefined ? {} : { field: v.decode.field }), ...(v.decode.values ? { values: plain(v.decode.values) } : {}) } } : {}),
  });
  return `${JSON.stringify({
    ...identity, options, bus: w.bus, protocol: w.protocol, complete: !w.refused.length,
    ...(w.refused.length ? { leftOut: w.refused.map((r) => ({ frame: r.title, id: r.frameId, reasons: r.reasons })) } : {}),
    frames: w.frames.map((f) => ({ ...f, vectors: vectorsOf(f, options).map((v) => vector(f, v)) })),
  }, null, 1)}\n`;
}
