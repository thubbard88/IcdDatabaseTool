// @vitest-environment node
import { expect, it } from 'vitest';
import type { Project } from '../src/core/model/types';
import { runChecks } from '../src/core/checks';
import { Places, valueAt } from '../src/core/diff';
import { once } from '../src/core/once';
import { seenAlone } from '../src/core/seenAlone';
import { deliveriesOf } from '../src/core/shared';
import type { InstanceDesign } from '../src/core/instances/types';
import { withDesign } from '../src/core/stored/records';
import { dice, giver, type Dice } from './instances/fixtures';
import { projectOf } from './instances/project';
import { starts, step } from './instances/randomEdits';
import { portsProject } from './portsProject';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { exampleProject, sampleProject } from '../src/webview/model/sample';

/* Issue #357: what the checks keep from one version of a project to the next never gets old. */


/** The same value with one thing in it changed, taken out or put in twice. What is not on the way to it stays the same object. */
function changed(r: Dice, v: unknown, others: string[]): unknown {
  if (Array.isArray(v)) {
    const i = r.below(v.length);
    if (!v.length || r.chance(0.08)) return [...v.slice(0, i), ...v.slice(i + 1)];
    if (r.chance(0.05)) return [...v, v[i]];
    return v.map((x, k) => (k === i ? changed(r, x, others) : x));
  }
  if (typeof v === 'object' && v !== null) {
    const keys = Object.keys(v);
    if (!keys.length) return v;
    const key = r.pick(keys);
    if (r.chance(0.08)) return Object.fromEntries(Object.entries(v).filter(([k]) => k !== key));
    return { ...v, [key]: changed(r, (v as Record<string, unknown>)[key], others) };
  }
  if (typeof v === 'number') return r.pick([0, v / 2, v * 3, -1, 8]);
  if (typeof v === 'boolean') return !v;
  return r.chance(0.7) ? r.pick(others) : `${String(v)}x`;
}

const LISTS = ['signals', 'messages', 'realizations', 'roles', 'devices', 'buses', 'mappings', 'deviceTypes', 'discreteLinks', 'busTypes', 'signalBindings'] as const;
function edited(r: Dice, p: Project): Project {
  const key = r.pick(LISTS.filter((k) => p[k] !== undefined));
  const names = [...p.signals.map((x) => x.id), ...p.messages.map((x) => x.id), ...p.devices.map((x) => x.id), ...p.buses.map((x) => x.name), 'P', 'S', ''];
  return { ...p, [key]: changed(r, p[key], names) };
}
/** All that the checks and the delays say. A project may be too damaged for them, and then that is the answer. */
const said = (p: Project): string => {
  try {
    const { signals, unsent, paths, untimed } = deliveriesOf(p);
    return JSON.stringify([runChecks(p), signals.map((x) => [x.message.id, x.signal.id, x.receiver, x.state, x.reasons]), unsent, paths.map((x) => [x.frame.id, x.signal, x.busMs, x.results.map((y) => [y.receiver, y.knownMs])]), untimed]);
  } catch (e) { return String(e); }
};

interface Version { p: Project; d?: InstanceDesign }
/** Undo of one edit or several goes back to the very same objects. */
function compare(start: Version, next: (r: Dice, v: Version, n: number) => Version) {
  let whole = 0;
  for (const seed of [1, 2, 3]) {
    const r = dice(seed * 7919);
    let versions = [start];
    for (let n = 0; n < Number(process.env.EDITS ?? 25); n++) {
      if (versions.length > 1 && r.chance(0.35)) versions = versions.slice(0, -1 - r.below(Math.min(3, versions.length - 1)));
      else versions.push(next(r, versions.at(-1)!, n));
      const { p } = versions.at(-1)!;
      const fresh = said(structuredClone(p));
      expect(said(p) === fresh, `seed ${seed}, edit ${n}`).toBe(true);
      if (fresh.startsWith('[')) whole++;
      // Too damaged to say anything: back to where it did.
      else versions = [start];
    }
  }
  expect(whole).toBeGreaterThan(30);
}

/** Without what is stored of them, so that its lists may say anything. */
const loose = (p: Project): Project => ({ ...p, records: undefined });
it.each([['sample', sampleProject], ['example', exampleProject], ['redundant', redundantExample], ['ports', () => portsProject(sampleProject())]] as const)('says after many edits and Undo what it says of a project seen for the first time: %s', (_name, make) => {
  compare({ p: loose(make()) }, (r, { p }) => ({ p: edited(r, p) }));
});

it.each(starts)('and after many edits of the records: %s', (_name, make) => {
  const d = make(dice(5));
  const newId = giver();
  compare({ p: projectOf(d), d }, (r, v, n) => {
    const { design } = step(v.d!, r, newId, n).result;
    if (design && design !== v.d) return { p: withDesign(v.p, design), d: design };
    // What is beside the records, such as a description or a name.
    const signals = v.p.signals.map((s) => (r.chance(0.2) ? { ...s, rateHz: 1 + r.below(100), latencyMs: r.below(50), endToEndMs: 1 + r.below(100) } : s));
    return { p: { ...v.p, signals }, d: v.d };
  });
});

it('gives versions the same object until something in it reads what they differ in', () => {
  const a = sampleProject();
  const b = { ...a, signals: [...a.signals] };
  const c = { ...a, buses: [...a.buses] };
  expect(seenAlone(b)).toBe(seenAlone(a));
  expect(seenAlone(c)).not.toBe(seenAlone(a));
  expect(seenAlone(seenAlone(a))).toBe(seenAlone(a));
  const shared = seenAlone(b);
  expect(shared.signals).toBe(b.signals);
  // From now on it is that of b alone, whoever asks first.
  expect(seenAlone(a)).not.toBe(shared);
  expect(seenAlone(a).signals).toBe(a.signals);
  expect(seenAlone(b)).toBe(shared);
  expect(shared.signals).toBe(b.signals);
});

it('sees that a list is read which only one of two versions has', () => {
  const { targets: _none, ...a } = sampleProject();
  const b = { ...a, targets: [] };
  expect(seenAlone(b)).toBe(seenAlone(a));
  expect(seenAlone(b).targets).toBe(b.targets);
  expect(seenAlone(a).targets).toBeUndefined();
  expect(seenAlone(b).targets).toBe(b.targets);
});

it('works out again what rests on the signals, and only that, when a signal changes', () => {
  const a = sampleProject();
  const b = { ...a, signals: a.signals.slice(1) };
  let [names, counts] = [0, 0];
  const plain = once((p: Project) => { names++; return { n: p.devices.length }; });
  const reads = once((p: Project) => { counts++; return { n: p.signals.length }; });
  expect([a, b, a].map((p) => plain(seenAlone(p)).n)).toEqual(Array(3).fill(a.devices.length));
  expect(names).toBe(1);
  expect([a, b, a].map((p) => reads(seenAlone(p)).n)).toEqual([a.signals.length, b.signals.length, a.signals.length]);
  expect(counts).toBe(2);
});

it('answers from what was asked for last, and for each its own', async () => {
  let made = 0;
  const length = once((x: number[]) => { made++; return { n: x.length }; });
  const [one, two] = [[1], [1, 2]];
  expect([one, one, two, two, one].map((x) => length(x).n)).toEqual([1, 1, 2, 2, 1]);
  await Promise.resolve();
  expect(length(two).n).toBe(2);
  expect(made).toBe(2);
});

it('finds an element of a list by its key as going through the list does, however often it is asked', () => {
  const p = sampleProject();
  // One ID twice, and an entry that has none.
  const signals = [...p.signals, { ...p.signals[1], name: 'again' }, null];
  const d = { ...p, signals };
  const places = new Places();
  const paths = [...p.signals.map((s) => ['signals', s.id]), ['signals', 'none'], ['messages', p.messages[2].id, 'name'], ...p.mappings.map((m) => ['mappings', `${m.device}/${m.signalId}`, 'variable']), ['signals', p.signals[1].id, 'name']];
  for (const path of [...paths, ...paths, ...paths]) expect(valueAt(d, path, '', places), path.join('/')).toEqual(valueAt(d, path));
});
