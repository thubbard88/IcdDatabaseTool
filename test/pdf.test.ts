// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PdfPage, printsExactly, textWidth, wrap, writePdf } from '../src/webview/lib/report/pdf';
import { Flow, MARGIN, PAPER } from '../src/webview/lib/report/flow';
import { readPdf } from './pdfReader';

const INFO = { title: 'T − é', producer: 'P', created: new Date(0), id: 'ab'.repeat(32) };
const flow = () => new Flow({ header: 'H', right: 'R', footer: 'F' });
const page = (text: string) => { const p = new PdfPage(612, 792); p.text(10, 20, text, { size: 10 }); return writePdf([p], new Map(), INFO); };

describe('PDF file', () => {
  it('has a cross-reference entry at the exact byte of every object, also after text that needs escapes', () => {
    const f = flow();
    f.heading('Naïve (test) \\ 20 °C');
    f.table({ columns: [{ title: 'A', width: 1 }], rows: Array.from({ length: 200 }, (_, i) => ({ cells: [`Δ row ${i} −1 × 2 → 3`], anchor: `r${i}` })) });
    f.paragraph('See the last row', { to: 'r199' });
    const bytes = f.finish(INFO);
    const pdf = readPdf(bytes);
    expect(pdf.entries[0].line).toBe('0000000000 65535 f ');
    pdf.entries.slice(1).forEach((e, i) => expect(pdf.file.startsWith(`${i + 1} 0 obj\n`, e.at)).toBe(true));
    expect(pdf.entries.every((e) => e.line.length === 19)).toBe(true); // 20 bytes with the line end
    expect(pdf.pages).toBe(f.pages.length);
    expect(pdf.declared).toBe(pdf.pages);
    expect(pdf.pages).toBeGreaterThan(3);
    expect(bytes.length).toBe(pdf.file.length);
    expect(pdf.file).toMatch(/\/Subtype \/Link .*\/Dest \[\d+ 0 R \/XYZ/);
  });

  it('prints signs and Greek from fonts that have them, and never guesses', () => {
    for (const text of ['−11.27 ms', '2 × 3', 'A → B', '▾ open', 'αβγδ ΔΣΩ µ', '20 °C, 5 ± 1', 'Ünïcode “quoted” – € …', '≤ ≥ ≠ ≈ ∞']) {
      expect(printsExactly(text), text).toBe(true);
      // ▾ is printed as the same triangle one size up.
      expect(readPdf(page(text)).text.replaceAll('▼', '▾').replaceAll('▲', '▴')).toBe(text);
    }
    expect(readPdf(page('Dvořák 温度 ﬁ')).text).toBe('Dvorák [U+6E29][U+5EA6] fi');
    expect(printsExactly('温度')).toBe(false);
    expect(readPdf(page('a\u200bb\u00a0c\td')).text).toBe('ab\u00a0c d');
  });

  it('measures with the widths of the standard fonts', () => {
    // Adobe font metrics: H 722, e 556, l 222, o 556; bold H 722, e 556, l 278, o 611. Minus in Symbol is 549.
    expect(textWidth('Hello', 1000)).toBe(722 + 556 + 222 + 222 + 556);
    expect(textWidth('Hello', 1000, 'bold')).toBe(722 + 556 + 278 + 278 + 611);
    expect(textWidth('−', 1000)).toBe(549);
    expect(textWidth('W°', 1000)).toBe(944 + 400);
  });

  it('wraps without losing a character', () => {
    const long = 'A_very_long_name_with_separators/and-more.' + 'x'.repeat(300);
    const lines = wrap(long, 80, 8.5);
    expect(lines.join('')).toBe(long);
    expect(lines.every((l) => textWidth(l, 8.5) <= 80.001)).toBe(true);
    expect(wrap('one two  three', 1000, 9)).toEqual(['one two three']);
    expect(wrap('', 50, 9)).toEqual(['']);
  });
});

describe('page layout', () => {
  const rows = (n: number, text = (i: number) => `row ${i}`) => Array.from({ length: n }, (_, i) => ({ cells: [text(i), String(i)] }));
  const columns = [{ title: 'Name', width: 3 }, { title: 'Number', width: 1, right: true }];

  it('repeats the title and header on every page, and numbers the pages', () => {
    const f = flow();
    f.table({ title: { text: 'Group A' }, columns, rows: rows(150) });
    const pdf = readPdf(f.finish(INFO));
    expect(pdf.pages).toBeGreaterThan(2);
    for (let p = 0; p < pdf.pages; p++) {
      const own = pdf.texts.filter((t) => t.page === p).map((t) => t.text);
      expect(own).toContain(p ? 'Group A (continued)' : 'Group A');
      expect(own).toContain('Name');
      expect(own).toContain(`Page ${p + 1} of ${pdf.pages}`);
    }
  });

  it('keeps a title and header with the first row wherever the table starts', () => {
    for (let gap = 0; gap < 700; gap += 7) {
      const f = flow();
      f.paragraph('x');
      f.space(gap);
      f.table({ title: { text: 'Group A' }, columns, rows: rows(2) });
      const { texts } = readPdf(f.finish(INFO));
      const at = (text: string) => texts.find((t) => t.text === text)!.page;
      expect(at('row 0')).toBe(at('Group A'));
      expect(at('row 0')).toBe(at('Name'));
    }
  });

  it('never splits a row that fits a page, and cuts nothing off one that does not', () => {
    const f = flow();
    f.table({ columns, rows: rows(40, (i) => `start${i} ${'word '.repeat(60)}end${i}`) });
    const { texts } = readPdf(f.finish(INFO));
    for (let i = 0; i < 40; i++) {
      const find = (w: string) => texts.find((t) => t.text.split(' ').includes(w))!.page;
      expect(find(`start${i}`)).toBe(find(`end${i}`));
    }
    const huge = 'word '.repeat(6000).trim();
    const g = flow();
    g.table({ columns, rows: rows(1, () => huge) });
    const got = readPdf(g.finish(INFO)).texts.filter((t) => t.text.startsWith('word')).flatMap((t) => t.text.split(' '));
    expect(got).toHaveLength(6000);
    for (const t of [...texts, ...readPdf(g.finish(INFO)).texts]) {
      expect(t.x).toBeGreaterThanOrEqual(MARGIN);
      expect(t.x + textWidth(t.text, t.size, t.bold ? 'bold' : 'regular')).toBeLessThanOrEqual(PAPER.width - MARGIN + 0.01);
      expect(t.y).toBeLessThan(PAPER.height - 20);
    }
  });
});
