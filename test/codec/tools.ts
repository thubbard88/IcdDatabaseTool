import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { CodecOptions } from '../../src/webview/lib/codec/cCodec';
import { dataText, type Codec } from '../../src/webview/lib/codec/codecFiles';
import { decodeModel, encodeModel, type Values, type Vector } from '../../src/webview/lib/codec/vectors';
import { bitCounts, mayBeInvalid, rangeCounts, typeCounts, type WireField, type WireFrame } from '../../src/webview/lib/codec/wireFrames';
import { folder } from './compile';

/** Runs generated Python with a Python that is there, and dissectors with Lua or tshark. */

function run(tool: string, args: string[]): string {
  const r = spawnSync(tool, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.error || r.status !== 0) throw r.error ?? new Error(`${tool} failed: ${r.stderr}${r.stdout}`);
  return r.stdout.replace(/\r/g, '');
}
const first = (tools: string[], works: (tool: string) => boolean) => tools.find((t) => { try { return works(t); } catch { return false; } });

/** Without site packages, settings of the user or a cache, and with warnings as errors. */
const CLEAN = ['-I', '-S', '-B', '-W', 'error'];
export const python = first(['python3', 'python'], (t) => run(t, [...CLEAN, '-c', 'import sys; print(sys.version_info >= (3, 8))']) === 'True\n');
export const lua = first(['lua5.4', 'lua5.3', 'lua', 'texlua'], (t) => { const at = join(folder(), 'try.lua'); writeFileSync(at, 'print(math.type(1))'); return run(t, [at]) === 'integer\n'; });
export const tshark = first(['tshark', '/Applications/Wireshark.app/Contents/MacOS/tshark', 'C:\\Program Files\\Wireshark\\tshark.exe'], (t) => /TShark \(Wireshark\) (4\.([4-9]|\d\d)|[5-9])/.test(run(t, ['--version'])));

// Where they are asked for, a missing tool must fail, not skip.
const missing = (process.env.ICD_TEST_TOOLS ?? '').split(',').filter((x) => x && !{ python, lua, tshark }[x]);
if (missing.length) throw new Error(`There is no ${missing.join(', ')} that these tests can use.`);

export function runPython(codec: Codec, code: string): string {
  const at = folder();
  for (const f of codec.files) writeFileSync(join(at, f.name), f.text);
  writeFileSync(join(at, 'main.py'), `import sys\nsys.path.insert(0, sys.argv[1])\nimport ${codec.files[0].name.replace(/\.py$/, '')} as c\n${code}`);
  return run(python!, [...CLEAN, join(at, 'main.py'), at]);
}

const plain = (v: Values) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x) && !Object.is(x, -0)) ? x : Object.is(x, -0) ? '-0.0' : String(x)]));
/** Runs vectors through run_vectors.py, which reads the file that is generated beside the C code too. */
export function runVectors(codec: Codec, vectors: string | ((f: WireFrame) => Vector[])): string {
  const at = folder();
  const [module, file] = [join(at, codec.files[0].name), join(at, 'vectors.json')];
  writeFileSync(module, codec.files[0].text);
  writeFileSync(file, typeof vectors === 'string' ? vectors : JSON.stringify({ frames: codec.wire.frames.map((f) => ({
    ...f, vectors: vectors(f).map((v) => ({
      name: v.name, ...(v.encode ? { encode: { ...v.encode, values: plain(v.values!) } } : {}), ...(v.data ? { data: dataText(f, v.data) } : {}),
      ...(v.decode ? { decode: { ...v.decode, ...(v.decode.values ? { values: plain(v.decode.values) } : {}) } } : {}),
    })),
  })) }));
  return run(python!, [...CLEAN, resolve('test/codec/run_vectors.py'), module, file]);
}

/** Values and bytes at random, the same ones every time, with results from the reference. Near ties and ends, and far outside. */
export function randomVectors(f: WireFrame, options: CodecOptions, n: number): Vector[] {
  let s = f.address + 99;
  const next = (k: number) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % k; };
  const big = () => BigInt(next(1 << 24)) << 48n | BigInt(next(1 << 24)) << 24n | BigInt(next(1 << 24));
  const between = (a: bigint, b: bigint) => a + big() % (b - a + 1n);
  const value = (x: WireField): number | bigint | boolean => {
    if (x.value.kind === 'bool') return next(2) === 1;
    if (x.value.kind !== 'real') {
      const type = typeCounts(x.value.kind === 'enum' ? x.raw.type : x.value.type);
      const { from, to } = bitCounts(x);
      const at = x.value.kind === 'enum' ? BigInt(next(9)) : between(from, to) * BigInt(x.scale) + BigInt(x.offset) + BigInt(next(5) - 2);
      return next(8) && at >= type.from && at <= type.to ? at : between(type.from, type.to);
    }
    const as = (v: number) => (x.value.type === 'float' ? Math.fround(v) : v);
    if (next(20) === 0) return as([NaN, Infinity, -Infinity, 1e300, -1e300, -0, 5e-324][next(7)]);
    if (x.raw.kind === 'float') { const [lo, hi] = [x.limits?.min ?? -1e6, x.limits?.max ?? 1e6]; return as((lo + ((hi - lo) * (next(1300) - 150)) / 1000) * x.scale + x.offset); }
    const { from, to } = next(4) ? rangeCounts(x) : bitCounts(x);
    const count = Number([from, to, between(from, to)][next(8) > 1 ? 2 : next(2)]) + [0, 0.5, -0.5, 0.25, 0.49999, -0.50001][next(6)];
    return as(count * x.scale + x.offset);
  };
  return Array.from({ length: n }, (_, i): Vector => {
    const name = `random ${i}`;
    if (i % 2) {
      const values: Values = Object.fromEntries(f.fields.flatMap((x) => [[x.name, value(x)], ...(mayBeInvalid(x) ? [[`${x.name}_valid`, next(5) > 0]] : [])]));
      const encode = encodeModel(f, values, options);
      return { name, kind: 'nominal', values, encode, ...(encode.data ? { data: encode.data, decode: decodeModel(f, encode.data, options) } : {}) };
    }
    // Any bytes; for a word a good one with two bits turned over, which keeps the parity.
    const word = vectorBase.get(f) ?? encodeModel(f, Object.fromEntries(f.fields.flatMap((x) => [[x.name, x.value.kind === 'bool' ? false : x.value.kind === 'real' ? 0 : 0n], [`${x.name}_valid`, true]])), options).data;
    if (word) vectorBase.set(f, word);
    const data = f.protocol === 'ARINC 429' && word ? [...word] : Array.from({ length: f.bytes }, () => next(256));
    if (f.protocol === 'ARINC 429') for (const at of [8 + next(24), next(9) ? 8 + next(24) : next(8)]) data[at >> 3] ^= 1 << (at & 7);
    // What a raw float can hold that is no number.
    for (const x of f.fields) if (x.raw.kind === 'float' && next(3) === 0) { const fraction = next(2); x.bits.forEach((p, k) => { data[p >> 3] = (data[p >> 3] & ~(1 << (p & 7))) | (k >= (x.bits.length === 32 ? 23 : 52) || k === 5 && fraction ? 1 << (p & 7) : 0); }); }
    return { name, kind: 'error', data, decode: decodeModel(f, data, options) };
  });
}
const vectorBase = new WeakMap<WireFrame, number[]>();

export interface Sent { frame: WireFrame; data: number[]; /** Bytes of the data that the capture holds, if not all. */ kept?: number }
export type Shown = Record<string, string>;
const lines = (said: string) => said.split('\n').slice(0, -1);

/** What the dissector shows of each frame, by filter name, in a stand-in for Wireshark. */
export function dissectWithLua(codec: Codec, sent: Sent[]): Shown[] {
  const at = folder();
  writeFileSync(join(at, 'd.lua'), codec.files[0].text);
  writeFileSync(join(at, 'frames.lua'), `return {\n${sent.map((x) => `{ id = ${x.frame.address}, extended = ${!!x.frame.extended}, data = { ${x.data.slice(0, x.kept).join(', ')} }, sent = ${x.data.length} }`).join(',\n')}\n}\n`);
  return lines(run(lua!, [resolve('test/codec/wireshark_stub.lua'), join(at, 'd.lua'), join(at, 'frames.lua')])).map((l) => Object.fromEntries(l.split('\t').map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)])));
}

/** A capture file of SocketCAN frames, link type 227. */
export function capture(sent: Sent[]): Buffer {
  const u32 = (n: number, big = false) => { const b = Buffer.alloc(4); if (big) b.writeUInt32BE(n >>> 0); else b.writeUInt32LE(n >>> 0); return b; };
  return Buffer.concat([
    Buffer.from('d4c3b2a1020004000000000000000000', 'hex'), u32(65535), u32(227),
    ...sent.flatMap(({ frame, data, kept = data.length }, i) => {
      const fd = frame.protocol === 'CAN FD' || data.length > 8;
      const packet = Buffer.concat([u32(frame.address | (frame.extended ? 0x80000000 : 0), true), Buffer.from([data.length, fd ? 4 : 0, 0, 0]), Buffer.from(data)]);
      return [u32(i), u32(0), u32(8 + kept), u32(packet.length), packet.subarray(0, 8 + kept)];
    }),
  ]);
}

/** The same with tshark itself, from a capture file. */
export function dissectWithTshark(codec: Codec, sent: Sent[]): Shown[] {
  const at = folder();
  writeFileSync(join(at, 'd.lua'), codec.files[0].text);
  writeFileSync(join(at, 'can.pcap'), capture(sent));
  const names = [...codec.files[0].text.matchAll(/proto = "(\w+)"[\s\S]*?\n {4}\},\n/g)].flatMap(([block, proto]) => [
    ...['design-source', 'codec-status', 'codec-field', 'wrong-length', 'wrong-value', 'no-value'].map((x) => `${proto}.${x}`),
    ...[...block.matchAll(/\{ name = "(\w+)"/g)].flatMap(([, x]) => [`${proto}.${x}`, `${proto}.${x}.raw`, `${proto}.${x}.state`]),
  ]);
  names.push('_ws.expert.message');
  const said = run(tshark!, ['-r', join(at, 'can.pcap'), '-X', `lua_script:${join(at, 'd.lua')}`, '-T', 'fields', '-E', 'separator=/t', ...names.flatMap((n) => ['-e', n])]);
  return lines(said).map((l) => Object.fromEntries(l.split('\t').flatMap((x, i) => (x === '' ? [] : [[names[i], x.replace(/^True$/, '1').replace(/^False$/, '0')]]))));
}
