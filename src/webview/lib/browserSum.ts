import type { Bytes } from '../../core/sha256';

/**
 * SHA-256 by the browser: many times as fast as the program's own, and beside everything else, but the answer comes later.
 * Undefined in a page that the browser does not trust with it. Those of the editor it does. Making bytes of a text takes
 * longer than the sum, and is done here in the page, so what is the same as in the text before is not done again.
 */
export const browserSum = globalThis.crypto?.subtle && (async (pieces: readonly string[], known: Bytes = new Map()): Promise<string> => {
  const encoder = new TextEncoder();
  const all = pieces.map((x) => known.get(x) ?? encoder.encode(x));
  known.clear();
  all.forEach((x, i) => known.set(pieces[i], x));
  const text = new Uint8Array(all.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of all) { text.set(x, at); at += x.length; }
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', text)), (x) => x.toString(16).padStart(2, '0')).join('');
});
