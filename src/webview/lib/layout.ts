import type { Layout, LayoutField } from '../../core/model/types';

/** Turns a layout into rows of solid blocks for the message-structure graphic. */

export interface Segment {
  /** Width in layout units. */
  span: number;
  /** Lowest unit it covers, counted from zero. */
  start: number;
  /** The field drawn here: the first, where several overlap. */
  field?: LayoutField;
  /** Every field here. More than one is an overlap; none is spare. */
  fields: LayoutField[];
  kind: 'field' | 'overlap' | 'spare' | 'none';
  label: string;
  title: string;
}

export interface LayoutRow {
  label: string;
  /** Number of the row, from the start of the frame. */
  index: number;
  segments: Segment[];
}

/** Approximate width of the graphic in px, used only to decide which label fits. */
const GRAPHIC_PX = 430;

export const fieldAt = (layout: Layout, index: number): LayoutField | undefined =>
  layout.fields.find((f) => index >= f.start && index < f.start + f.len);

const fieldsAt = (layout: Layout, index: number) => layout.fields.filter((f) => index >= f.start && index < f.start + f.len);

/**
 * `reversed` puts the highest unit on the left. It starts from what the layout
 * says, and can be flipped for display: positions stay the same either way.
 */
export function layoutRows(layout: Layout, reversed = layout.reversed): LayoutRow[] {
  const unitPx = GRAPHIC_PX / layout.perRow;
  const rows: LayoutRow[] = [];
  const count = Math.ceil(layout.total / layout.perRow);
  for (let r = 0; r < count; r++) {
    const runs: { none: boolean; fields: LayoutField[]; span: number; start: number }[] = [];
    for (let c = 0; c < layout.perRow; c++) {
      const index = r * layout.perRow + (reversed ? layout.perRow - 1 - c : c);
      const none = index >= layout.total;
      const fields = none ? [] : fieldsAt(layout, index);
      const last = runs[runs.length - 1];
      if (last && last.none === none && last.fields.length === fields.length && last.fields.every((f, i) => f === fields[i])) {
        last.span += 1;
        last.start = Math.min(last.start, index);
      } else runs.push({ none, fields, span: 1, start: index });
    }
    const first = r * layout.perRow + layout.origin;
    const last = Math.min(first + layout.perRow - 1, layout.total - 1 + layout.origin);
    rows.push({
      index: r,
      label: layout.unit === 'bit' ? (layout.perRow === 8 ? `Byte ${r}` : `Bits ${last}–${first}`) : `Bytes ${first}–${last}`,
      segments: runs.map(({ none, fields, span, start }): Segment => {
        const room = span * unitPx;
        const at = { span, start, fields };
        if (none) return { ...at, kind: 'none', label: '', title: '' };
        const [field] = fields;
        if (!field) return { ...at, kind: 'spare', label: room >= 44 ? 'spare' : '', title: 'spare' };
        const both = fields.map((f) => f.tag).join('+');
        if (fields.length > 1) return { ...at, kind: 'overlap', field, label: room >= both.length * 7 + 4 ? both : '', title: `Overlap: ${fields.map((f) => f.name).join(' and ')}` };
        const label = room >= field.name.length * 7 + 10 ? field.name : room >= field.tag.length * 7 + 4 ? field.tag : '';
        return { ...at, kind: 'field', field, label, title: `${field.name} · ${field.detail}` };
      }),
    });
  }
  return rows;
}

/** Number above each column: the bit within a byte, or within the word when a row is a whole word. */
export const columnNumbers = (layout: Layout, reversed = layout.reversed): number[] =>
  Array.from({ length: layout.perRow }, (_, c) => (reversed ? layout.perRow - 1 - c : c) + layout.origin);

/** Fields that share a unit. An empty list means the layout is consistent. */
export function overlaps(layout: Layout): [LayoutField, LayoutField][] {
  const out: [LayoutField, LayoutField][] = [];
  layout.fields.forEach((a, i) =>
    layout.fields.slice(i + 1).forEach((b) => {
      if (a.start < b.start + b.len && b.start < a.start + a.len) out.push([a, b]);
    }),
  );
  return out;
}

/** "bits 42–51", using the layout's own numbering. */
export function position(layout: Layout, f: { start: number; len: number }): string {
  const a = f.start + layout.origin;
  const b = a + f.len - 1;
  return a === b ? `${layout.unit} ${a}` : `${layout.unit}s ${a}–${b}`;
}

/** One row is one byte, so its columns count from the start of the byte and not of the frame. */
const perByte = (layout: Layout) => layout.unit === 'bit' && layout.perRow === 8;

/** Bits of the frame in one row, in the order they are drawn: "55–48". Undefined where the name of the row says it already. */
export function rowBits(layout: Layout, row: number, reversed = layout.reversed): string | undefined {
  if (!perByte(layout)) return undefined;
  const first = row * 8 + layout.origin;
  const last = Math.min(first + 7, layout.total - 1 + layout.origin);
  return reversed ? `${last}–${first}` : `${first}–${last}`;
}

/** "Bit 52 is bit 4 of byte 6": ties a position to the numbers on the drawing. Undefined where they are the same numbers. */
export function countedAs(layout: Layout, f: { start: number; len: number }): string | undefined {
  if (!perByte(layout)) return undefined;
  const at = (n: number) => `bit ${(n % 8) + layout.origin} of byte ${Math.floor(n / 8)}`;
  const text = position(layout, f);
  const end = f.start + f.len - 1;
  return `${text[0].toUpperCase()}${text.slice(1)} ${f.len === 1 ? `is ${at(f.start)}` : `run from ${at(f.start)} to ${at(end)}`}`;
}

/** Rows worth drawing of a long frame: its first and last, and those at each end of the field with their neighbours. */
export function rowsAround(layout: Layout, f: { start: number; len: number }): number[] {
  const last = Math.ceil(layout.total / layout.perRow) - 1;
  const [from, to] = [f.start, f.start + f.len - 1].map((n) => Math.floor(n / layout.perRow));
  return [...new Set([0, from - 1, from, from + 1, to - 1, to, to + 1, last])].filter((r) => r >= 0 && r <= last).sort((a, b) => a - b);
}

export interface Usage {
  /** Units with at least one field on them, each counted once. */
  assigned: number;
  spare: number;
  /** Units with more than one field on them. */
  overlap: number;
  /** Units that fields claim outside the layout. */
  outside: number;
  /** Unassigned stretches, which may run across rows. */
  gaps: { start: number; len: number }[];
}

/** How the units of a layout are used. Works from the ends of the fields, so a wrong length cannot make it slow. */
export function usage(layout: Layout): Usage {
  const out: Usage = { assigned: 0, spare: 0, overlap: 0, outside: 0, gaps: [] };
  const fields = layout.fields.filter((f) => Number.isFinite(f.start) && Number.isFinite(f.len) && f.len > 0);
  const total = Math.max(0, layout.total);
  const cuts = [...new Set([0, total, ...fields.flatMap((f) => [f.start, f.start + f.len])])].sort((a, b) => a - b);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [start, end] = [cuts[i], cuts[i + 1]];
    const len = end - start;
    const n = fields.filter((f) => f.start <= start && f.start + f.len >= end).length;
    if (start < 0 || start >= total) {
      if (n) out.outside += len;
    } else if (n) {
      out.assigned += len;
      if (n > 1) out.overlap += len;
    } else {
      out.spare += len;
      out.gaps.push({ start, len });
    }
  }
  return out;
}
