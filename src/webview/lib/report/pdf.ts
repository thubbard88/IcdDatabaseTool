import { DINGBATS, HELVETICA, HELVETICA_BOLD, SYMBOL, WIN_ANSI_HIGH } from './fontMetrics';

/**
 * A small PDF writer: selectable text in the standard fonts, filled boxes,
 * lines and links between pages. Positions are in points from the top left.
 * Nothing in it reads the clock or a random number, so equal input gives equal
 * bytes.
 */

export type Face = 'regular' | 'bold';
type Font = 'F1' | 'F2' | 'F3' | 'F4';

interface Glyph {
  font: Font;
  code: number;
  /** In thousandths of the type size. */
  width: number;
}

const glyphs: Record<Face, Map<string, Glyph[]>> = { regular: new Map(), bold: new Map() };

/** One character in the fonts at hand, or undefined when none of them has it. */
function exact(ch: string, face: Face): Glyph | undefined {
  const widths = face === 'bold' ? HELVETICA_BOLD : HELVETICA;
  const font = face === 'bold' ? 'F2' : 'F1';
  const c = ch.codePointAt(0)!;
  const high = ch === ' ' ? -1 : WIN_ANSI_HIGH.indexOf(ch);
  const code = (c >= 32 && c <= 126) || (c >= 160 && c <= 255) ? c : high >= 0 ? 128 + high : undefined;
  if (code !== undefined) return { font, code, width: widths[code - 32] };
  if (SYMBOL[ch]) return { font: 'F3', code: SYMBOL[ch][0], width: SYMBOL[ch][1] };
  if (DINGBATS[ch]) return { font: 'F4', code: DINGBATS[ch][0], width: DINGBATS[ch][1] };
  return undefined;
}

/** Characters with no width of their own that would only leave a mark. */
const INVISIBLE = /[\u00ad\u200b-\u200f\u2060\ufeff]/;
const SPACES = /[\t\n\r\u2000-\u200a\u202f\u205f\u3000]/;

/**
 * What to print for a character no font has: its letter without the accent, or
 * its number. Never another symbol, and never a blank.
 */
function plainText(ch: string, face: Face): Glyph[] {
  const base = [...ch.normalize('NFKD')].filter((x) => !/\p{M}/u.test(x));
  const found = base.map((x) => exact(x, face));
  if (base.length && base.join('') !== ch && found.every((g) => g)) return found as Glyph[];
  return [...`[U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`].map((x) => exact(x, face)!);
}

function glyphsOf(ch: string, face: Face): Glyph[] {
  let g = glyphs[face].get(ch);
  if (!g) {
    if (INVISIBLE.test(ch)) g = [];
    else if (SPACES.test(ch)) g = [exact(' ', face)!];
    else if (ch === '\u2010' || ch === '\u2011') g = [exact('-', face)!];
    else { const e = exact(ch, face); g = e ? [e] : plainText(ch, face); }
    glyphs[face].set(ch, g);
  }
  return g;
}

/** True when the text prints exactly as it is written. */
export const printsExactly = (text: string) => [...text.normalize('NFC')].every((ch) => INVISIBLE.test(ch) || SPACES.test(ch) || ch === '\u2010' || ch === '\u2011' || !!exact(ch, 'regular'));

export function textWidth(text: string, size: number, face: Face = 'regular'): number {
  let w = 0;
  for (const ch of text.normalize('NFC')) for (const g of glyphsOf(ch, face)) w += g.width;
  return (w * size) / 1000;
}

/** Breaks text into lines that fit. A word too long for a line is broken after a separator if it has one, else anywhere: nothing is cut off. */
export function wrap(text: string, width: number, size: number, face: Face = 'regular'): string[] {
  const fits = (s: string) => textWidth(s, size, face) <= width + 1e-6;
  const pieces = (word: string): string[] => {
    if (fits(word)) return [word];
    const out: string[] = [];
    let line = '';
    for (const part of word.split(/(?<=[-_/.,:|\]])/)) {
      if (fits(line + part)) { line += part; continue; }
      if (line) out.push(line);
      line = '';
      for (const ch of part) {
        if (line && !fits(line + ch)) { out.push(line); line = ''; }
        line += ch;
      }
    }
    return line ? [...out, line] : out;
  };
  const lines: string[] = [];
  let line = '';
  for (const word of text.normalize('NFC').split(/[ \t\r\n]+/)) {
    if (line && fits(`${line} ${word}`)) { line += ` ${word}`; continue; }
    if (line) lines.push(line);
    const parts = pieces(word);
    lines.push(...parts.slice(0, -1));
    line = parts[parts.length - 1] ?? '';
  }
  return line || !lines.length ? [...lines, line] : lines;
}

const num = (n: number) => String(Number(n.toFixed(3)));
const rgb = (hex: string) => [1, 3, 5].map((i) => num(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');

/** A PDF string. Anything outside plain ASCII is written as an octal escape, so the file stays readable as text. */
const pdfString = (codes: number[]) => `(${codes.map((c) => (c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) : c < 32 || c > 126 ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c))).join('')})`;

/** Text outside a page, such as the title: UTF-16, which holds every character. */
const pdfUnicode = (text: string) => `<FEFF${[...Array(text.length).keys()].map((i) => text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join('')}>`;

export interface TextStyle {
  size: number;
  face?: Face;
  color?: string;
}

export class PdfPage {
  readonly ops: string[] = [];
  readonly links: { x: number; y: number; w: number; h: number; to: string }[] = [];
  constructor(readonly width: number, readonly height: number) {}

  /** `y` is the baseline. */
  text(x: number, y: number, text: string, { size, face = 'regular', color = '#000000' }: TextStyle): void {
    const runs: { font: Font; codes: number[] }[] = [];
    for (const ch of text.normalize('NFC')) {
      for (const g of glyphsOf(ch, face)) {
        const last = runs[runs.length - 1];
        if (last?.font === g.font) last.codes.push(g.code);
        else runs.push({ font: g.font, codes: [g.code] });
      }
    }
    if (!runs.length) return;
    this.ops.push(`BT ${rgb(color)} rg ${num(x)} ${num(this.height - y)} Td ${runs.map((r) => {
      const shown = `/${r.font} ${num(size)} Tf ${pdfString(r.codes)} Tj`;
      // Symbol has no bold, so its signs are outlined to match: a minus must not fade beside bold figures.
      return face === 'bold' && r.font === 'F3' ? `2 Tr ${num(size * 0.045)} w ${rgb(color)} RG ${shown} 0 Tr` : shown;
    }).join(' ')} ET`);
  }

  box(x: number, y: number, w: number, h: number, { fill, stroke, line = 0.75 }: { fill?: string; stroke?: string; line?: number }): void {
    if (!fill && !stroke) return;
    this.ops.push(`q ${fill ? `${rgb(fill)} rg ` : ''}${stroke ? `${rgb(stroke)} RG ${num(line)} w ` : ''}${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'} Q`);
  }

  line(x1: number, y1: number, x2: number, y2: number, { color = '#000000', width = 0.75, dash }: { color?: string; width?: number; dash?: number[] } = {}): void {
    this.ops.push(`q ${rgb(color)} RG ${num(width)} w ${dash ? `[${dash.map(num).join(' ')}] 0 d ` : ''}${num(x1)} ${num(this.height - y1)} m ${num(x2)} ${num(this.height - y2)} l S Q`);
  }

  link(x: number, y: number, w: number, h: number, to: string): void {
    this.links.push({ x, y, w, h, to });
  }
}

/** Tells a reader which character each code of a symbol font stands for, so that searching and copying work. */
function toUnicode(chars: Record<string, [number, number]>): string {
  const of = new Map<number, string>();
  for (const [ch, [code]] of Object.entries(chars)) if (!of.has(code)) of.set(code, ch);
  const all = [...of];
  const hex = (n: number, digits: number) => n.toString(16).toUpperCase().padStart(digits, '0');
  const blocks: string[] = [];
  for (let i = 0; i < all.length; i += 100) {
    const some = all.slice(i, i + 100);
    blocks.push(`${some.length} beginbfchar\n${some.map(([code, ch]) => `<${hex(code, 2)}> <${hex(ch.charCodeAt(0), 4)}>`).join('\n')}\nendbfchar`);
  }
  return `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n${blocks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
}

export interface PdfInfo {
  title: string;
  producer: string;
  created: Date;
  /** Hex text that names this content; the file's own identifier. */
  id: string;
}

export interface Anchor {
  page: number;
  y: number;
}

/** Puts the file together. Object offsets are counted as the text is built, which is why it holds only single-byte characters. */
export function writePdf(pages: PdfPage[], anchors: Map<string, Anchor>, info: PdfInfo): Uint8Array {
  const FIRST_PAGE = 10;
  const pageRef = (i: number) => `${FIRST_PAGE + i * 2} 0 R`;
  const stream = (text: string) => `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  const standard = (name: string, rest: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} ${rest} >>`;
  const date = info.created.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R /Lang (en) /ViewerPreferences << /DisplayDocTitle true >> >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => pageRef(i)).join(' ')}] >>`,
    `<< /Title ${pdfUnicode(info.title)} /Producer ${pdfUnicode(info.producer)} /CreationDate (D:${date}Z) >>`,
    standard('Helvetica', '/Encoding /WinAnsiEncoding'),
    standard('Helvetica-Bold', '/Encoding /WinAnsiEncoding'),
    standard('Symbol', '/ToUnicode 8 0 R'),
    standard('ZapfDingbats', '/ToUnicode 9 0 R'),
    stream(toUnicode(SYMBOL)),
    stream(toUnicode(DINGBATS)),
  ];
  for (const [i, page] of pages.entries()) {
    const links = page.links.flatMap((l) => {
      const to = anchors.get(l.to);
      if (!to) return [];
      const rect = [l.x, page.height - l.y - l.h, l.x + l.w, page.height - l.y].map(num).join(' ');
      return [`<< /Type /Annot /Subtype /Link /Rect [${rect}] /Border [0 0 0] /Dest [${pageRef(to.page)} /XYZ 0 ${num(pages[to.page].height - to.y)} 0] >>`];
    });
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R /F4 7 0 R >> >> /Contents ${FIRST_PAGE + i * 2 + 1} 0 R${links.length ? ` /Annots [${links.join(' ')}]` : ''} >>`,
      stream(page.ops.join('\n')),
    );
  }
  // The second line marks the file as binary, so nothing converts its line ends.
  const parts = ['%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n'];
  let at = parts[0].length;
  const offsets = objects.map((body, i) => {
    const text = `${i + 1} 0 obj\n${body}\nendobj\n`;
    const start = at;
    parts.push(text);
    at += text.length;
    return start;
  });
  const id = `<${info.id.slice(0, 32).padEnd(32, '0')}>`;
  parts.push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R /ID [${id} ${id}] >>\nstartxref\n${at}\n%%EOF\n`);
  const text = parts.join('');
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}
