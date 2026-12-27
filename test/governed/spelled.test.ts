// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sampleProject } from '../../src/webview/model/sample';
import { hasReal } from '../postgresServer';
import { setting, type Setting } from './setting';

/** The server takes a number as the program writes it, since the sum of a design is over its text. */
const ENGINES: [string, boolean][] = [['the embedded engine', true], ...(hasReal ? [['a real server', false] as [string, boolean]] : [])];

describe.each(ENGINES)('how a number is written, on %s', (_, inside) => {
  let s: Setting;
  const odd = async (text: string) => (await s.server.sql('select icd_governed.misspelled($1) as x', [text]))[0].x as string | null;
  beforeAll(async () => { s = await setting({ embedded: inside }); }, 60_000);
  afterAll(() => s?.stop());

  it('is taken in each way that the program has', async () => {
    // Of every size, by the bits of the number, from numbers that are the same in each run.
    let seed = 1;
    const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0);
    const bits = new DataView(new ArrayBuffer(8));
    const any = Array.from({ length: 40_000 }, () => { bits.setUint32(0, next()); bits.setUint32(4, next()); return bits.getFloat64(0); }).filter(Number.isFinite);
    const plain = Array.from({ length: 10_000 }, (_x, i) => (next() / 2 ** 32) * 10 ** (i % 30 - 9));
    const edges = [0, 1, -1, 100, 0.1, -0.5, 1e-6, 1e-7, 1.5e-7, 123e-20, 1e20, 1e21, 1e22, 1e23, 2 ** 53, 5e-324, 2.2250738585072014e-308, Number.MAX_VALUE, 1 / 3, 1e15, 1e16, 123456789012345680000];
    const powers = Array.from({ length: 2098 }, (_x, i) => 2 ** (i - 1074));
    const tens = Array.from({ length: 616 }, (_x, i) => Number(`1e${i - 307}`));
    for (const all of [edges, plain, powers, tens, any]) expect(await odd(JSON.stringify(all))).toBeNull();
  }, 60_000);

  it('is not taken in another one, and what stands between quotes is none', async () => {
    for (const x of ['2.0', '-0', '0.0', '1e5', '1E21', '1e21', '1.0e+21', '0.0000001', '1e-07', '10.50', '0.1000000000000000055', '1e-400', '9007199254740993', '100000000000000000000000']) expect([x, await odd(`{"a":[1,${x}]}`)]).toEqual([x, x]);
    for (const x of ['2.0', 'say \\"2.0\\", or 1e5', '\\\\', ': 2.0, [2.0']) expect([x, await odd(`{"${x}":"${x}","b":2}`)]).toEqual([x, null]);
  });

  it('is found beside others that are written as the program does, and beside one between quotes', async () => {
    for (const [text, bad] of [['[2.0,3.0]', '2.0'], ['[ 1e-7 , 0.30000000000000004,\n 3.0 ]', '3.0'], ['{"a":"b, 1e5, c","d":[1e-7,1e+21,100]}', null], ['{"a":"b, 2.0, c","d":2.0}', '2.0'], ['{"a":": 1e5,","b":7.0}', '7.0'], ['7.0', '7.0'], ['{"a":0.00000012}', '0.00000012'], ['{"a":0.0000012}', null], ['{"a":1000000000000000000000}', '1000000000000000000000']] as const) expect([text, await odd(text)]).toEqual([text, bad]);
  });

  it('is so in the sample project', async () => {
    const t = performance.now();
    expect(await odd(JSON.stringify(sampleProject().committed))).toBeNull();
    expect(performance.now() - t).toBeLessThan(5_000);
  });
});
