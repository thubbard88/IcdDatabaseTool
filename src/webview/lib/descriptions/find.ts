import type { Frame, PortType, Project } from '../../../core/model/types';
import { asBus, type Missing } from '../eligibility';
import { frameAddress, frameName, frameWord, layoutSignals } from '../frames';
import { signalById } from '../routing';
import { lackingOn, type Packing, type Sent } from './packings';

/**
 * Finding one word or frame among hundreds in what a description sends. Nothing is stored and nothing is judged here:
 * what is incomplete is what `sentBy` says is missing, given to the word or frame that it is about.
 */

export interface FrameRow {
  /** One for each place it is listed: under a port, in a message. */
  key: string;
  /** PortType.id, empty without one, and InterfaceOutput.id. */
  port: string; output: string;
  /** "label 206", or what else it is called by, and "word" or "frame". */
  name: string; unit: string;
  /** Its ID on the wire, in small letters. */
  address: string;
  /** The same for a frame that two ports send. */
  id: string;
  frame: Frame;
  signalIds: string[];
  incomplete: boolean;
  /** What a search looks through, in small letters. Signal IDs are apart, as their digits would answer for labels. */
  text: string; ids: string;
}

export interface Block {
  /** Absent: the message has no port. */
  port?: PortType;
  sent: Sent;
  packings: { packing: Packing; rows: FrameRow[] }[];
  missing: Missing[];
  text: string; ids: string;
}

const busOf = (p: Packing) => (p.protocols.length === 1 ? asBus(p.protocols[0]) : undefined);

/** As `frameSignals` has it of a frame on a bus: what it names, or for an only frame the whole message, or what its layout shows. */
const signalsIn = (sent: Sent, packing: Packing, f: Frame): string[] =>
  f.signalIds ?? (packing.encoding.frames.length === 1 ? sent.message?.signalIds : undefined) ?? layoutSignals(f.layout);

export function blocksOf(project: Project, ports: PortType[], sent: Sent[]): Block[] {
  const names = (ids: string[]) => ids.map((id) => signalById(project, id)?.name ?? id);
  const block = (s: Sent, port?: PortType): Block => {
    const mine = port ? s.packings.filter((x) => x.ports.includes(port.id)) : s.packings;
    const missing = [...s.logical, ...(port ? lackingOn(project, s, port) : [])];
    const message = `${s.message?.name ?? s.output.definition} ${s.message?.label ?? ''}`;
    return {
      ...(port ? { port } : {}), sent: s, missing,
      text: [message, ...names(s.message?.signalIds ?? [])].join(' · ').toLowerCase(), ids: (s.message?.signalIds ?? []).join(' ').toLowerCase(),
      packings: mine.map((packing) => {
        const bus = busOf(packing);
        return {
          packing,
          rows: packing.encoding.frames.map((frame): FrameRow => {
            // A label is its own address, with a 0 before it that would answer for other labels.
            const address = (frameAddress(bus, frame) ?? '').toLowerCase();
            const signalIds = signalsIn(s, packing, frame);
            const own = names(signalIds);
            const called = packing.encoding.frames.length === 1 ? '' : frameName(bus, frame) || frame.id;
            return {
              key: `${port?.id ?? ''} ${s.output.id} ${packing.encoding.id} ${frame.id}`, port: port?.id ?? '', output: s.output.id, name: frameName(bus, frame) || `${frameWord(bus)} ${frameAddress(bus, frame) || frame.id}`, unit: frameWord(bus), address, id: `${packing.encoding.id} ${frame.id}`, frame, signalIds,
              // What says nothing of a signal or frame is of the message as a whole, so of each of its frames.
              incomplete: missing.some((m) => !m.about || m.about === called || own.includes(m.about)),
              text: [message, frame.label, address === `0${frame.label}` ? '' : address, frameName(bus, frame), ...own].filter(Boolean).join(' · ').toLowerCase(),
              ids: signalIds.join(' ').toLowerCase(),
            };
          }),
        };
      }),
    };
  };
  return [...ports.flatMap((port) => sent.filter((s) => s.ports.includes(port)).map((s) => block(s, port))), ...sent.filter((s) => !s.ports.length).map((s) => block(s))];
}

export interface Looking { search: string; incomplete: boolean; protocol: string; direction: string }
export const EVERYTHING: Looking = { search: '', incomplete: false, protocol: '', direction: '' };
/** The direction of a port that states none, as a choice of the filter. */
export const UNSTATED = 'Not stated';

export const narrows = (x: Looking): boolean => !!(x.search.trim() || x.incomplete || x.protocol || x.direction);
export const fitsPort = (port: PortType | undefined, x: Looking): boolean =>
  (!x.protocol || port?.protocol === x.protocol) && (!x.direction || (!!port && (port.direction ?? UNSTATED) === x.direction));

/** What is typed is looked for as it stands. A number alone begins a word of a name, a label or an ID: "12" is not found in label 012. */
function found(at: { text: string; ids: string; address?: string }, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (/^\d+$/.test(q)) return at.address === q || new RegExp(`(^|[^0-9a-z])${q}`).test(at.text);
  return at.text.includes(q) || (q.includes('-') && at.ids.includes(q));
}

/** What is left of the blocks: those with a row that answers, or without rows and answering themselves. */
export function look(blocks: Block[], x: Looking): Block[] {
  if (!narrows(x)) return blocks;
  return blocks.flatMap((b) => {
    if (!fitsPort(b.port, x) || (x.incomplete && !b.missing.length)) return [];
    const packings = b.packings.map((p) => ({ ...p, rows: p.rows.filter((r) => (!x.incomplete || r.incomplete) && found(r, x.search)) }));
    const rows = packings.some((p) => p.rows.length);
    // A message with no frame on this port is found by its own name and signals. One whose lack is in no frame, such as a signal without bits, stays too.
    const bare = !b.packings.some((p) => p.rows.length) || (x.incomplete && !b.packings.some((p) => p.rows.some((r) => r.incomplete)));
    return rows || (bare && found(b, x.search)) ? [{ ...b, packings }] : [];
  });
}

export const rowsOf = (blocks: Block[]): FrameRow[] => blocks.flatMap((b) => b.packings.flatMap((p) => p.rows));
/** Words or frames, a frame that two ports send counted once. */
export const countOf = (blocks: Block[]): number => new Set(rowsOf(blocks).map((r) => r.id)).size;

/** "word", "frame" or "word or frame", by what is listed. */
export function unitOf(blocks: Block[]): [one: string, many: string] {
  const units = [...new Set(blocks.flatMap((b) => b.packings.map((p) => frameWord(busOf(p.packing)))))];
  return units.length === 1 ? [units[0], `${units[0]}s`] : ['word or frame', 'words and frames'];
}
