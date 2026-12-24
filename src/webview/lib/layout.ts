import type { Layout, LayoutField } from '../model/types';

/** Turns a layout into rows of solid blocks for the message-structure graphic. */

export interface Segment {
  /** Width in layout units. */
  span: number;
  field?: LayoutField;
  kind: 'field' | 'spare' | 'none';
  label: string;
  title: string;
}

export interface LayoutRow {
  label: string;
  segments: Segment[];
}

/** Approximate width of the graphic in px, used only to decide which label fits. */
const GRAPHIC_PX = 430;

export const fieldAt = (layout: Layout, index: number): LayoutField | undefined =>
  layout.fields.find((f) => index >= f.start && index < f.start + f.len);

export function layoutRows(layout: Layout): LayoutRow[] {
  const unitPx = GRAPHIC_PX / layout.perRow;
  const rows: LayoutRow[] = [];
  const count = Math.ceil(layout.total / layout.perRow);
  for (let r = 0; r < count; r++) {
    const runs: { key: LayoutField | 'spare' | 'none'; span: number }[] = [];
    for (let c = 0; c < layout.perRow; c++) {
      const index = layout.reversed ? r * layout.perRow + (layout.perRow - 1 - c) : r * layout.perRow + c;
      const key = index >= layout.total ? 'none' : fieldAt(layout, index) ?? 'spare';
      const last = runs[runs.length - 1];
      if (last && last.key === key) last.span += 1;
      else runs.push({ key, span: 1 });
    }
    const first = r * layout.perRow + layout.origin;
    const last = Math.min(first + layout.perRow - 1, layout.total - 1 + layout.origin);
    rows.push({
      label: layout.unit === 'bit' ? (layout.perRow === 8 ? `Byte ${r}` : `Bits ${last}–${first}`) : `Bytes ${first}–${last}`,
      segments: runs.map(({ key, span }): Segment => {
        const room = span * unitPx;
        if (key === 'none') return { span, kind: 'none', label: '', title: '' };
        if (key === 'spare') return { span, kind: 'spare', label: room >= 44 ? 'spare' : '', title: 'spare' };
        const label = room >= key.name.length * 7 + 10 ? key.name : room >= key.tag.length * 7 + 4 ? key.tag : '';
        return { span, kind: 'field', field: key, label, title: `${key.name} · ${key.detail}` };
      }),
    });
  }
  return rows;
}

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
export function position(layout: Layout, f: LayoutField): string {
  const a = f.start + layout.origin;
  const b = a + f.len - 1;
  return a === b ? `${layout.unit} ${a}` : `${layout.unit}s ${a}–${b}`;
}
