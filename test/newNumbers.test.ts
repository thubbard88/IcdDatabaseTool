import { describe, expect, it, vi } from 'vitest';
import { addDevice } from '../src/webview/lib/deviceEdit';
import { signalRequirements } from '../src/webview/lib/requirements';
import { draftId, nextId, usedIds } from '../src/webview/lib/usedIds';
import { sampleProject } from '../src/webview/model/sample';

const { cryptoRandom, numbers } = await vi.importActual<typeof import('../src/webview/lib/newNumbers')>('../src/webview/lib/newNumbers');
const none = new Set<string>();

describe('the number of a new record', () => {
  it('has six digits and no leading zero, whatever the source gives', () => {
    for (const n of [0, 1, 4711, 899_999]) expect(numbers(() => n).source('X-', none)()).toMatch(/^X-[1-9]\d{5}$/);
    const next = numbers(cryptoRandom).source('X-', none);
    const drawn = Array.from({ length: 2000 }, next);
    expect(drawn.every((id) => /^X-[1-9]\d{5}$/.test(id))).toBe(true);
    expect(new Set(drawn).size).toBe(2000);
  });
  it('is never one that is taken, and ends when there are none left', () => {
    const all = Array.from({ length: 900_000 }, (_, i) => `X-${100_000 + i}`);
    const free = all[543_210];
    expect(numbers(() => 543_211).source('X-', new Set(all.filter((x) => x !== free)))()).toBe(free);
    expect(numbers().source('X-', new Set(all))).toThrow(/no free numbers/);
  });
  it('is the same for everyone who asks until a record has it', () => {
    const from = numbers(cryptoRandom);
    const p = sampleProject();
    const id = nextId(p, 'signals', from);
    expect(nextId(p, 'signals', from)).toBe(id);
    const q = { ...p, signals: [...p.signals, { ...p.signals[0], id, name: 'New' }] };
    expect(nextId(q, 'signals', from)).not.toBe(id);
    expect(nextId(p, 'signals', from)).toBe(id);
  });
  it('is not offered again once a record has it, whatever project asks', () => {
    const from = numbers(cryptoRandom);
    const [used, shown] = [from.source('X-', none)(), from.source('Y-', none)()];
    from.use(() => new Set([used, 'X-123']));
    expect(from.source('X-', none)()).not.toBe(used);
    expect(from.source('Y-', none)()).toBe(shown);
    expect(from.offered(none)['X-']).not.toContain(used);
  });
  it('does not take longer for each one the more there are', () => {
    const took = (n: number) => { const next = numbers(cryptoRandom).source('X-', none); const from = performance.now(); for (let i = 0; i < n; i++) next(); return performance.now() - from; };
    took(1000);
    // 900 times as long when each looks through all before it.
    expect(took(30_000)).toBeLessThan(200 * Math.max(took(1000), 1));
  });
  it('that a draft has written down is offered to nobody else', () => {
    const from = numbers(() => 0);
    const p = sampleProject();
    expect([draftId(p, 'messages', from), draftId(p, 'messages', from), nextId(p, 'messages', from)]).toEqual(['ICD-MSG-100000', 'ICD-MSG-100001', 'ICD-MSG-100002']);
  });
  it('shown before a reload is the one given after it, and nothing else is taken from what was kept', () => {
    const [before, after] = [numbers(cryptoRandom), numbers(cryptoRandom)];
    const id = before.source('X-', none)();
    after.offer(JSON.parse(JSON.stringify(before.offered(none))));
    after.offer({ 'Y-': ['Y-0001', 'Z-123456', 7], 'W-': 'W-123456' });
    after.offer(null);
    expect(after.source('X-', none)()).toBe(id);
    expect(after.source('Y-', none)()).toMatch(/^Y-[1-9]\d{5}$/);
    expect(before.offered(new Set([id]))).toEqual({});
  });
  it('leaves the IDs that are there as they are', () => {
    const p = sampleProject();
    const q = addDevice(p, 'NEW', 'New');
    for (const id of usedIds(p)) expect(usedIds(q)).toContain(id);
    expect(q.devices.at(-1)!.uid).toMatch(/^ICD-DEV-\d{6}$/);
  });
});

it('a message added later does not change the numbers of the requirements there are, whatever number it drew', () => {
  const p = sampleProject();
  const signal = p.signals[0].id;
  const carry = (q: typeof p, id: string) => ({ ...q, messages: [...q.messages, { ...q.messages.find((m) => m.signalIds.includes(signal))!, id, name: `Copy ${id}` }] });
  const ids = (q: typeof p) => new Map(signalRequirements(q, signal).map((r) => [`${r.level} ${r.allocatedTo} ${r.text}`, r.id]));
  const one = carry(p, 'ICD-MSG-900000');
  const two = carry(one, 'ICD-MSG-100007');
  for (const [a, b] of [[p, one], [one, two]]) for (const [text, id] of ids(a)) if (ids(b).has(text)) expect(ids(b).get(text)).toBe(id);
  const provisions = (q: typeof p, name: string) => signalRequirements(q, signal).filter((r) => r.level === 'HLR' && r.text.includes(name)).map((r) => r.id);
  expect(provisions(two, 'Copy ICD-MSG-900000').length).toBeGreaterThan(0);
  expect(provisions(two, 'Copy ICD-MSG-900000')).toEqual(expect.arrayContaining(provisions(one, 'Copy ICD-MSG-900000')));
});
