// @vitest-environment node
import { expect, it } from 'vitest';
import type { Project } from '../src/core/model/types';
import { runChecks } from '../src/core/checks';
import { Places, same, valueAt } from '../src/core/diff';
import { connectionsOf, pathsBetween, sentBy } from '../src/core/connections';
import { pathsOfProject } from '../src/core/bindings/paths';
import { devicesWith } from '../src/core/lookup';
import { lostCoverage } from '../src/core/lostCoverage';
import { once } from '../src/core/once';
import { seenAlone } from '../src/core/seenAlone';
import { deliveriesOf } from '../src/core/shared';
import type { InstanceDesign } from '../src/core/instances/types';
import { kept, withDesign } from '../src/core/stored/records';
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

/** What is not worked with here: the past, and what is only words. */
const LEFT: readonly string[] = ['committed', 'history', 'baselines', 'baselineLabel', 'baseline', 'nextRelease', 'commitDraft', 'oldNames'];
function edited(r: Dice, p: Project): Project {
  const all = p as unknown as Record<string, unknown>;
  const key = r.pick(Object.keys(p).filter((k) => typeof all[k] === 'object' && !LEFT.includes(k)));
  const names = [...p.signals.map((x) => x.id), ...p.messages.map((x) => x.id), ...p.devices.map((x) => x.id), ...p.buses.map((x) => x.name), 'P', 'S', ''];
  return { ...p, [key]: changed(r, all[key], names) };
}
const tried = (work: () => unknown): string => {
  try { return JSON.stringify(work()) ?? ''; } catch (e) { return String(e); }
};
/** All that the checks, the delays, the connections and the paths say, and what was lost since the version before. A project may be too damaged for them, and then that is the answer. */
const said = (p: Project, before: Project): string[] => [
  () => {
    const { signals, unsent, paths, untimed } = deliveriesOf(p);
    return [signals.map((x) => [x.message.id, x.signal.id, x.receiver, x.state, x.reasons]), unsent, paths.map((x) => [x.frame.id, x.signal, x.busMs, x.results.map((y) => [y.receiver, y.knownMs])]), untimed];
  },
  () => runChecks(p),
  () => lostCoverage(before, p),
  () => p.messages.map((m) => connectionsOf(p, m.id)),
  () => p.devices.map((d) => p.messages.map((m) => [sentBy(p, m.id, d.id), pathsBetween(p, m.id, devicesWith(p, m.id, 'P'), d)])),
  // Without records these depend on names that led somewhere once.
  () => p.records && pathsOfProject(p),
].map(tried);

const keptOf = (p: Project) => { try { return kept(p); } catch { return undefined; } };
/**
 * Whether the records say what is read of them, and the names of a damaged project lead where they always led. The stored form
 * remembers both by object (core/stored), so a copy of a project in which they do not can be read in another way. No edit of the page makes one.
 */
function agrees(p: Project): boolean {
  const [own, fresh] = [keptOf(p), keptOf(structuredClone(p))];
  return p.records ? !!own && !!fresh && same(own, fresh) : !own === !fresh;
}
/** What is kept rests on that nothing changes a project in place, so doing that is an error here. */
function frozen(x: unknown): void {
  if (typeof x !== 'object' || x === null || Object.isFrozen(x)) return;
  Object.freeze(x);
  Object.values(x).forEach(frozen);
}
/** The place of the first difference, or -1. */
const differAt = (a: string, b: string) => (a === b ? -1 : Math.max(0, [...a].findIndex((c, i) => c !== b[i])));

interface Version { p: Project; d?: InstanceDesign }
/** Several with another start are open, and asked about in turn. Undo of one edit or several goes back to the very same objects. */
function compare(starts: Version[], next: (r: Dice, v: Version, n: number) => Version) {
  let whole = 0;
  const agreed = new WeakSet<Project>(starts.map((x) => x.p));
  for (let seed = Number(process.env.SEED ?? 1), last = seed + 2; seed <= last; seed++) {
    const r = dice(seed * 7919);
    const open = starts.map((x) => [x]);
    for (let n = 0; n < Number(process.env.EDITS ?? 25); n++) {
      const at = r.below(open.length);
      const versions = open[at];
      if (versions.length > 1 && r.chance(0.35)) open[at] = versions.slice(0, -1 - r.below(Math.min(3, versions.length - 1)));
      else versions.push(next(r, versions.at(-1)!, n));
      const { p } = open[at].at(-1)!;
      const before = (open[at].at(-2) ?? starts[(at + 1) % starts.length]).p;
      // An edit of the page keeps the records and what is read of them the same. Where one of these does not, there is no one answer.
      // One that did agree does so for good: a damaged version after it leaves nothing behind for it.
      if (!agrees(p)) { expect(agreed.has(p), `seed ${seed}, edit ${n}: a later version changed what is kept of this one`).toBe(false); open[at].pop(); continue; }
      agreed.add(p);
      frozen(p);
      const fresh = said(structuredClone(p), structuredClone(before));
      said(p, before).forEach((x, i) => { const k = differAt(x, fresh[i]); if (k >= 0) throw new Error(`seed ${seed}, edit ${n}, answer ${i}: ${x.slice(Math.max(0, k - 150), k + 150)}\nand not ${fresh[i].slice(Math.max(0, k - 150), k + 150)}`); });
      expect(fresh.join()).not.toContain('was read outside');
      if (!fresh.some((x) => /^\w*Error/.test(x))) whole++;
      // Too damaged to say anything: back to where it did.
      else open[at] = [starts[at]];
    }
  }
  expect(whole).toBeGreaterThan(30);
}

/** Without what is stored of them, so that its lists may say anything. */
const loose = (p: Project): Project => ({ ...p, records: undefined });
it.each([['sample', sampleProject], ['example', exampleProject], ['redundant', redundantExample], ['ports', () => portsProject(sampleProject())]] as const)('says after many edits and Undo what it says of a project seen for the first time: %s', (_name, make) => {
  const p = make();
  compare([{ p: loose(p) }, { p }], (r, v) => ({ p: edited(r, v.p) }));
});

it.each(starts)('and after many edits of the records: %s', (_name, make) => {
  const newId = giver();
  compare([5, 6].map((n) => { const d = make(dice(n)); return { p: projectOf(d), d }; }), (r, v, n) => {
    const { design } = step(v.d!, r, newId, n).result;
    if (design && design !== v.d) return { p: withDesign(v.p, design), d: design };
    if (r.chance(0.5)) return { p: { ...edited(r, v.p), records: v.p.records }, d: v.d };
    // What is beside the records, such as a description or a name.
    const signals = v.p.signals.map((s) => (r.chance(0.2) ? { ...s, rateHz: 1 + r.below(100), latencyMs: r.below(50), endToEndMs: 1 + r.below(100) } : s));
    return { p: { ...v.p, signals }, d: v.d };
  });
});

/** The object that work on this version gets. Compared with ===, as a message about it would read its lists. */
const given = seenAlone((p: Project) => p);
const signalsOf = seenAlone((p: Project) => p.signals);
const targetsOf = seenAlone((p: Project) => p.targets);

it('gives versions the same object until something in it reads what they differ in', () => {
  const a = sampleProject();
  const b = { ...a, signals: [...a.signals] };
  const c = { ...a, buses: [...a.buses] };
  expect(given(b) === given(a)).toBe(true);
  expect(given(c) === given(a)).toBe(false);
  expect(given(given(a)) === given(a)).toBe(true);
  const shared = given(b);
  expect(signalsOf(b)).toBe(b.signals);
  // From now on it is that of b alone, whoever asks first.
  expect(given(a) === shared).toBe(false);
  expect(signalsOf(a)).toBe(a.signals);
  expect(given(b) === shared).toBe(true);
  expect(signalsOf(b)).toBe(b.signals);
});

it('sees that a list is read which only one of two versions has', () => {
  const { targets: _none, ...a } = sampleProject();
  const b = { ...a, targets: [] };
  expect(given(b) === given(a)).toBe(true);
  expect(targetsOf(b)).toBe(b.targets);
  expect(targetsOf(a)).toBeUndefined();
  expect(targetsOf(b)).toBe(b.targets);
});

it('tells versions apart by a field that nobody has thought of, and by one that is gone', () => {
  const a = sampleProject();
  const b = { ...a, madeLater: 1 } as Project;
  expect(given(b) === given(a)).toBe(false);
  expect(given({ ...b, madeLater: 2 } as Project) === given(b)).toBe(false);
  const { discreteLinks: _gone, ...c } = a;
  expect(given(c as Project) === given(a)).toBe(false);
});

it('hands a copy of the object the lists of the version it is made for', () => {
  const a = sampleProject();
  const b = { ...a, signals: a.signals.slice(1) };
  const copied = seenAlone((p: Project) => ({ ...p }));
  expect([a, b, a].map((p) => copied(p).signals)).toEqual([a.signals, b.signals, a.signals]);
});

it('does not take the list of another version for one that is read late or in the middle of work on that', async () => {
  const a = sampleProject();
  const b = { ...a, signals: a.signals.slice(1) };
  const later = seenAlone((p: Project) => () => p.signals)(a);
  given(b);
  expect(later).toThrow('was read outside');
  await expect(seenAlone(async (p: Project) => { await Promise.resolve(); return p.signals; })(a)).rejects.toThrow('was read outside');
  // Work on one version that asks about another, which reads nothing, and then reads itself.
  expect(seenAlone((p: Project) => { given(b); return p.signals; })(a)).toBe(a.signals);
  // The same where the other one has read: there is no right answer from this object any more, so there is none.
  const c = { ...a, signals: a.signals.slice(2), buses: [...a.buses] };
  const d = { ...c, signals: a.signals.slice(3) };
  expect(() => seenAlone((p: Project) => { signalsOf(d); return p.signals; })(c)).toThrow('was read outside');
  expect([c, d, c].map(signalsOf)).toEqual([c.signals, d.signals, c.signals]);
});

it('works out again what rests on the signals, and only that, when a signal changes', () => {
  const a = sampleProject();
  const b = { ...a, signals: a.signals.slice(1) };
  let [names, counts] = [0, 0];
  const plain = seenAlone(once((p: Project) => { names++; return { n: p.devices.length }; }));
  const reads = seenAlone(once((p: Project) => { counts++; return { n: p.signals.length }; }));
  expect([a, b, a].map((p) => plain(p).n)).toEqual(Array(3).fill(a.devices.length));
  expect(names).toBe(1);
  expect([a, b, a].map((p) => reads(p).n)).toEqual([a.signals.length, b.signals.length, a.signals.length]);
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
