import { importPinsCsv } from '../../../core/connectorFace';
import { editConnectors } from '../../../core/designEdits';
import { pinField } from '../../../core/instances/hardware';
import type { Say } from '../../../core/instances/hardwareWrite';
import type { Connector, PinDef, Project } from '../../../core/model/types';
import { attempt, hereOf, ownAt } from './here';

/** A value of a file that was not taken, as the description says another. */
export interface Left { pin: string; label: string; stays: string; file: string }
export interface PinsRead { next: Project; done: number; skipped: number; left: Left[] }

/** The columns that a description can say, as the contact has them, with their fields there. */
const CELLS = [['Signal name', ['name']], ['Bus, power or shield', ['port', 'use']], ['Direction', ['direction']]] as const;

/**
 * Takes the pins of a file into one connector (issue 408). A file can give no reason and cannot say whom a value is for.
 * So a value of the description changes only where this LRU has one of its own already, which keeps its reason. Any other
 * stays and is told, and the rest of the file is taken.
 */
export function readPins(p: Project, at: { dev: string; ref: string }, text: string, ids: string[]): PinsRead | { why: string } {
  const conn = p.connectors.find((c) => c.dev === at.dev && c.ref === at.ref);
  if (!conn) return { why: `${at.ref} of ${at.dev} is not there any more.` };
  const { pins, done, skipped } = importPinsCsv(text, ids, conn.pins);
  const here = conn.use && hereOf(p, { kind: 'connector', device: at.dev, ref: at.ref });
  const said = here?.part?.kind === 'connector' ? here.part.pins : {};
  const left: Left[] = [];
  const own: { pin: string; cell: number; value: string }[] = [];
  const plain = { ...pins };
  for (const pin of Object.keys(pins)) {
    if (!Object.hasOwn(said, pin) || pins[pin] === conn.pins[pin]) continue;
    const was = conn.pins[pin] ?? ['', '', '', '', ''];
    CELLS.forEach((_, cell) => { if (pins[pin][cell] !== was[cell]) own.push({ pin, cell, value: pins[pin][cell] }); });
    plain[pin] = [was[0], was[1], was[2], pins[pin][3], pins[pin][4]];
  }
  const put = (q: Project, change: (c: Connector) => Connector, say?: Say) => attempt(q, (x) => editConnectors(x, (c) => (c.dev === at.dev && c.ref === at.ref ? change(c) : c), say));
  const first = put(p, (c) => ({ ...c, pins: plain }));
  if ('why' in first) return first;
  let { next } = first;
  for (const { pin, cell, value } of own) {
    const [label, parts] = CELLS[cell];
    const keys = parts.map((x) => pinField(pin, x));
    const set = (q: Project) => { const now = hereOf(q, { kind: 'connector', device: at.dev, ref: at.ref }); return now ? ownAt({ here: now, keys, label }) : []; };
    const had = set(next);
    const tried = had.length ? put(next, (c) => { const x = c.pins[pin].slice() as PinDef; x[cell] = value; return { ...c, pins: { ...c.pins, [pin]: x } }; }, { for: 'here', reason: had[0].here!.reason }) : undefined;
    // No field gets a value of its own that had none.
    if (tried && 'next' in tried && set(tried.next).every((f) => had.some((h) => h.field === f.field))) next = tried.next;
    else left.push({ pin, label, stays: conn.pins[pin]?.[cell] ?? '', file: value });
  }
  return { next, done, skipped, left };
}
