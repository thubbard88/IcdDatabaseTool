import { expect } from 'vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Vitest runs without globals here, so Testing Library does not unmount on its own.
afterEach(() => {
  cleanup();
  if (typeof window !== 'undefined') window.location.hash = '';
});

// Numbers that are drawn at random count up from 100000 here, so that a test can name the one it gets.
vi.mock('../src/webview/lib/newNumbers', async (original) => {
  const m = await original<typeof import('../src/webview/lib/newNumbers')>();
  return { ...m, NUMBERS: m.numbers(() => 0) };
});

/**
 * Records, and the keys they give to ports and mappings, are worked out for a project that has none yet, such as one put
 * together by hand. So one with them and one without are the same project when all the rest is the same.
 */
interface Shown { records?: unknown; devices: { ports: object[] }[]; mappings: object[] }
const isDesign = (x: unknown): x is Shown => typeof x === 'object' && x !== null && ['signals', 'realizations', 'roles', 'devices', 'mappings'].every((k) => k in x);
const without = <T extends object>(x: T, key: string): T => { const { [key]: _gone, ...rest } = x as Record<string, unknown>; return rest as T; };
const withoutRecords = (d: Shown) => ({ ...without(d, 'records'), devices: d.devices.map((x) => ({ ...x, ports: x.ports.map((p) => without(p, 'id')) })), mappings: d.mappings.map((m) => without(m, 'subscriptionId')) });
expect.addEqualityTesters([function (this: { equals(a: unknown, b: unknown, testers?: unknown[]): boolean }, a: unknown, b: unknown, testers: unknown[]) {
  if (!isDesign(a) || !isDesign(b) || !!a.records === !!b.records) return undefined;
  return this.equals(sorted(withoutRecords(a)), sorted(withoutRecords(b)), testers);
}]);
const sorted = (d: object) => Object.entries(d).filter(([, v]) => v !== undefined).sort(([x], [y]) => (x < y ? -1 : 1));
