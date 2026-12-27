// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { reportOn } from '../src/checker/report';
import type { Reading } from '../src/checker/server';
import { usableName } from '../src/core/codeNames';
import { readLimit } from '../src/core/discreteLevels';
import { parseRates } from '../src/core/interfaces';
import { shortNames } from '../src/core/overview';
import { isNotSet } from '../src/core/protocols/custom';
import { parseSlotAddress } from '../src/core/protocols/flexray';
import { parseBitRate, parsePercent, quantity } from '../src/core/protocols/read';
import { presetPolicy } from '../src/core/releasePolicy';
import { withoutNote } from '../src/core/requirements';
import { parseRichText } from '../src/core/richText';
import { isPlaceholder } from '../src/core/stored/migrate';
import { fromPlain } from './present';
import { releasable } from './releaseFixture';

/* Issue #405: what reads a stored text takes a time that goes with its length. With the square of the length, each of these would take many seconds. */

const N = 200_000;
const row = (c: string) => c.repeat(N);
const quick = <T,>(work: () => T): T => { const t = performance.now(); const x = work(); expect(performance.now() - t).toBeLessThan(2_000); return x; };

describe('a very long text', () => {
  it.each<[string, () => unknown, unknown]>([
    ['a speed', () => parseBitRate(`${row('1')}x`), Infinity], ['a speed of spaces', () => parseBitRate(`1${row(' ')}x`), 1],
    ['a share', () => parsePercent(`5${row(' ')}x`), undefined], ['a size', () => quantity(`${row('1')}x\nx`, /^x$/), undefined], ['a size and spaces', () => quantity(`1${row(' ')}x\nx`, /^x$/), undefined],
    ['a limit', () => readLimit('Debounce', `${row('1')}a b`), undefined], ['a slot', () => parseSlotAddress(`1,1/1,${row(' ')}A\nB`), undefined], ['a channel', () => parseSlotAddress(`1,1/1,A${row(' ')}x`), undefined],
    ['nothing set', () => isNotSet(`${row(' ')}x`), false], ['a placeholder', () => isPlaceholder(`${row(' ')}x`), false], ['the rates', () => parseRates(`a${row(' ')}x`), undefined],
    ['a name in code', () => usableName(`a${row('_')}b`)!.length, N + 2], ['names in a row', () => shortNames([`${row('1')}x`]).length, 1],
    ['a method', () => withoutNote(`a${row('(')}b`).length, N + 2], ['a paragraph', () => parseRichText(`a${row(' ')}b`).length, 1],
  ])('is read once: %s', (_, work, is) => { expect(quick(work)).toEqual(is); });

  it('says the same as before where a text is short', () => {
    expect([parseBitRate('100BASE-TX'), parseBitRate('High, 100 kbit/s'), parsePercent(' 50 % '), parsePercent('50%'), quantity('8 bits', /^bits$/), quantity('8\nbits', /^bits$/)]).toEqual([100e6, 100e3, 50, 50, 8, 8]);
    expect([readLimit('Debounce', '< 5 ms'), readLimit('Debounce', '5ms'), readLimit('Debounce', '5'), withoutNote('hold (assumed)'), withoutNote('hold (a) b')]).toEqual([0.005, 0.005, undefined, 'hold', 'hold (a) b']);
    expect(parseSlotAddress('12, 3/8, A and B')).toEqual({ slot: 12, base: 3, repetition: 8, channels: ['A', 'B'] });
  });

  it('in a setting or a name does not hold up the report of the checker', () => {
    const me = { version: '0.0.1', sha256: 'c'.repeat(64) };
    const design = fromPlain(releasable()).committed!;
    const report = (over: object) => reportOn({ project: 1, commit: 1, policyNumber: 1, decisions: 1, revision: 'r1', design: { ...design, ...over }, dispositions: [], policy: { ...presetPolicy('controlled', 1), recheck: me }, approvals: ['A'], selfApproval: false } as Reading, me);
    for (const text of [`${row('1')}x`, `1${row(' ')}x`, `${row('{')}x`]) {
      quick(() => report({ buses: design.buses.map((b) => ({ ...b, settings: b.settings.map(([label]) => [label, text]) })) }));
      quick(() => report({ devices: design.devices.map((d, i) => (i ? d : { ...d, name: text })) }));
      quick(() => report({ signals: design.signals.map((x, i) => (i ? x : { ...x, replaces: text })) }));
    }
  });
});
