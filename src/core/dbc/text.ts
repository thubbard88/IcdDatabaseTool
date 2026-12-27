/** DBC files carry no mark of their encoding. Tools write them in Windows-1252, and some in UTF-8. */

/** 0x80 to 0x9F of Windows-1252. The five that stand for nothing become the mark for that. */
const HIGH = '€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ'.replace(/ /g, '\uFFFD');

export function readBytes(bytes: Uint8Array): { text: string; encoding: string } {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'UTF-8' };
  } catch {
    let text = '';
    for (const b of bytes) text += b >= 0x80 && b <= 0x9f ? HIGH[b - 0x80] : String.fromCharCode(b);
    return { text, encoding: 'Windows-1252' };
  }
}

/** In Windows-1252, with a question mark for each character it does not have, and which those are. */
export function writeBytes(text: string): { bytes: Uint8Array; lost: string[] } {
  const lost = new Set<string>();
  const bytes = [...text].map((c) => {
    const code = c.codePointAt(0)!;
    if (code < 0x80 || (code >= 0xa0 && code <= 0xff)) return code;
    const at = c === '\uFFFD' ? -1 : HIGH.indexOf(c);
    if (at >= 0) return 0x80 + at;
    lost.add(c);
    return 63;
  });
  return { bytes: Uint8Array.from(bytes), lost: [...lost] };
}
