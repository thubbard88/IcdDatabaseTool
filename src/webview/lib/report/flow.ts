import { PdfPage, printsExactly, textWidth, wrap, writePdf, type Anchor, type Face, type PdfInfo } from './pdf';

/** Lays text, tables and drawings down a page and on to the next. Lengths are in points. */

export const PAPER = { width: 612, height: 792 };
export const MARGIN = 36;
const TOP = 58;
const BOTTOM = PAPER.height - 46;
export const WIDTH = PAPER.width - 2 * MARGIN;

/** Dark enough to print, and far enough apart to tell in grayscale. Meaning is always in words as well. */
export const INK = { text: '#1a2530', soft: '#4a5a68', band: '#142e48', bandText: '#ffffff', stripe: '#eef2f7', rule: '#b4bfca', bad: '#9c2b1c', good: '#0a5c47', link: '#164f8a' };

const lead = (size: number) => size * 1.32;

export interface CellLine {
  text: string;
  bold?: boolean;
  size?: number;
  color?: string;
  /** Anchor this line links to. */
  to?: string;
  /** How many columns the line stands in the middle of, from its own on. The cells after it stay empty. */
  span?: number;
}
export type Cell = string | CellLine | CellLine[];

export interface Column {
  title: string;
  width: number;
  right?: boolean;
}

export interface TableRow {
  cells: Cell[];
  anchor?: string;
}

export interface Table {
  /** Drawn above the header, kept with the first row, and repeated on every page the table runs on to. */
  title?: { text: string; note?: string; bad?: boolean };
  columns: Column[];
  rows: TableRow[];
}

interface Placed extends CellLine {
  size: number;
}

const PAD = 5;
const HEAD = 7.5;

export class Flow {
  readonly pages: PdfPage[] = [];
  readonly anchors = new Map<string, Anchor>();
  /** Set when some name could not be printed exactly as written. */
  inexact = false;
  y = 0;
  private page!: PdfPage;

  constructor(private readonly chrome: { header: string; right: string; footer: string }) {
    this.newPage();
  }

  newPage(): void {
    this.page = new PdfPage(PAPER.width, PAPER.height);
    this.pages.push(this.page);
    this.y = TOP;
  }

  get room(): number {
    return BOTTOM - this.y;
  }

  /** Starts a new page unless this much fits on what is left. */
  keep(height: number): void {
    if (this.y > TOP && height > this.room) this.newPage();
  }

  space(height: number): void {
    if (this.y > TOP) this.y = Math.min(BOTTOM, this.y + height);
  }

  anchor(name: string): void {
    this.anchors.set(name, { page: this.pages.length - 1, y: this.y - 4 });
  }

  /** For drawings placed by hand. `y` runs down from the top of the page. */
  draw(paint: (page: PdfPage, y: number) => void, height: number): void {
    this.keep(height);
    paint(this.page, this.y);
    this.y += height;
  }

  private put(x: number, y: number, text: string, style: { size: number; face?: Face; color?: string }): void {
    if (!printsExactly(text)) this.inexact = true;
    this.page.text(x, y, text, style);
  }

  /** `then` is the room that has to be left below, so a heading is never the last thing on a page. */
  heading(text: string, { size = 13, then = 60, anchor }: { size?: number; then?: number; anchor?: string } = {}): void {
    const lines = wrap(text, WIDTH, size, 'bold');
    this.space(size);
    this.keep(lines.length * lead(size) + then);
    if (anchor) this.anchor(anchor);
    for (const line of lines) {
      this.put(MARGIN, this.y + size, line, { size, face: 'bold', color: INK.band });
      this.y += lead(size);
    }
    this.y += 3;
  }

  paragraph(text: string, { size = 9, bold = false, color = INK.text, indent = 0, to, after = 4 }: { size?: number; bold?: boolean; color?: string; indent?: number; to?: string; after?: number } = {}): void {
    const face = bold ? 'bold' : 'regular';
    const lines = wrap(text, WIDTH - indent, size, face);
    // Short ones stay whole. A long one may run on to the next page.
    if (lines.length <= 8) this.keep(lines.length * lead(size));
    for (const line of lines) {
      this.keep(lead(size));
      this.put(MARGIN + indent, this.y + size, line, { size, face, color });
      if (to) this.page.link(MARGIN + indent, this.y, textWidth(line, size, face), lead(size), to);
      this.y += lead(size);
    }
    this.y += after;
  }

  table({ title, columns, rows }: Table): void {
    const total = columns.reduce((sum, c) => sum + c.width, 0);
    const widths = columns.map((c) => (c.width / total) * WIDTH);
    const left = widths.map((_, i) => MARGIN + widths.slice(0, i).reduce((a, b) => a + b, 0));
    const heads = columns.map((c, i) => wrap(c.title, widths[i] - 2 * PAD, HEAD, 'bold'));
    const headHeight = Math.max(...heads.map((h) => h.length)) * lead(HEAD) + 2 * PAD - 2;
    const note = title?.note ?? '';
    const noteWidth = note ? Math.min(textWidth(note, 9, 'bold'), WIDTH / 2) : 0;
    const titleLines = (again: boolean) => (title ? wrap(title.text + (again ? ' (continued)' : ''), WIDTH - noteWidth - 12, 11, 'bold') : []);
    const noteLines = note ? wrap(note, WIDTH / 2, 9, 'bold') : [];
    const titleHeight = (again: boolean) => (title ? Math.max(titleLines(again).length * lead(11), noteLines.length * lead(9)) + 5 : 0);

    const spanned = (i: number, span = 1) => widths.slice(i, i + span).reduce((a, b) => a + b, 0);
    const laid = rows.map(({ cells }) => cells.map((cell, i): Placed[] => {
      const lines: CellLine[] = typeof cell === 'string' ? [{ text: cell }] : Array.isArray(cell) ? cell : [cell];
      return lines.flatMap((l) => wrap(l.text, spanned(i, l.span) - 2 * PAD, l.size ?? 8.5, l.bold ? 'bold' : 'regular').map((text) => ({ ...l, text, size: l.size ?? 8.5 })));
    }));
    const heightOf = (lines: Placed[]) => lines.reduce((sum, l) => sum + lead(l.size), 0);
    const rowHeight = (cells: Placed[][]) => Math.max(...cells.map(heightOf)) + PAD + 2;

    const top = (again: boolean) => {
      if (title) {
        titleLines(again).forEach((line, i) => this.put(MARGIN, this.y + 11 + i * lead(11), line, { size: 11, face: 'bold', color: INK.band }));
        noteLines.forEach((line, i) => this.put(MARGIN + WIDTH - textWidth(line, 9, 'bold'), this.y + 11 + i * lead(9), line, { size: 9, face: 'bold', color: title.bad ? INK.bad : INK.soft }));
        this.y += titleHeight(again);
      }
      this.page.box(MARGIN, this.y, WIDTH, headHeight, { fill: INK.band });
      heads.forEach((lines, i) => lines.forEach((line, n) => {
        const x = columns[i].right ? left[i] + widths[i] - PAD - textWidth(line, HEAD, 'bold') : left[i] + PAD;
        this.put(x, this.y + PAD + HEAD - 1.5 + n * lead(HEAD), line, { size: HEAD, face: 'bold', color: INK.bandText });
      }));
      this.y += headHeight;
    };
    const paint = (cells: Placed[][], height: number, striped: boolean) => {
      if (striped) this.page.box(MARGIN, this.y, WIDTH, height, { fill: INK.stripe });
      cells.forEach((lines, i) => {
        let y = this.y + PAD / 2 + 1;
        for (const l of lines) {
          const face = l.bold ? 'bold' : 'regular';
          const w = textWidth(l.text, l.size, face);
          const x = l.span ? left[i] + (spanned(i, l.span) - w) / 2 : columns[i].right ? left[i] + widths[i] - PAD - w : left[i] + PAD;
          this.put(x, y + l.size * 0.95, l.text, { size: l.size, face, color: l.color ?? (l.to ? INK.link : INK.text) });
          if (l.to) this.page.link(x, y, w, lead(l.size), l.to);
          y += lead(l.size);
        }
      });
      this.y += height;
    };

    const first = laid[0] ? Math.min(rowHeight(laid[0]), BOTTOM - TOP - titleHeight(true) - headHeight) : 0;
    this.keep(titleHeight(false) + headHeight + first);
    top(false);
    laid.forEach((cells, i) => {
      let rest = cells;
      let height = rowHeight(rest);
      const whole = BOTTOM - TOP - titleHeight(true) - headHeight;
      if (height > this.room) { this.newPage(); top(true); }
      if (rows[i].anchor) this.anchor(rows[i].anchor!);
      // Only a row taller than a whole page is ever divided: the one other choice would be to cut it off.
      while (height > whole) {
        const fits = rest.map((lines) => {
          let h = PAD + 2;
          let n = 0;
          while (n < lines.length && h + lead(lines[n].size) <= this.room) h += lead(lines[n++].size);
          return n;
        });
        paint(rest.map((lines, c) => lines.slice(0, fits[c])), this.room, i % 2 === 0);
        rest = rest.map((lines, c) => lines.slice(fits[c]));
        height = rowHeight(rest);
        this.newPage();
        top(true);
      }
      paint(rest, height, i % 2 === 0);
    });
    this.page.line(MARGIN, this.y, MARGIN + WIDTH, this.y, { color: INK.rule, width: 0.5 });
    this.y += 10;
  }

  finish(info: PdfInfo): Uint8Array {
    const { header, right, footer } = this.chrome;
    this.pages.forEach((page, i) => {
      page.box(0, 0, PAPER.width, 38, { fill: INK.band });
      page.text(MARGIN, 23, header, { size: 8.5, face: 'bold', color: INK.bandText });
      page.text(PAPER.width - MARGIN - textWidth(right, 8, 'regular'), 23, right, { size: 8, color: INK.bandText });
      page.line(MARGIN, PAPER.height - 36, PAPER.width - MARGIN, PAPER.height - 36, { color: INK.rule, width: 0.5 });
      page.text(MARGIN, PAPER.height - 23, footer, { size: 7.5, color: INK.soft });
      const number = `Page ${i + 1} of ${this.pages.length}`;
      page.text(PAPER.width - MARGIN - textWidth(number, 7.5, 'bold'), PAPER.height - 23, number, { size: 7.5, face: 'bold', color: INK.soft });
    });
    return writePdf(this.pages, this.anchors, info);
  }
}
