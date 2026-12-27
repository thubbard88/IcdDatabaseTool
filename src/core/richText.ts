/**
 * Descriptions are plain text with LaTeX maths: $...$ inside a sentence and
 * $$...$$ for an equation on its own line. A blank line starts a new paragraph.
 * Write \$ for a dollar sign.
 */

export type Inline = { kind: 'text'; text: string } | { kind: 'math'; tex: string };
export type Block = { kind: 'paragraph'; parts: Inline[] } | { kind: 'equation'; tex: string };

const unescape = (s: string) => s.replace(/\\\$/g, '$');

function inline(text: string): Inline[] {
  const parts: Inline[] = [];
  // An unescaped $, the shortest run to the next unescaped $.
  const re = /(?<!\\)\$((?:\\.|[^$\\])+?)\$/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) parts.push({ kind: 'text', text: unescape(text.slice(last, m.index)) });
    parts.push({ kind: 'math', tex: m[1].trim() });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: unescape(text.slice(last)) });
  return parts;
}

export function parseRichText(source: string): Block[] {
  const blocks: Block[] = [];
  // Split out $$...$$ first, so an equation can span lines and sit inside a paragraph.
  const pieces = source.replace(/\r\n/g, '\n').split(/(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$/g);
  pieces.forEach((piece, i) => {
    if (i % 2 === 1) {
      if (piece.trim()) blocks.push({ kind: 'equation', tex: piece.trim() });
      return;
    }
    for (const para of piece.split(/\n\s*\n/)) {
      const text = para.replace(/(?<!\s)\s*\n\s*/g, ' ').trim();
      if (text) blocks.push({ kind: 'paragraph', parts: inline(text) });
    }
  });
  return blocks;
}

/** The description with the maths taken out, for one-line previews and search. */
export function plainText(source: string): string {
  return parseRichText(source)
    .flatMap((b) => (b.kind === 'paragraph' ? b.parts.filter((p) => p.kind === 'text').map((p) => (p as { text: string }).text) : []))
    .join(' ').replace(/\s+/g, ' ').trim();
}
