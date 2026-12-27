/** SHA-256 of a text or of bytes, as lower-case hex. Written out because the browser's own only answers later, and few can wait: see sumLater. */
const primes = (n: number) => {
  const out: number[] = [];
  for (let i = 2; out.length < n; i++) if (out.every((p) => i % p)) out.push(i);
  return out;
};
const frac = (x: number) => ((x - Math.floor(x)) * 2 ** 32) | 0;
const K = Int32Array.from(primes(64), (p) => frac(Math.cbrt(p)));
const START = primes(8).map((p) => frac(Math.sqrt(p)));
const rot = (x: number, n: number) => (x >>> n) | (x << (32 - n));

/** Set in the extension, where Node does the same several times as fast. */
let faster: ((content: string | Uint8Array) => string) | undefined;
export const sumWith = (f: typeof faster) => { faster = f; };

/** Set in the page, where the browser does it many times as fast and beside everything else, but only answers later. */
let later: ((pieces: readonly string[], known: Bytes) => Promise<string>) | undefined;
/** The pieces of the text that was summed last, as bytes. Going from one version to the next leaves most of them as they are. */
export type Bytes = Map<string, Uint8Array>;
export const sumLaterWith = (f: typeof later) => { later = f; };
/** The checksum by that way of a text that comes in pieces, or nothing where there is none. `known` is for the next one like it. */
export const sumLater = (pieces: readonly string[], known: Bytes): Promise<string> | undefined => later?.(pieces, known);

export const sha256 = (content: string | Uint8Array): string => (faster ?? ownSha256)(content);

export function ownSha256(content: string | Uint8Array): string {
  const data = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  const bytes = new Uint8Array(((data.length + 8) >> 6) * 64 + 64);
  bytes.set(data);
  bytes[data.length] = 0x80;
  const view = new DataView(bytes.buffer);
  view.setUint32(bytes.length - 8, Math.floor(data.length / 2 ** 29));
  view.setUint32(bytes.length - 4, (data.length * 8) >>> 0);
  const h = Int32Array.from(START);
  const w = new Int32Array(64);
  for (let at = 0; at < bytes.length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      w[i] = w[i - 16] + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + w[i - 7] + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10));
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
    // One by one, and from typed arrays. In the editor's own runtime anything else takes about five times as long, and a large
    // project has hundreds of megabytes to go through at each opening.
    for (let i = 0; i < 64; i++) {
      const t1 = (k + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += k;
  }
  return Array.from(h, (x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

/**
 * JSON with keys in a fixed order, so equal content always gives equal text. With `written`, the text of each list of a design
 * and of each record in one is kept: going from one version to the next leaves most of both as they are.
 */
export function canonical(v: unknown, written?: Written, depth = 0): string {
  const keep = written && (depth === 1 || depth === 2) && typeof v === 'object' && v !== null ? v : undefined;
  const had = keep && written!.get(keep);
  if (had !== undefined) return had;
  const text = Array.isArray(v) ? '[' + v.map((x) => canonical(x === undefined ? null : x, written, depth + 1)).join(',') + ']'
    : typeof v === 'object' && v !== null ? '{' + Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => JSON.stringify(k) + ':' + canonical(x, written, depth + 1)).join(',') + '}'
      : JSON.stringify(v);
  if (keep) written!.set(keep, text);
  return text;
}

/** So many records of a list make one piece. */
const PIECE = 256;
/** `canonical` of a design in pieces, to be put together with nothing between them. The pieces of a list that did not change are the same ones. */
export function canonicalPieces(design: object, written: Written, lists: WeakMap<object, string[]>): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(design).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) {
    out.push(`${out.length ? ',' : '{'}${JSON.stringify(k)}:`);
    if (!Array.isArray(v) || v.length <= PIECE) { out.push(canonical(v, written, 1)); continue; }
    let own = lists.get(v);
    if (!own) {
      own = [];
      for (let i = 0; i < v.length; i += PIECE) own.push((i ? ',' : '[') + v.slice(i, i + PIECE).map((x) => canonical(x === undefined ? null : x, written, 2)).join(','));
      own.push(']');
      lists.set(v, own);
    }
    out.push(...own);
  }
  out.push(out.length ? '}' : '{}');
  return out;
}
/** Texts of lists and records, for several versions of a design that share most of them. Only while nothing changes either in place. */
export type Written = WeakMap<object, string>;
export const checksum = (v: unknown, written?: Written) => sha256(canonical(v, written));
