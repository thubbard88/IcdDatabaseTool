// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readTrace } from './trace';

const HEAD = 'dt 0.01\nin a:boolean x:float32 v:boolean[3]\nout y:float64 w:int32[2]\n';

describe('the reader of traces', () => {
  it('reads comments, ports, lists, NaN and infinity', () => {
    const t = readTrace(`# first\n${HEAD}\n1 3.5 [1,0,1] | nan [1,-2]\n0 -inf [0,0,0] | 1e3 [0,0]\n`);
    expect(t).toEqual({
      dt: 0.01,
      in: [{ name: 'a', type: 'boolean' }, { name: 'x', type: 'float32' }, { name: 'v', type: 'boolean', length: 3 }],
      out: [{ name: 'y', type: 'float64' }, { name: 'w', type: 'int32', length: 2 }],
      rows: [
        { line: 6, inputs: { a: true, x: 3.5, v: [true, false, true] }, outputs: { y: NaN, w: [1, -2] } },
        { line: 7, inputs: { a: false, x: -Infinity, v: [false, false, false] }, outputs: { y: 1000, w: [0, 0] } },
      ],
    });
  });

  it('reads whole numbers of 64 bits exactly', () => {
    const head = 'dt 1\nin a:uint64\nout y:int64\n';
    expect(readTrace(`${head}18446744073709551615 | -9007199254740993`).rows[0]).toMatchObject({ inputs: { a: 18446744073709551615n }, outputs: { y: -9007199254740993n } });
    expect(() => readTrace(`${head}1.5 | 0`)).toThrow(/a has to be a whole number/);
  });

  it('reads a block without in ports', () => {
    expect(readTrace('dt 1\nin\nout y:boolean\n| 1').rows).toEqual([{ line: 4, inputs: {}, outputs: { y: true } }]);
  });

  it('lets others read a value in their own way, and refuses what they cannot read', () => {
    const whole = (type: string, text: string) => (type === 'int64' && /^-?\d+$/.test(text) ? BigInt(text) : undefined);
    expect(readTrace('dt 1\nin a:int64[2]\nout y:int64\n[1,2] | 9007199254740993', whole).rows[0]).toMatchObject({ inputs: { a: [1n, 2n] }, outputs: { y: 9007199254740993n } });
    expect(() => readTrace('dt 1\nin a:int64\nout y:int64\n1.5 | 1', whole)).toThrow(/Line 4 .*a has to be a whole number/);
  });

  it.each(['0x10', '1e400', 'Infinity', 'NaN', '1.2.3', '+5', '1_0', '5.'])('a number that is not written as a decimal number, or is too large, is refused: %s', (text) => {
    expect(() => readTrace(`dt 1\nin a:float64\nout y:float64\n${text} | 1`)).toThrow('Line 4 of the trace: a has to be a number');
  });

  it.each([
    [`${HEAD}1 3.5 [1,0,1] nan [1,2]`, /Line 4 .*one "\|"/],
    [`${HEAD}1 3.5 | 1 [1,2]`, /2 values for 3 ports/],
    [`${HEAD}2 3.5 [1,0,1] | 1 [1,2]`, /a is a boolean/],
    [`${HEAD}1 x [1,0,1] | 1 [1,2]`, /x has to be a number/],
    [`${HEAD}1 1 [1,0] | 1 [1,2]`, /v needs 3 values, not 2/],
    [`${HEAD}1 1 1 | 1 [1,2]`, /v has to be a list/],
    [`${HEAD}dt 1`, /a second dt/],
    ['dt 0', /dt needs one number/],
    ['in a', /not <name>:<type>/],
    ['1 | 1', /before the rows/],
    ['dt 1', /needs dt, in and out/],
  ])('refuses a damaged trace %#', (text, why) => { expect(() => readTrace(text)).toThrow(why); });
});
