import { describe, expect, it } from 'vitest';
import { readDiscrete } from '../src/webview/lib/discretes';

const base = { trueLabel: 'Healthy', falseLabel: 'Not healthy' };

describe('readDiscrete', () => {
  it('active ground, open when unpowered: only the short is unsafe', () => {
    const r = readDiscrete({ ...base, activeState: 'Ground', unpoweredSource: 'Open' }, 'FCC-A');
    expect(r.map((x) => x.wire)).toEqual(['Ground', 'Open', 'Open', 'Open', 'Ground']);
    expect(r.map((x) => x.label)).toEqual(['Healthy', 'Not healthy', 'Not healthy', 'Not healthy', 'Healthy']);
    expect(r.map((x) => x.safe)).toEqual([true, true, true, true, false]);
    expect(r[3].verdict).toBe('Yes, same as a failure');
    expect(r[4].verdict).toBe('No, needs another check');
  });
  it('active open: break and unpowered-open read as active', () => {
    const r = readDiscrete({ ...base, activeState: 'Open', unpoweredSource: 'Open' }, 'A');
    expect(r.map((x) => x.safe)).toEqual([true, true, false, false, true]);
  });
});
