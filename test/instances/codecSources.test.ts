import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { named } from '../../src/storage/names';
import { withDesign } from '../../src/storage/records';
import { DEFAULT_CODEC } from '../../src/webview/lib/codec/cCodec';
import { codecFor, workingSource } from '../../src/webview/lib/codec/codecFiles';
import { setFrameFor } from '../../src/webview/lib/frameReach';
import { sampleProject } from '../../src/webview/model/sample';
import { build, cleanup, compilers, runner } from '../codec/compile';
import { copy, threeAdcs } from './fixtures';

afterAll(() => { const dir = cleanup(); if (dir) rmSync(dir, { recursive: true, force: true }); });

/** Three LRUs that send one definition on one bus. */
function project(ids = ['0x18F', '0x190', '0x191']) {
  const s = threeAdcs({ shared: true, released: false });
  const d = copy(s.d);
  for (const f of d.definitions[0].revisions[0].encodings.flatMap((e) => e.frames)) Object.assign(f.layout!, { byteOrder: 'little', bitNumbering: 'lsb0' });
  let p = named(withDesign(sampleProject(), d));
  s.messages.forEach((id, i) => { if (ids[i] !== '0x18F') p = setFrameFor(p, p.realizations.find((r) => r.messageId === id)!.frames[0].id, 'address', true, { address: ids[i] }); });
  return p;
}

describe('the wire codec of one definition from three LRUs', () => {
  it('has types, functions and an ID for each of them', () => {
    const p = project();
    const c = codecFor(p, p.buses[0].name, DEFAULT_CODEC, 'test');
    expect(c.wire.refused).toEqual([]);
    expect(c.ready).toBe(true);
    expect(c.wire.frames.map((f) => [f.name, f.title, f.address])).toEqual([
      ['AirData_Status_ADC_L', 'AirData_Status from ADC-L', 0x18f], ['AirData_Status_ADC_C', 'AirData_Status from ADC-C', 0x190], ['AirData_Status_ADC_R', 'AirData_Status from ADC-R', 0x191],
    ]);
    const header = c.files[0].text;
    for (const x of ['L', 'C', 'R']) for (const end of ['raw_t', 'eng_t', 'encode', 'decode']) expect(header).toContain(`AirData_Status_ADC_${x}_${end}`);
  });
  it.skipIf(!compilers.length)('compiles, and encodes and decodes for each', () => {
    const p = project();
    const c = codecFor(p, p.buses[0].name, DEFAULT_CODEC, 'test');
    for (const said of build(c, runner(c, DEFAULT_CODEC))) expect(said).toMatch(/^\d+ checked, 0 wrong\n$/);
  }, 180_000);
  it('says of which LRU a frame is left out', () => {
    const p = project(['0x18F', '0x18F', '0x191']);
    expect(codecFor(p, p.buses[0].name, DEFAULT_CODEC, 'test').wire.refused.map((r) => r.title)).toEqual(['AirData_Status from ADC-L', 'AirData_Status from ADC-C']);
  });
  it('is from another working copy when only the shared records differ', () => {
    const p = project();
    const d = copy(threeAdcs({ shared: true, released: false }).d);
    d.interfaces[0].revisions[0].label = '9';
    expect(workingSource(named(withDesign(p, d)))).not.toBe(workingSource(named(withDesign(p, threeAdcs({ shared: true, released: false }).d))));
  });
});
