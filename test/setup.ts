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
interface Shown { records?: unknown; devices: { ports: { id?: string }[] }[]; mappings: { subscriptionId?: string }[] }
const isDesign = (x: unknown): x is Shown => typeof x === 'object' && x !== null && ['signals', 'realizations', 'roles', 'devices', 'mappings'].every((k) => k in x);
const without = (x: object, ...keys: string[]) => Object.fromEntries(Object.entries(x).filter(([k, v]) => v !== undefined && !keys.includes(k)));
/** With only what the other side has as well. The keys in order, as a list, so that this is not asked again about what it gives. */
function comparable(d: Shown, other: Shown) {
  const numbered = (x: Shown) => x.devices.every((v) => v.ports.every((p) => p.id !== undefined));
  const mapped = (x: Shown) => x.mappings.every((m) => m.subscriptionId !== undefined);
  const next = {
    ...(d.records && !other.records ? without(d, 'records') : without(d)),
    ...(numbered(d) && !numbered(other) ? { devices: d.devices.map((x) => ({ ...x, ports: x.ports.map((p) => without(p, 'id')) })) } : {}),
    ...(mapped(d) && !mapped(other) ? { mappings: d.mappings.map((m) => without(m, 'subscriptionId')) } : {}),
  };
  return Object.entries(next).sort(([x], [y]) => (x < y ? -1 : 1));
}
expect.addEqualityTesters([function (this: { equals(a: unknown, b: unknown, testers?: unknown[]): boolean }, a: unknown, b: unknown, testers: unknown[]) {
  if (!isDesign(a) || !isDesign(b)) return undefined;
  return this.equals(comparable(a, b), comparable(b, a), testers);
}]);
