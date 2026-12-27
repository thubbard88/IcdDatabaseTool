import type { Connector, ConnectorType, PinDef } from '../../core/model/types';
import { unguard } from './csv';

/**
 * Connector face geometry and pin labelling. Pure functions: the Connectors
 * screen draws the shell path and puts one round button at each point.
 */

/** Letters used for contact IDs: no I, O or Q (upper), no l or o (lower). */
const UPPER = 'ABCDEFGHJKLMNPRSTUVWXYZ'.split('');
const LOWER = 'abcdefghijkmnpqrstuvwxyz'.split('');
/** The most contacts that letter labels can name. */
export const MAX_LETTERS = UPPER.length * 2 + LOWER.length;

export const totalContacts = (t: Pick<ConnectorType, 'rows'>): number => t.rows.reduce((a, b) => a + b, 0);

/** Contact IDs in row order. */
export function contactIds(t: Pick<ConnectorType, 'rows' | 'labels' | 'list'>): string[] {
  const n = totalContacts(t);
  if (t.labels === 'numbers') return Array.from({ length: n }, (_, i) => String(i + 1));
  if (t.labels === 'letters') return UPPER.concat(LOWER, UPPER.map((x) => x + x)).slice(0, n);
  return (t.list ?? []).slice(0, n);
}

/** "1 to 9", or the single ID. */
export function idRange(t: ConnectorType): string {
  const ids = contactIds(t);
  if (!ids.length) return '';
  return ids.length === 1 ? ids[0] : `${ids[0]} to ${ids[ids.length - 1]}`;
}

export const shapeLabel = (s: ConnectorType['shape']) => (s === 'round' ? 'Circular' : s === 'D' ? 'D-shell' : 'Rectangular');

export interface Face {
  /** Drawing size in px. */
  w: number;
  h: number;
  /** SVG path of the shell outline, in the same coordinates. */
  shell: string;
  /** Diameter of a contact button. */
  size: number;
  /** Centre of each contact, in contactIds order. */
  pts: [number, number][];
}

/**
 * Lays out a connector's mating face. D-shell and rectangular faces have rows
 * top down; a row the same length as the one above is offset by half a pitch.
 * Circular faces have rings outside in; a last ring of one contact is the centre.
 * Socket faces are the mirror image of pin faces.
 */
export function place(t: Pick<ConnectorType, 'shape' | 'rows'>, mirror = false): Face {
  const pts: [number, number][] = [];
  let w: number, h: number, shell: string, size: number;
  if (t.shape === 'round') {
    w = h = 320;
    const n = t.rows.length;
    const R = 124;
    const step = n > 1 ? R / (t.rows[n - 1] === 1 ? n - 1 : n) : R;
    const fit = t.rows.map((k, i) => (k > 1 ? 2 * (R - i * step) * Math.sin(Math.PI / k) : 99));
    size = Math.min(34, step * 0.86, Math.min(...fit) * 0.86);
    t.rows.forEach((k, i) => {
      const r = k === 1 && i === n - 1 && n > 1 ? 0 : R - i * step;
      for (let j = 0; j < k; j++) {
        const a = -Math.PI / 2 + ((j + 0.5) * 2 * Math.PI) / k;
        pts.push([160 + r * Math.cos(a), 160 + r * Math.sin(a)]);
      }
    });
    shell = 'M152 6 A154 154 0 1 0 168 6 L168 14 L152 14 Z';
  } else {
    w = 540;
    const staggered = t.rows.some((k, i) => i > 0 && k === t.rows[i - 1]);
    const most = Math.max(...t.rows) + (staggered ? 0.5 : 0);
    const pitch = Math.min(46, 470 / most);
    const dy = Math.max(pitch * 0.95, 26);
    size = Math.min(34, pitch * 0.86);
    h = dy * (t.rows.length - 1) + size + 52;
    let shift = 0;
    t.rows.forEach((k, i) => {
      if (i && k === t.rows[i - 1]) shift = shift ? 0 : 0.5;
      else if (i) shift = 0;
      for (let j = 0; j < k; j++) pts.push([w / 2 + (j - (k - 1) / 2 + shift) * pitch, 26 + size / 2 + i * dy]);
    });
    const half = Math.min(w / 2 - 4, (most * pitch) / 2 + 18);
    const l = w / 2 - half;
    const r = w / 2 + half;
    const s = t.shape === 'D' ? 12 : 0;
    shell =
      `M${l + 12} 4 H${r - 12} Q${r} 4 ${r - 1} 16 L${r - s} ${h - 16} Q${r - s - 1} ${h - 4} ${r - s - 14} ${h - 4} ` +
      `H${l + s + 14} Q${l + s + 1} ${h - 4} ${l + s} ${h - 16} L${l + 1} 16 Q${l} 4 ${l + 12} 4 Z`;
  }
  return { w, h: Math.round(h), shell, size, pts: mirror ? pts.map(([x, y]) => [w - x, y]) : pts };
}

/* ---------- Pin data on one connector ---------- */

export const EMPTY_PIN: PinDef = ['', '', '', '', ''];

/** Sets one field of one pin. A pin with every field empty is removed. */
export function setPinField(pins: Record<string, PinDef>, id: string, field: number, value: string): Record<string, PinDef> {
  const p = (pins[id] ?? EMPTY_PIN).slice() as PinDef;
  p[field] = value;
  const out = { ...pins };
  if (p.some((x) => x)) out[id] = p;
  else delete out[id];
  return out;
}

export function clearPin(pins: Record<string, PinDef>, id: string): Record<string, PinDef> {
  const out = { ...pins };
  delete out[id];
  return out;
}

/** Defined pins whose IDs do not exist on the given contact list. */
export const lostPins = (c: Connector, ids: string[]): string[] => Object.keys(c.pins).filter((k) => !ids.includes(k));

/** Signal names used on more than one existing contact of a connector. */
export function duplicateNames(c: Connector, ids: string[]): string[] {
  const names = ids.map((k) => c.pins[k]?.[0] ?? '').filter(Boolean);
  return names.filter((x, i) => names.indexOf(x) !== i);
}

/** Interfaces on a connector's existing contacts, in contact order. */
export function interfacesOn(c: Connector, ids: string[]): string[] {
  const out: string[] = [];
  for (const k of ids) {
    const v = c.pins[k]?.[1];
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

/** Splits one CSV line, honouring double quotes. */
export function csvCells(line: string): string[] {
  return (line.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || [])
    .map((x) => x.replace(/,$/, '').trim().replace(/^"|"$/g, '').replace(/""/g, '"'));
}

/**
 * Reads pins from CSV: pin, signal name, interface, direction, wire, goes to.
 * A first row starting "pin" is a header. Rows for contacts not on the type are skipped.
 */
export function importPinsCsv(text: string, ids: string[], pins: Record<string, PinDef>): { pins: Record<string, PinDef>; done: number; skipped: number } {
  const out = { ...pins };
  let done = 0;
  let skipped = 0;
  text.split(/\r?\n/).forEach((line, n) => {
    if (!line.trim()) return;
    const cells = csvCells(line);
    if (n === 0 && cells[0].toLowerCase() === 'pin') return;
    if (!ids.includes(cells[0])) {
      skipped += 1;
      return;
    }
    out[cells[0]] = [1, 2, 3, 4, 5].map((k) => unguard(cells[k] || '')) as PinDef;
    done += 1;
  });
  return { pins: out, done, skipped };
}

/** The largest CSV file accepted for import. */
export const MAX_CSV_BYTES = 256 * 1024;
