import { FileRefused, LIMITS } from './grid';

/** The parts of the ZIP format that workbooks use: stored and deflated files, no encryption, below 4 GB. */

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const damaged = () => new FileRefused('The file is damaged or incomplete, so it was not read.');

/** Runs bytes through a stream of the browser, and stops as soon as more than `most` come out. */
async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, most: number): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // What goes wrong is told by the side that is read.
  writer.write(bytes as unknown as BufferSource).then(() => writer.close()).catch(() => {});
  const reader = (stream.readable as ReadableStream<Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > most) {
      await reader.cancel().catch(() => {});
      throw new FileRefused(TOO_MUCH);
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const x of parts) { out.set(x, at); at += x.length; }
  return out;
}
const TOO_MUCH = `The file unpacks to more than ${LIMITS.unpacked / 1e6} MB, so it was not read.`;

export interface Unzipped {
  has: (name: string) => boolean;
  /** Unpacks one file. Only what is asked for is ever unpacked, and all of it together stays below the limit. */
  read: (name: string) => Promise<Uint8Array | undefined>;
}

export function unzip(bytes: Uint8Array, most = LIMITS.unpacked): Unzipped {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && end >= bytes.length - 22 - 0xffff && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || end < bytes.length - 22 - 0xffff) throw damaged();
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff || count > LIMITS.parts) throw new FileRefused(`The file has more than ${LIMITS.parts} parts, so it was not read.`);
  const parts = new Map<string, { flags: number; method: number; crc: number; packed: number; size: number; at: number }>();
  try {
    for (let i = 0; i < count; i++) {
      if (view.getUint32(at, true) !== 0x02014b50) throw damaged();
      const [name, extra, comment] = [28, 30, 32].map((x) => view.getUint16(at + x, true));
      // Two parts of one name would leave it open which one counts.
      const key = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)).toLowerCase();
      if (parts.has(key)) throw damaged();
      parts.set(key, { flags: view.getUint16(at + 8, true), method: view.getUint16(at + 10, true), crc: view.getUint32(at + 16, true), packed: view.getUint32(at + 20, true), size: view.getUint32(at + 24, true), at: view.getUint32(at + 42, true) });
      at += 46 + name + extra + comment;
    }
  } catch (e) {
    throw e instanceof FileRefused ? e : damaged();
  }
  let left = most;
  return {
    has: (name) => parts.has(name.toLowerCase()),
    async read(name) {
      const x = parts.get(name.toLowerCase());
      if (!x) return undefined;
      if (x.flags & 1) throw new FileRefused('The file is protected with a password. Save a copy without one.');
      if (x.size > left) throw new FileRefused(TOO_MUCH);
      let out: Uint8Array;
      try {
        if (view.getUint32(x.at, true) !== 0x04034b50) throw damaged();
        const from = x.at + 30 + view.getUint16(x.at + 26, true) + view.getUint16(x.at + 28, true);
        if (from + x.packed > bytes.length) throw damaged();
        const packed = bytes.subarray(from, from + x.packed);
        if (x.method !== 0 && x.method !== 8) throw new FileRefused('The file is packed in a way that is not read here. Save it again with a spreadsheet program.');
        // The size the file states is not trusted: what comes out is counted.
        out = x.method === 0 ? packed : await through(packed, new DecompressionStream('deflate-raw'), left);
      } catch (e) {
        throw e instanceof FileRefused ? e : damaged();
      }
      if (out.length > left) throw new FileRefused(TOO_MUCH);
      if (crc32(out) !== x.crc) throw damaged();
      left -= out.length;
      return out;
    },
  };
}

/** Packs files in the order given. No time is written, so that the same content gives the same bytes. */
export async function zip(files: [name: string, bytes: Uint8Array][]): Promise<Uint8Array> {
  const body: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let at = 0;
  for (const [name, bytes] of files) {
    const label = new TextEncoder().encode(name);
    const packed = await through(bytes, new CompressionStream('deflate-raw'), Infinity);
    // Version 2.0, names in UTF-8, deflated, 1 January 1980.
    const head = (central: boolean) => {
      const h = new Uint8Array((central ? 46 : 30) + label.length);
      const v = new DataView(h.buffer);
      v.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
      const o = central ? 2 : 0;
      if (central) v.setUint16(4, 20, true);
      v.setUint16(4 + o, 20, true);
      v.setUint16(6 + o, 0x0800, true);
      v.setUint16(8 + o, 8, true);
      v.setUint16(12 + o, 0x21, true);
      v.setUint32(14 + o, crc32(bytes), true);
      v.setUint32(18 + o, packed.length, true);
      v.setUint32(22 + o, bytes.length, true);
      v.setUint16(26 + o, label.length, true);
      if (central) v.setUint32(42, at, true);
      h.set(label, central ? 46 : 30);
      return h;
    };
    directory.push(head(true));
    const local = head(false);
    body.push(local, packed);
    at += local.length + packed.length;
  }
  const size = directory.reduce((n, x) => n + x.length, 0);
  const end = new Uint8Array(22);
  const v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, files.length, true);
  v.setUint16(10, files.length, true);
  v.setUint32(12, size, true);
  v.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22);
  let to = 0;
  for (const x of [...body, ...directory, end]) { out.set(x, to); to += x.length; }
  return out;
}
