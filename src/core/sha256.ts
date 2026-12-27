/** SHA-256 of a text or of bytes, as lower-case hex. Written out because the browser's own is only available asynchronously. */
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

/** JSON with keys in a fixed order, so equal content always gives equal text. */
export function canonical(v: unknown, written?: Written, depth = 0): string {
  // The records of a design are two levels down.
  const keep = written && depth === 2 && typeof v === 'object' && v !== null ? v : undefined;
  const had = keep && written!.get(keep);
  if (had !== undefined) return had;
  const text = Array.isArray(v) ? '[' + v.map((x) => canonical(x === undefined ? null : x, written, depth + 1)).join(',') + ']'
    : typeof v === 'object' && v !== null ? '{' + Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => JSON.stringify(k) + ':' + canonical(x, written, depth + 1)).join(',') + '}'
      : JSON.stringify(v);
  if (keep) written!.set(keep, text);
  return text;
}
/** Texts of records, for several versions of a design that share most of them. Only while nothing changes a record in place. */
export type Written = WeakMap<object, string>;
export const checksum = (v: unknown, written?: Written) => sha256(canonical(v, written));
