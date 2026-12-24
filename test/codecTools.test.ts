import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { busNamespace } from '../src/webview/lib/codegen';
import { DEFAULT_CODEC, type CodecOptions } from '../src/webview/lib/codec/cCodec';
import { codecFor, filesFor, type Codec } from '../src/webview/lib/codec/codecFiles';
import { decodeModel, vectorsOf } from '../src/webview/lib/codec/vectors';
import type { WireFrame } from '../src/webview/lib/codec/wireFrames';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, Project } from '../src/webview/model/types';
import { buildOnce, cleanup, compilers, runner } from './codec/compile';
import { colours, design, kinds, randomDesign, words, type FieldSketch } from './codec/fixture';
import { cantoolsDesign, cantoolsVectors, handFrames, handWords } from './codec/golden';
import { oneDiffers, onOneBus, onThreeBuses, setHere } from './codec/sources';
import { capture, dissectWithLua, dissectWithTshark, lua, python, randomVectors, runPython, runVectors, tshark, type Sent, type Shown } from './codec/tools';

afterAll(() => { const dir = cleanup(); if (dir) rmSync(dir, { recursive: true, force: true }); });
const SLOW = 180_000;
const ok = /^\d+ checked, 0 wrong\n$/;
const CLIP: CodecOptions = { ...DEFAULT_CODEC, outOfRange: 'clip' };
const py = (p: Project, bus: string, options = DEFAULT_CODEC) => filesFor(p, bus, 'python', options, 'test');
const ws = (p: Project, bus: string) => filesFor(p, bus, 'wireshark', DEFAULT_CODEC, 'test');
const one = (fields: FieldSketch[], name = 'M') => design({ name: 'CAN-T', protocol: 'CAN' }, [{ name, address: '0x10', bytes: 8, order: 'little', numbering: 'lsb0', fields }]);
const u8: FieldSketch = { name: 'x', start: 0, len: 8, code: { value: 'u8', raw: 'u8' } };
const reasons = (c: Codec) => [...c.wire.problems, ...c.wire.refused.flatMap((r) => r.reasons)].join(' ');
const why = (c: Codec) => { expect(c.ready).toBe(false); return reasons(c); };
/** The design with one frame that cannot be described. */
const incomplete = () => { const p = kinds(); p.realizations[1].frames[0].layout!.byteOrder = undefined; return p; };

const designs: [string, () => Project, string, CodecOptions][] = [
  ['CAN', kinds, 'CAN-T', DEFAULT_CODEC], ['CAN, clipped', kinds, 'CAN-T', CLIP],
  ['ARINC 429', words, 'A429-T', DEFAULT_CODEC], ['ARINC 429, even parity, label as a number, clipped', () => words('Even'), 'A429-T', { outOfRange: 'clip', label: 'number' }],
  ['random layouts', () => randomDesign(11, 15), 'CANFD-X', DEFAULT_CODEC],
];

describe(`Python${python ? '' : ' (skipped: there is no Python 3.8 or later here)'}`, () => {
  it.skipIf(!python)('makes the bytes worked out by hand', () => {
    expect(runVectors(py(kinds(), 'CAN-T'), (f) => handFrames[f.name])).toBe('12 checked, 0 wrong\n');
    for (const { parity, options, by } of handWords) expect(runVectors(py(words(parity), 'A429-T', options), (f) => by[f.name])).toBe('4 checked, 0 wrong\n');
  }, SLOW);
  it.skipIf(!python)('makes the bytes of cantools', () => {
    expect(runVectors(py(cantoolsDesign(), 'CANFD-1'), (f) => cantoolsVectors(f.name))).toBe('26 checked, 0 wrong\n');
  }, SLOW);
  for (const [title, make, bus, options] of designs) it.skipIf(!python)(`passes the vectors that come with the C code: ${title}`, () => {
    const codec = py(make(), bus, options);
    expect(codec.ready).toBe(true);
    expect(runVectors(codec, codecFor(make(), bus, options, 'test').files[2].text)).toMatch(ok);
  }, SLOW);
  for (const [title, make, bus, options] of designs) it.skipIf(!python || !compilers.length)(`does what the C code does with values and bytes at random: ${title}`, async () => {
    const vectors = (f: WireFrame) => randomVectors(f, options, 150);
    const c = codecFor(make(), bus, options, 'test');
    const seen = c.wire.frames.flatMap(vectors).flatMap((v) => [v.encode?.status, v.decode?.status]);
    expect(new Set(seen).size).toBeGreaterThan(2);
    expect(seen.filter((x) => x === 'OK').length).toBeGreaterThan(50);
    const said = await buildOnce(c, runner(c, options, vectors));
    expect(said).toHaveLength(compilers.length * 3);
    for (const x of said) expect(x).toMatch(ok);
    expect(runVectors(py(make(), bus, options), vectors)).toMatch(ok);
  }, SLOW);

  it.skipIf(!python)('refuses what has no place in C in a way that can be foreseen', () => {
    const said = (codec: Codec, code: string) => runPython(codec, `
def no(f, *a):
    try:
        print(repr(f(*a)))
    except Exception as e:
        print(type(e).__name__, e)
${code}`).trim().split('\n');
    expect(said(py(kinds(), 'CAN-T'), `
ok = c.Motorola_eng(1.0, 0.0, 0.0, 0)
for data in (None, 8, "12345678", [1] * 8, b"", b"1234567", b"123456789"): no(c.Motorola_decode, data)
for eng in (None, {}, c.Motorola_raw(0, 0, 0, 0), c.Motorola_eng("1", 0, 0, 0), c.Motorola_eng(None, 0, 0, 0), c.Motorola_eng(0, 0, 0, 1.5), c.Motorola_eng(0, 0, 0, 10**400), c.Motorola_eng(10**400, 0, 0, 0)): no(c.Motorola_encode, eng)
for raw in (c.Motorola_raw(8192, 0, 0, 0), c.Motorola_raw(0, -1025, 0, 0), c.Motorola_raw(0.0, 0, 0, 0)): no(c.Motorola_pack, raw)
no(c.Motorola_from_raw, c.Motorola_raw(8192, 0, 0, 0))
print(c.Motorola_encode(ok) == c.Motorola_pack(c.Motorola_to_raw(ok)), c.Motorola_decode(bytearray(c.Motorola_encode(ok))) == ok, c.Motorola_decode(memoryview(c.Motorola_encode(ok))) == ok)
import pickle
try: c.Motorola_decode(b"")
except c.WireError as e: print(isinstance(e, ValueError), pickle.loads(pickle.dumps(e)).status == c.WireStatus.LENGTH)
`)).toEqual([
      ...Array(4).fill(expect.stringMatching(/^TypeError /)), 'WireError LENGTH', 'WireError LENGTH', 'WireError LENGTH',
      ...Array(6).fill(expect.stringMatching(/^TypeError /)), 'WireError RANGE: m_nibble', 'WireError RANGE: m_speed',
      'WireError RANGE: m_speed', 'WireError RANGE: m_temp', expect.stringMatching(/^TypeError /), 'WireError RANGE: m_speed', 'True True True', 'True True',
    ]);
    expect(said(py(words(), 'A429-T'), 'for word in (-1, 1 << 32, "1", 1.0, 0xE3E80160, 0xE3E80162): no(c.Airspeed_decode, word)\n')).toEqual([
      'WireError LENGTH', 'WireError LENGTH', expect.stringMatching(/^TypeError /), expect.stringMatching(/^TypeError /), 'WireError PARITY', 'WireError LABEL',
    ]);
  }, SLOW);

  it.skipIf(!python)('says what a frame is, and where the file comes from', () => {
    const said = runPython(filesFor(kinds(), 'CAN-T', 'python', DEFAULT_CODEC, 'baseline B, checksum 12'), `
f = c.FRAMES["Intel"]
print(c.SOURCE, "|", c.GENERATOR, "|", c.OPTIONS, "|", c.BUS, c.PROTOCOL, c.COMPLETE)
print(hex(f.address), f.extended, f.bytes, [x.name for x in f.fields][:2], f.fields[0].unit, f.fields[0].scale, f.fields[1].invalid, f.fields[2].values)
print(repr(c.Intel_decode(bytes.fromhex("50 00 28 E8 00 02 04 90")).lamp), c.LampColour.BLUE == 5)
`).trim().split('\n');
    expect(said[0]).toMatch(/^baseline B, checksum 12 \| ICD Workbench.*, Python codec 1 \| values out of range are refused \| CAN-T CAN True$/);
    expect(said[1]).toBe("0x100 False 8 ['speed', 'temp'] kt 0.1 (-1024,) {0: 'RED', 1: 'GREEN', 5: 'BLUE'}");
    expect(said[2]).toBe('<LampColour.BLUE: 5> True');
  }, SLOW);

  it.skipIf(!python)('takes names that only stand behind a dot', () => {
    const names = ['range', 'id', 'len', 'max', 'self', 'type'];
    const c = py(one(names.map((name, i) => ({ ...u8, name, start: 8 * i }))), 'CAN-T');
    expect(reasons(c)).toBe('');
    expect(runPython(c, 'print(c.M_decode(c.M_encode(c.M_eng(1, 2, 3, 4, 5, 6))))\n')).toBe('M_eng(range=1, id=2, len=3, max=4, self=5, type=6)\n');
  }, SLOW);

  const named = (type: string) => one([{ ...u8, code: { value: type, raw: 'u8' }, signal: { ...colours, name: type } }]);
  it.each<[string, Project, RegExp]>([
    ['a keyword', one([{ ...u8, name: 'lambda' }]), /lambda cannot be used as a name in Python: it is a reserved word/],
    ['a constant', one([{ ...u8, name: 'None' }]), /None cannot be used/],
    ['a name that Python changes', one([{ ...u8, name: '__x' }]), /start with two underscores/],
    ['a member called like one that is added', one([{ ...u8, code: { ...u8.code!, invalid: [255] } }, { ...u8, name: 'x_valid', start: 8 }]), /Two members would be named x_valid/],
    ['an enumeration that hides a built-in name', named('ValueError'), /ValueError cannot be used as a name in Python: it is a built-in/],
    ['an enumeration that hides a name of the module', named('WireStatus'), /WireStatus is already declared by the module itself/],
    ['a value that every enumeration has', one([{ ...u8, code: { value: 'LampColour', raw: 'u8' }, signal: { ...colours, enumValues: [{ value: 0, name: 'mro', meaning: '' }] } }]), /mro cannot be used as a name in Python: an enumeration/],
    ['two frames that give one name', design({ name: 'CAN-T', protocol: 'CAN' }, [{ name: 'A', address: '1', bytes: 8, fields: [u8] }, { name: 'A_to', address: '2', bytes: 8, fields: [{ ...u8, name: 'y' }] }]), /A_to_raw is already declared/],
  ])('refuses %s', (_t, p, reason) => { expect(why(py(p, 'CAN-T'))).toMatch(reason); });

  it('refuses what C refuses, for the same reasons', () => {
    expect(py(incomplete(), 'CAN-T').wire.refused).toEqual(codecFor(incomplete(), 'CAN-T', DEFAULT_CODEC, 'x').wire.refused);
    expect(why(py(sampleProject(), 'ETH-AV1'))).toMatch(/ETH-AV1 is Ethernet/);
    expect(py(sampleProject(), 'CAN-A').files).toEqual([]);
  });
  it.skipIf(!python)('does not load when a frame is missing', () => {
    expect(() => runPython(py(incomplete(), 'CAN-T'), '')).toThrow(/ImportError: This codec is incomplete and not for integration/);
  });
});

/** Text that would do something if it were not kept as text. */
const HOSTILE = 'a" "b\'\'\' """ \\" \\ ]] --[[ {} %s %n\n# coding: utf-7\r\u2028print("in")\u0000 °C 😀 \ud800 \u202e';
const CLEANED = 'a" "b\'\'\' """ \\" \\ ]] --[[ {} %s %n # coding: utf-7 print("in")  °C 😀    ';
function hostile(): Project {
  const p = kinds();
  const f = p.realizations[0].frames[0].layout!.fields[0];
  f.name = HOSTILE;
  (f.code as CodeField).unit = HOSTILE;
  return p;
}
describe('text of the design', () => {
  it.skipIf(!python)('stays text in Python', () => {
    const c = filesFor(hostile(), 'CAN-T', 'python', DEFAULT_CODEC, HOSTILE);
    expect(c.files[0].text.split('\n').slice(0, 2)).toEqual(['# Wire codecs. Do not edit.', '#']);
    expect(JSON.parse(runPython(c, 'import json\nf = c.FRAMES["Intel"].fields[0]\nprint(json.dumps([f.title, f.unit, c.SOURCE]))\n'))).toEqual([CLEANED, CLEANED, CLEANED]);
  }, SLOW);
  it.skipIf(!lua)('stays text in Lua', () => {
    const c = filesFor(hostile(), 'CAN-T', 'wireshark', DEFAULT_CODEC, HOSTILE);
    expect(dissectWithLua(c, [{ frame: c.wire.frames[0], data: Array(8).fill(0) }])[0]['icd_can_t_intel.design-source'].startsWith(`${CLEANED}, ICD Workbench`)).toBe(true);
  }, SLOW);
});

/** What a dissector has to show, from the reference that the vectors come from. */
function check(codec: Codec, shown: Shown, { frame, data }: Sent, exact: boolean) {
  const want = decodeModel(frame, data, DEFAULT_CODEC);
  const at = `icd_${busNamespace(codec.wire.bus)}_${frame.name}`.toLowerCase();
  const id = `${frame.name} ${data.join(' ')}`;
  expect(shown[`${at}.codec-status`], id).toBe(want.status);
  expect(shown[`${at}.codec-field`], id).toBe(want.field === undefined ? undefined : frame.fields[want.field].name);
  expect(`${at}.wrong-length` in shown, id).toBe(want.status === 'LENGTH');
  expect(`${at}.wrong-value` in shown, id).toBe(want.field !== undefined);
  if (want.status === 'LENGTH') { expect(Object.keys(shown).filter((k) => /\.(raw|state)$/.test(k)), id).toEqual([]); return; }
  const wire = data.reduce((n, b, i) => n | (BigInt(b) << BigInt(8 * i)), 0n);
  frame.fields.forEach((x, i) => {
    const bits = x.bits.reduce((n, p, k) => n | (((wire >> BigInt(p)) & 1n) << BigInt(k)), 0n);
    const [value, raw, state] = ['', '.raw', '.state'].map((end) => shown[`${at}.${x.name}${end}`]);
    if (x.raw.kind !== 'float') expect(raw, id).toBe(String(x.raw.kind === 'signed' ? BigInt.asIntN(x.bits.length, bits) : bits));
    if (i === want.field) { expect([state, value], id).toEqual([want.status, undefined]); return; }
    if (!want.values) return;
    const v = want.values[x.name];
    if (want.values[`${x.name}_valid`] === false) { expect([value, state], id).toEqual([undefined, x.invalid.some((n) => String(n) === raw) ? 'invalid' : 'reserved']); return; }
    expect(state, id).toBe('valid');
    // tshark prints 6 digits of a float and 15 of a double. The largest double is then more than a number can hold, so the exponent is lowered.
    const lower = (t: string) => Number(t.replace(/e\+308$/, 'e+300'));
    if (typeof v === 'number') expect(exact ? Number(value) === v : Math.abs(lower(value) - lower(String(v))) <= (x.value.type === 'float' ? 1e-5 : 1e-14) * Math.abs(lower(String(v))), `${id}: ${x.name} is ${value} and not ${v}`).toBe(true);
    else expect(value, id).toBe(typeof v === 'boolean' ? String(Number(v)) : String(v));
  });
}
const dissected: [string, () => Project, string][] = [['every kind of field', kinds, 'CAN-T'], ['frames of cantools', cantoolsDesign, 'CANFD-1'], ['random layouts', () => randomDesign(11, 15), 'CANFD-X']];
const sentOf = (codec: Codec): Sent[] => codec.wire.frames.flatMap((frame) => [...vectorsOf(frame, DEFAULT_CODEC), ...randomVectors(frame, DEFAULT_CODEC, 60)].flatMap((v) => (v.data ? [{ frame, data: v.data }] : [])));

describe(`Wireshark dissector, in a stand-in for Wireshark${lua ? '' : ' (skipped: there is no Lua 5.3 or later here)'}`, () => {
  for (const [title, make, bus] of dissected) it.skipIf(!lua)(`shows what the C code decodes: ${title}`, () => {
    const codec = ws(make(), bus);
    expect(codec.ready).toBe(true);
    const sent = sentOf(codec);
    const shown = dissectWithLua(codec, sent);
    expect(shown).toHaveLength(sent.length);
    shown.forEach((x, i) => check(codec, x, sent[i], true));
  }, SLOW);
  it.skipIf(!lua)('shows the values worked out by hand and those of cantools', () => {
    const [a, b] = [ws(kinds(), 'CAN-T'), ws(cantoolsDesign(), 'CANFD-1')];
    const at = (c: Codec, name: string) => c.wire.frames.find((f) => f.name === name)!;
    const intel = dissectWithLua(a, [{ frame: at(a, 'Intel'), data: handFrames.Intel[0].data! }])[0];
    expect(intel).toMatchObject({ 'icd_can_t_intel.speed': '1', 'icd_can_t_intel.speed.raw': '10', 'icd_can_t_intel.temp': '0', 'icd_can_t_intel.lamp': '5', 'icd_can_t_intel.steps': '25', 'icd_can_t_intel.counter': '9' });
    let seen = 0;
    for (const name of ['IntelMix', 'MotorolaMix', 'IntelLong']) for (const v of cantoolsVectors(name)) {
      const shown = dissectWithLua(b, [{ frame: at(b, name), data: v.data! }])[0];
      for (const [k, x] of Object.entries(v.values!)) { seen++; expect(Number(shown[`icd_canfd_1_${name.toLowerCase()}.${k}`]), `${v.name} ${k}`).toBe(Number(x)); }
    }
    expect(seen).toBe(52);
  }, SLOW);
  it.skipIf(!lua)('keeps unsigned values of 64 bits apart from ranges and reserved counts', () => {
    const c = ws(one([{ name: 'x', start: 0, len: 64, code: { value: 'u64', raw: 'u64', reserved: [{ from: 0, to: 20 }] }, signal: { type: 'uint', min: 21, max: 1000 } }]), 'CAN-T');
    expect(c.ready).toBe(true);
    const sent = [[5, 0], [21, 0], [1000, 0], [233, 3], [5, 128], [255, 255]].map(([a, h]) => ({ frame: c.wire.frames[0], data: [a, a === 1000 ? 3 : h === 3 ? 3 : 0, 0, 0, 0, 0, 0, h === 3 ? 0 : h].map((b) => b & 255) }));
    dissectWithLua(c, sent).forEach((x, i) => check(c, x, sent[i], true));
  }, SLOW);
  it.skipIf(!lua)('says how many bytes there are and how many there should be', () => {
    const c = ws(kinds(), 'CAN-T');
    const frame = c.wire.frames[0];
    const said = dissectWithLua(c, [...[0, 7, 9].map((n) => ({ frame, data: Array(n).fill(0) })), { frame, data: Array(8).fill(0), kept: 3 }]).map((x) => x['icd_can_t_intel.wrong-length']);
    expect(said).toEqual([...[0, 7, 9].map((n) => `${n} bytes were sent, but the design has 8. Nothing is decoded.`), 'The capture holds only 3 of 8 bytes. Nothing is decoded.']);
  }, SLOW);
  it('refuses a bus and frames that a capture does not tell apart', () => {
    expect(why(ws(words(), 'A429-T'))).toMatch(/^Dissectors are made for CAN and CAN FD\. A429-T is ARINC 429/);
    const two = (a: string, b: string, names = ['A', 'B']) => ws(design({ name: 'CAN-T', protocol: 'CAN' }, [{ name: names[0], address: a, bytes: 8, fields: [u8] }, { name: names[1], address: b, bytes: 8, fields: [{ ...u8, name: 'y' }] }]), 'CAN-T');
    expect(why(two('0x10', '0x010'))).toMatch(/ID 0x10 is also used by B/);
    for (const id of ['', 'soon', '0x800']) expect(why(two(id, '2'))).toMatch(/[Ff]rame ID/);
    expect(why(two('1', '2', ['Air', 'AIR']))).toMatch(/already declared by PHY-Air/);
    expect(two('1', '2').ready).toBe(true);
  });
  it.skipIf(!lua)('does not load when a frame is missing', () => {
    const c = ws(incomplete(), 'CAN-T');
    expect(c.ready).toBe(false);
    expect(() => dissectWithLua(c, [])).toThrow(/incomplete and not for integration/);
  });
});

describe(`Wireshark dissector, in tshark${tshark ? '' : ' (skipped: there is no tshark 4.4 or later here)'}`, () => {
  for (const [title, make, bus] of dissected) it.skipIf(!tshark)(`shows what the C code decodes, from a capture: ${title}`, () => {
    const codec = ws(make(), bus);
    const sent = sentOf(codec);
    const shown = dissectWithTshark(codec, sent);
    expect(shown).toHaveLength(sent.length);
    shown.forEach((x, i) => check(codec, x, sent[i], false));
  }, SLOW);
  it.skipIf(!tshark)('says what is wrong with the length, also without any bytes and where the capture cut the frame', () => {
    const c = ws(kinds(), 'CAN-T');
    const frame = c.wire.frames[0];
    const said = dissectWithTshark(c, [...[0, 7, 9].map((n) => ({ frame, data: Array(n).fill(0) })), { frame, data: Array(8).fill(0), kept: 3 }]);
    expect(said.map((x) => x['icd_can_t_intel.codec-status'])).toEqual(['LENGTH', 'LENGTH', 'LENGTH', 'LENGTH']);
    [...[0, 7, 9].map((n) => `${n} bytes were sent, but the design has 8. Nothing is decoded.`), 'The capture holds only 3 of 8 bytes. Nothing is decoded.'].forEach((text, i) => expect(said[i]['_ws.expert.message']).toContain(text));
  }, SLOW);
  it.skipIf(!tshark)('keeps text of the design as text', () => {
    const c = filesFor(hostile(), 'CAN-T', 'wireshark', DEFAULT_CODEC, HOSTILE);
    const [said] = dissectWithTshark(c, [{ frame: c.wire.frames[0], data: handFrames.Intel[0].data! }]);
    expect(said).toMatchObject({ 'icd_can_t_intel.codec-status': 'OK', 'icd_can_t_intel.speed': '1', 'icd_can_t_intel.design-source': expect.stringContaining('# coding: utf-7 print(') });
  }, SLOW);
  it('is given a capture as the format says', () => {
    const frame = ws(cantoolsDesign(), 'CANFD-1').wire.frames[0];
    // Header with link type 227; time and sizes; ID with the bit for 29 bits, length, the flag for FD, and the data.
    expect(capture([{ frame, data: [1, 2] }]).toString('hex')).toBe('d4c3b2a1020004000000000000000000ffff0000e3000000' + '00000000000000000a0000000a000000' + '80000100' + '02040000' + '0102');
  });
});

/* Issue #164: each LRU has a frame of its own, although the definition is one. */
describe('one definition from several LRUs', () => {
  const ADCS = ['L', 'C', 'R'];
  // 250 kt, 10000 ft and valid, with the counter at 5: 4000 and 12000 counts. ADC-C has 8000 counts for the first, and the two in each other's place.
  const usual = [0xa0, 0x0f, 0xe0, 0x2e, 0, 0, 0x10, 0x50];
  const own = [0xe0, 0x2e, 0x40, 0x1f, 0, 0, 0x10, 0x50];

  it.each(['c', 'python', 'wireshark'] as const)('has a name, a title, an ID and values for each: %s', (language) => {
    const c = filesFor(oneDiffers(), 'CAN-A', language, DEFAULT_CODEC, 'test');
    expect(reasons(c)).toBe('');
    expect(c.ready).toBe(true);
    expect(c.wire.frames.map((f) => [f.name, f.title, f.address, f.rateHz, f.fields[0].scale])).toEqual([
      ['AirData_Status_ADC_L', 'AirData_Status from ADC-L', 0x18f, 50, 0.0625], ['AirData_Status_ADC_C', 'AirData_Status from ADC-C', 0x190, 20, 0.03125], ['AirData_Status_ADC_R', 'AirData_Status from ADC-R', 0x191, 50, 0.0625],
    ]);
  });
  it.each(['python', 'wireshark'] as const)('leaves out those that share an ID on one bus, and says whose they are: %s', (language) => {
    const c = filesFor(onOneBus(['0x18F', '0x18F', '0x191']), 'CAN-A', language, DEFAULT_CODEC, 'test');
    expect(c.ready).toBe(false);
    expect(c.wire.refused.map((r) => r.title)).toEqual(['AirData_Status from ADC-L', 'AirData_Status from ADC-C']);
    expect(c.wire.frames.map((f) => f.name)).toEqual(['AirData_Status_ADC_R']);
    expect(c.files[0].text).toContain('AirData_Status from ADC-C (');
  });
  it.each(['python', 'wireshark'] as const)('has the same ID on three buses in three files, each with the name of its LRU: %s', (language) => {
    const p = onThreeBuses();
    const made = p.buses.map((b) => filesFor(p, b.name, language, DEFAULT_CODEC, 'test'));
    expect(made.map((c) => c.ready)).toEqual([true, true, true]);
    expect(made.map((c) => c.wire.frames.map((f) => [f.name, f.address]))).toEqual(ADCS.map((x) => [[`AirData_Status_ADC_${x}`, 0x18f]]));
    expect(new Set(made.map((c) => c.files[0].name)).size).toBe(3);
  });
  it.skipIf(!python)('encodes and decodes for each in Python', () => {
    const said = (c: Codec, data: number[][]) => runPython(c, `
for (name, f), data in zip(c.FRAMES.items(), ${JSON.stringify(data)}):
    eng = getattr(c, name + "_decode")(bytes(data))
    print(name, f.title, type(eng) is getattr(c, name + "_eng"), eng.calibrated_airspeed, eng.baro_altitude, list(getattr(c, name + "_encode")(eng)) == data)
`).trim().split('\n');
    const line = (x: string) => `AirData_Status_ADC_${x} AirData_Status from ADC-${x} True 250.0 10000.0 True`;
    expect(said(py(oneDiffers(), 'CAN-A'), [usual, own, usual])).toEqual(ADCS.map(line));
    const p = onThreeBuses();
    expect(p.buses.flatMap((b) => said(py(p, b.name), [usual]))).toEqual(ADCS.map(line));
    expect(runVectors(py(oneDiffers(), 'CAN-A'), codecFor(oneDiffers(), 'CAN-A', DEFAULT_CODEC, 'test').files[2].text)).toMatch(ok);
  }, SLOW);
  for (const [tool, there, dissect] of [['a stand-in for Wireshark', lua, dissectWithLua], ['tshark', tshark, dissectWithTshark]] as const) it.skipIf(!there)(`is shown under the name of each in ${tool}`, () => {
    const shown = (c: Codec, data: number[][]) => dissect(c, c.wire.frames.map((frame, i) => ({ frame, data: data[i] }))).map((x) => Object.fromEntries(Object.entries(x).filter(([k]) => /airspeed$|altitude$|status$/.test(k)).map(([k, v]) => [k, v === 'OK' ? v : Number(v)])));
    const line = (bus: string, x: string) => { const at = `icd_can_${bus}_airdata_status_adc_${x}`.toLowerCase(); return { [`${at}.calibrated_airspeed`]: 250, [`${at}.baro_altitude`]: 10000, [`${at}.codec-status`]: 'OK' }; };
    expect(shown(ws(oneDiffers(), 'CAN-A'), [usual, own, usual])).toEqual(ADCS.map((x) => line('A', x)));
    const p = onThreeBuses();
    expect(p.buses.flatMap((b) => shown(ws(p, b.name), [usual]))).toEqual(['A', 'B', 'C'].map((b, i) => line(b, ADCS[i])));
  }, SLOW);
  it('changes nothing for the others when one LRU sets a value', () => {
    const frames = (p: Project) => ws(p, 'CAN-A').wire.frames;
    const [before, after] = [frames(onOneBus()), frames(setHere(onOneBus(), 1, 'rate', { rateHz: 20 }))];
    expect(after).toEqual(before.map((f, i) => (i === 1 ? { ...f, rateHz: 20 } : f)));
  });
});

it('the files are the same to the byte each time, and name source and version', () => {
  for (const [language, name, version] of [['python', 'icd_can_t_codec.py', 'Python codec 1'], ['wireshark', 'icd_can_t_wireshark.lua', 'Wireshark dissector 1']] as const) {
    const make = () => filesFor(kinds(), 'CAN-T', language, DEFAULT_CODEC, 'baseline B, checksum 1234').files;
    expect(make()).toEqual(make());
    expect(make().map((f) => f.name)).toEqual([name]);
    for (const x of ['baseline B, checksum 1234', 'ICD Workbench', version]) expect(make()[0].text).toContain(x);
  }
});
