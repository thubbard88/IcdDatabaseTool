import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addBus } from '../src/webview/lib/busEdit';
import { decodeRaw } from '../src/webview/lib/encoding';
import { codeEntries } from '../src/webview/lib/frames';
import type { Choices } from '../src/webview/lib/dbc/import';
import { readBytes } from '../src/webview/lib/dbc/text';
import { NEW_SUBSYSTEM } from '../src/webview/lib/editMessage';
import { emptyProject } from '../src/webview/model/empty';
import type { CodeField, Frame, Layout, Project, Signal } from '../src/webview/model/types';

export const dbcPath = (name: string) => join(import.meta.dirname, 'fixtures/dbc', name);
export const dbcText = (name: string) => readBytes(readFileSync(dbcPath(name))).text;

interface VectorSignal {
  name: string; start: number; length: number; intel: boolean; signed: boolean; float: boolean; scale: number; offset: number; min: number; max: number; unit: string;
  receivers: string[]; values: [number, string][]; comment: string | null;
}
export interface Vector {
  nodes: string[];
  messages: { id: number; extended: boolean; name: string; bytes: number; fd: boolean; senders: string[]; cycle: number; comment: string | null; signals: VectorSignal[] }[];
  frames: { id: number; data: string; raw: Record<string, number>; values: Record<string, number> }[];
}
/** What cantools and canmatrix made of the files. See fixtures/dbc/vectors.py. */
export const { files: vectors, places } = JSON.parse(readFileSync(dbcPath('vectors.json'), 'utf8')) as { files: Record<string, Vector>; places: [start: number, length: number, intel: boolean, data: string[]][] };

export const CHOICES: Choices = { answers: {}, without: [], subsystem: NEW_SUBSYSTEM, newSubsystem: 'From DBC' };

export function canProject(settings: Record<string, string> = {}, protocol = 'CAN'): Project {
  const p = addBus(emptyProject(), 'BUS', protocol);
  return { ...p, buses: p.buses.map((b) => ({ ...b, settings: [...b.settings.filter(([k]) => !(k in settings)), ...Object.entries(settings)] })) };
}

/**
 * The counts in the bytes of a frame, read from the layout as data-format.md describes it and as code would read it: bit
 * by bit, without anything the import or the export uses.
 */
export function countsIn(p: Project, f: Frame, data: string): Map<string, { raw: number; text: string; code: CodeField; signal: Signal }> {
  const bytes = data.match(/../g)!.map((x) => parseInt(x, 16));
  const l: Layout = f.layout!;
  const out = new Map<string, { raw: number; text: string; code: CodeField; signal: Signal }>();
  const big = l.byteOrder === 'big';
  for (const x of l.fields) for (const c of codeEntries(x)) {
    const unit = l.unit === 'byte' ? 8 : 1;
    const from = c.startBit ?? x.start * unit;
    const width = c.bitLength ?? x.len * unit;
    let raw = 0n;
    for (let i = 0; i < width; i++) {
      const n = from + i;
      const bit = (bytes[n >> 3] >> (big ? 7 - (n & 7) : n & 7)) & 1;
      raw |= BigInt(bit) << BigInt(big ? width - 1 - i : i);
    }
    const view = new DataView(new ArrayBuffer(8));
    let count: number;
    if (c.raw === 'float') { view.setUint32(0, Number(raw)); count = view.getFloat32(0); }
    else if (c.raw === 'double') { view.setBigUint64(0, raw); count = view.getFloat64(0); }
    else count = Number(c.raw.startsWith('i') ? BigInt.asIntN(width, raw) : raw);
    const signal = p.signals.find((s) => s.id === (c.signalId ?? x.signalId))!;
    out.set(c.name, { raw: count, text: decodeRaw(signal, c, count).text, code: c, signal });
  }
  return out;
}
