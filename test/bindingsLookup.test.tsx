import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { kept, keptDesign, opened } from '../src/storage/records';
import { named, stored } from '../src/storage/names';
import { bindingsAt, bindingsOf } from '../src/webview/lib/bindings/bound';
import { moveBindings, swapBindings } from '../src/webview/lib/bindings/edit';
import { asideOf, bindingEffect, changedNames, matchAt, setAside, toSuccessor, variablesAside } from '../src/webview/lib/bindings/follow';
import { withOwnMapping } from '../src/webview/lib/bindings/ofSource';
import { pathsOfProject, pathsOfValue, placeOf, type NameRecord } from '../src/webview/lib/bindings/paths';
import { valueRows, withMapping } from '../src/webview/lib/bindings/rows';
import { discardChanges, pendingChanges } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { reviewDelete } from '../src/webview/lib/deleteLru';
import { handOver, stopTransmitting } from '../src/webview/lib/designEdits';
import { changeId } from '../src/webview/lib/diff';
import { takeOut } from '../src/webview/lib/editMessage';
import { editRecords } from '../src/webview/lib/editRecords';
import { beforeReplacing, formOf, replaceSignal } from '../src/webview/lib/editSignal';
import { bindPaths, changeSource, nameSources, unsubscribe } from '../src/webview/lib/instances/subscriptions';
import { portsNamed } from '../src/webview/lib/replaceInterface';
import { projectRequirements } from '../src/webview/lib/requirements';
import { givenSource, lostVariables, mappingFor, openVariables } from '../src/webview/lib/sources';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Port, Project, SignalBinding, SoftwareMapping } from '../src/webview/model/types';
import { ADL, airData, bind, CAS, FCCA, FCCB, HIL, SAT, sub, TARGETS } from './bindingsResolverFixture';

/* Step 4 of section 15 of docs/design/signal-bindings.md: a name is found by its path, and set aside when that is gone. */

const F = (n: number) => `ICD-PHY-000${n}-F1`;
const wired = (p: Project, ...ports: Port[]): Project => ({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: [...d.ports, ...ports] } : d)) });
const P2: Port = { id: 'P2', name: 'CAN2', bus: 'CAN-A' };
const variable = (name: string, more: Partial<SoftwareMapping> = {}, device = 'FCC-A'): SoftwareMapping => ({ device, signalId: CAS, variable: name, type: 'float32', requirement: '', ...more });
/** FCC-A gets the airspeed at two ports, with a variable and a binding of its own at each. */
const twoPorts = (): Project => {
  const p = wired(airData(), P2);
  const at = (port: string) => ({ subscriptionId: sub(p), frameId: F(1), port });
  return { ...p, targets: TARGETS, mappings: [variable('one', at('P1')), variable('two', at('P2'))], signalBindings: [bind(HIL, FCCA, CAS, 'ONE', at('P1')), bind(HIL, FCCA, CAS, 'TWO', at('P2'))] };
};
const at = (p: Project, port = 'P1') => ({ device: FCCA, signalId: CAS, subscriptionId: sub(p), frameId: F(1), port });
const without = (p: Project, port: string): Project => ({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: d.ports.filter((x) => x.id !== port) } : d)) });
const edited = (p: Project, e: Parameters<typeof editRecords>[1]): Project => { const { project, result } = editRecords(p, e); expect(result.problems).toEqual([]); return project; };
const names = (p: Project) => [...p.mappings.map((m) => m.variable), ...(p.signalBindings ?? []).map((b) => b.path)].sort();
const row = (p: Project, lru = 'FCC-A') => valueRows(p, lru).find((r) => r.signal.id === CAS)!;

describe('the lookup by path', () => {
  it('gives the name of exactly that path, and never the one beside it', () => {
    const p = twoPorts();
    expect(['P1', 'P2'].map((x) => mappingFor(p, at(p, x))?.variable)).toEqual(['one', 'two']);
    expect(mappingFor(p, { ...at(p), device: 'FCC-A' })?.variable).toBe('one');
    expect(['P1', 'P2'].map((x) => bindingsAt(p, HIL, at(p, x)).map((b) => b.path))).toEqual([['ONE'], ['TWO']]);
    const one = { ...p, mappings: [p.mappings[0]], signalBindings: [p.signalBindings![0]] };
    expect(mappingFor(one, at(p, 'P2'))).toBeUndefined();
    expect(bindingsAt(one, HIL, at(p, 'P2'))).toEqual([]);
  });

  it('gives whoever does not know the path none where the paths differ, and the name where all have it', () => {
    const p = twoPorts();
    const ask = (q: Project) => [mappingFor(q, 'FCC-A', CAS, 'ICD-MSG-0001')?.variable, bindingsOf(q, HIL, row(q)).map((b) => b.path).join()];
    expect(ask(p)).toEqual([undefined, '']);
    // One of the two has no name.
    expect(ask({ ...p, mappings: [p.mappings[1]], signalBindings: [p.signalBindings![1]] })).toEqual([undefined, '']);
    expect(ask({ ...p, mappings: p.mappings.map((m) => ({ ...m, variable: 'same' })), signalBindings: p.signalBindings!.map((b) => ({ ...b, path: 'SAME' })) })).toEqual(['same', 'SAME']);
    // The only path there is.
    expect(ask(without(p, 'P2'))).toEqual(['one', 'ONE']);
    // A name of a path that is gone is not that of the one that is left.
    const left = without(p, 'P2');
    expect(ask({ ...left, mappings: [p.mappings[1]], signalBindings: [p.signalBindings![1]] })).toEqual([undefined, '']);
  });

  it('gives none for a name that is marked as not assigned, and that of another source never', () => {
    const p = airData({ sources: 2 });
    const marked = { ...p, mappings: [variable('v', { unassigned: true })] };
    for (const m of ['ICD-MSG-0001', 'ICD-MSG-0002']) expect(mappingFor(marked, 'FCC-A', CAS, m)).toBeUndefined();
    const first = { ...p, mappings: [variable('v', { subscriptionId: sub(p) })] };
    expect(['ICD-MSG-0001', 'ICD-MSG-0002'].map((m) => mappingFor(first, 'FCC-A', CAS, m)?.variable)).toEqual(['v', undefined]);
    // What the LRU sends in a path is not what it receives.
    const sent = { ...p, mappings: [variable('out', { frameId: F(1) })] };
    expect(mappingFor(sent, 'FCC-A', CAS, 'ICD-MSG-0001')).toBeUndefined();
  });

  it('reads a name without a path by the rule of section 4', () => {
    const p = { ...airData(), mappings: [variable('v')], targets: TARGETS, signalBindings: [bind(HIL, FCCA, CAS, 'V', { subscriptionId: sub(airData()) })] };
    expect(mappingFor(p, at(p))?.variable).toBe('v');
    expect(bindingsAt(p, HIL, at(p)).map((b) => b.path)).toEqual(['V']);
    // With several it is on none of them. It stays the name of the value, and nothing is set aside.
    const q = wired(p, P2);
    for (const x of ['P1', 'P2']) { expect(mappingFor(q, at(q, x))).toBeUndefined(); expect(bindingsAt(q, HIL, at(q, x))).toEqual([]); }
    expect(placeOf(q, q.mappings[0]).at).toBe('several');
    expect(mappingFor(q, 'FCC-A', CAS, 'ICD-MSG-0001')?.variable).toBe('v');
    expect([setAside(q), variablesAside(q)]).toEqual([[], []]);
  });

  it('shows every name of the sample at its own path, and at no other', () => {
    const p = named(sampleProject());
    const all = pathsOfProject(p).flatMap((x) => x.paths);
    const q: Project = { ...p, mappings: all.map((x, i) => ({ device: p.devices.find((d) => (d.uid ?? d.id) === x.device)!.id, signalId: x.signalId, ...(x.subscriptionId ? { subscriptionId: x.subscriptionId } : {}), frameId: x.frameId, ...(x.port ? { port: x.port } : {}), variable: `v${i}`, type: '', requirement: '' })) };
    expect(all.length).toBeGreaterThan(50);
    expect(all.map((x) => mappingFor(q, x)?.variable)).toEqual(all.map((_, i) => `v${i}`));
    expect(variablesAside(q)).toEqual([]);
    // Who knows no paths yet still works with them.
    expect(runChecks(q).findings.length).toBeGreaterThan(0);
    expect(projectRequirements(q).length).toBeGreaterThan(0);
  });
});

describe('a path that is gone', () => {
  const both = (p: Project) => [...setAside(p).map((x) => [x.binding.path, x.reason, x.to.map((v) => `${v.frameId} ${v.port ?? ''}`.trim())]), ...variablesAside(p).map((x) => [x.binding.variable, x.reason, x.to.map((v) => `${v.frameId} ${v.port ?? ''}`.trim())])];

  it('sets the names of a port aside, offers what is left, and comes back with it', () => {
    const p = { ...twoPorts(), mappings: [twoPorts().mappings[1]], signalBindings: [twoPorts().signalBindings![1]] };
    const q = without(p, 'P2');
    expect(both(q)).toEqual([['TWO', 'port-gone', [`${F(1)} P1`]], ['two', 'port-gone', [`${F(1)} P1`]]]);
    expect(names(q)).toEqual(names(p));
    expect(both(wired(q, P2))).toEqual([]);
    expect(both({ ...p, devices: p.devices.map((d) => ({ ...d, ports: d.ports.map((x) => (x.id === 'P2' ? { ...x, bus: '' } : x)) })) }).map((x) => x[1])).toEqual(['port-gone', 'port-gone']);
  });

  it('gives old and new path side by side in the preview, for each name', () => {
    const p = twoPorts();
    const q = stopTransmitting(p, 'ICD-PHY-0001');
    const { aside, variables, along } = changedNames(p, q);
    expect(aside.map((x) => [x.record.path, x.from!.frameId, x.from!.portName, x.to])).toEqual([['ONE', F(1), 'CAN1', []], ['TWO', F(1), 'CAN2', []]]);
    expect(variables.map((x) => x.record.variable)).toEqual(['one', 'two']);
    expect(along).toEqual([]);
    expect(bindingEffect(p, q)).toEqual(['2 signal bindings in 1 endpoint will be set aside: Bench HIL 2. They are kept.', '2 software variables will be set aside: one of FCC-A and two of FCC-A. They are kept.']);
    expect(both(q).map((x) => x[1])).toEqual(['frame-gone', 'frame-gone', 'frame-gone', 'frame-gone']);
    expect(q.mappings).toBe(p.mappings);
    expect(q.signalBindings).toBe(p.signalBindings);
  });

  it('says it also of a name without a path, by the one that it had', () => {
    const p = { ...airData(), mappings: [variable('v')], targets: TARGETS, signalBindings: [bind(HIL, ADL, CAS, 'S')] };
    const { aside, variables } = changedNames(p, stopTransmitting(p, 'ICD-PHY-0001'));
    expect([aside[0].from!.frameId, variables[0].from!.port]).toEqual([F(1), 'P1']);
    // An edit that is no business of the name.
    expect(bindingEffect(p, { ...p, signals: p.signals.map((s) => ({ ...s, description: 'x' })) })).toEqual([]);
  });

  it('sets the names of a field aside that is taken out, and loses none', () => {
    const p = twoPorts();
    const out = takeOut(p, 'ICD-MSG-0001', CAS)!;
    expect(names(out.project)).toEqual(names(p));
    expect(both(out.project).map((x) => x[1])).toEqual(['not-handled', 'not-handled', 'not-handled', 'not-handled']);
    expect(changedNames(p, out.project).variables.map((x) => x.from!.port)).toEqual(['P1', 'P2']);
  });

  it('says when it is only not chosen in Routing', () => {
    const p = twoPorts();
    const q = edited(p, (d) => bindPaths(d, sub(p), [{ realizationId: 'ICD-PHY-0001', port: 'P1' }]));
    // The one that is left has a name of its own already.
    expect(both(q)).toEqual([['TWO', 'not-chosen', []], ['two', 'not-chosen', []]]);
    expect(setAside(q)[0].occupied.map((o) => o.by.path)).toEqual(['ONE']);
    expect(mappingFor(q, at(q))?.variable).toBe('one');
  });

  it('is moved from by hand only: to a path that is free, or in exchange', () => {
    const p = twoPorts();
    const q = { ...without(p, 'P2'), signalBindings: [p.signalBindings![1]] };
    const [x] = setAside(q);
    const moved = moveBindings(q, [{ id: x.binding.id, to: x.to[0] }]);
    expect(moved.done).toBe(1);
    expect(bindingsAt(moved.project, HIL, at(p)).map((b) => b.path)).toEqual(['TWO']);
    expect(setAside(moved.project)).toEqual([]);
    const full = without(p, 'P2');
    const [one, two] = p.signalBindings!;
    expect(moveBindings(full, [{ id: two.id, to: at(p) }]).done).toBe(0);
    // One from before that says no path is in the way as well.
    const { frameId: _f, port: _p, ...bare } = one;
    expect(moveBindings({ ...full, signalBindings: [bare, two] }, [{ id: two.id, to: at(p) }]).done).toBe(0);
    const swapped = swapBindings(full, two.id, one.id).project;
    expect(bindingsAt(swapped, HIL, at(p)).map((b) => b.path)).toEqual(['TWO']);
    expect(setAside(swapped).map((y) => y.binding.path)).toEqual(['ONE']);
  });

  it('keeps a name that nobody has assigned, lists it, and gives it by hand', () => {
    const p = { ...airData(), targets: TARGETS, mappings: [variable('v', { subscriptionId: sub(airData()), unassigned: true })], signalBindings: [bind(HIL, FCCA, CAS, 'V', { subscriptionId: sub(airData()), unassigned: true })] };
    expect(both(p)).toEqual([['V', 'unassigned', [`${F(1)} P1`]], ['v', 'unassigned', [`${F(1)} P1`]]]);
    const [lost] = lostVariables(p, 'FCC-A');
    expect(lost.sources.map((m) => m.id)).toEqual(['ICD-MSG-0001']);
    expect(openVariables(p, 'FCC-A')).toEqual([]);
    const q = givenSource(p, 'FCC-A', [lost], 'ICD-MSG-0001');
    expect(q.mappings).toEqual([variable('v', { subscriptionId: sub(p), frameId: F(1), port: 'P1' })]);
    expect(lostVariables(q, 'FCC-A')).toEqual([]);
  });

  it('does not take the place of another name when the value gets a new one', () => {
    const p = without(twoPorts(), 'P2');
    const aside = { ...p, mappings: [p.mappings[1]] };
    for (const write of [(q: Project) => withMapping(q, row(q), 'variable', 'new'), (q: Project) => withOwnMapping(q, 'FCC-A', CAS, 'ICD-MSG-0001', { variable: 'new' })]) {
      expect(write(aside).mappings.map((m) => [m.variable, m.port])).toEqual([['two', 'P2'], ['new', 'P1']]);
      const marked = { ...p, mappings: [variable('old', { subscriptionId: sub(p), unassigned: true })] };
      expect(write(marked).mappings.map((m) => [m.variable, m.frameId ?? ''])).toEqual([['old', ''], ['new', F(1)]]);
      // Which of two paths it is for cannot be said here.
      const two = wired(marked, P2);
      expect(write(two)).toBe(two);
    }
  });
});

describe('another source', () => {
  /** FCC-A reads ADAHRS-L, and could read ADAHRS-C. */
  const start = (more: Partial<SoftwareMapping>): Project => {
    const p = airData({ sources: 2 });
    const q = edited(p, (d) => unsubscribe(d, sub(p, 'FCC-A', 2)));
    return { ...q, targets: TARGETS, mappings: [variable('v', more)], signalBindings: [bind(HIL, FCCA, CAS, 'V', { subscriptionId: sub(p), frameId: F(1), port: 'P1' })] };
  };
  const path = { subscriptionId: 'ICD-SUB-0001-0002', frameId: F(1), port: 'P1' };

  it.each([['with its path', path], ['with its source alone', { subscriptionId: path.subscriptionId }], ['without a source', {}]])('sets a variable %s aside, and offers the path from the new one', (_what, more) => {
    const p = start(more);
    expect(sub(p)).toBe(path.subscriptionId);
    const q = edited(p, (d) => changeSource(d, path.subscriptionId, 'ICD-MSG-0002'));
    if ('frameId' in more) expect(q.mappings).toEqual(p.mappings); else expect(q.mappings).toEqual([variable('v', { subscriptionId: path.subscriptionId })]);
    expect(q.signalBindings).toEqual(p.signalBindings);
    expect(mappingFor(q, 'FCC-A', CAS, 'ICD-MSG-0002')).toBeUndefined();
    for (const [x] of [setAside(q), variablesAside(q)]) expect([x.reason, x.to.map((v) => v.frameId)]).toEqual(['source-gone', [F(2)]]);
    const changed = changedNames(p, q);
    for (const [x] of [changed.aside, changed.variables]) expect([x.from!.frameId, x.to[0].frameId]).toEqual([F(1), F(2)]);
    // Given by hand, it gets the path of the new source.
    const given = givenSource(q, 'FCC-A', lostVariables(q, 'FCC-A'), 'ICD-MSG-0002');
    expect(mappingFor(given, 'FCC-A', CAS, 'ICD-MSG-0002')?.variable).toBe('v');
    expect(placeOf(given, given.mappings[0])).toMatchObject({ at: 'path', path: { frameId: F(2) } });
  });

  it('attaches again when it is taken back', () => {
    const p = start(path);
    const q = edited(p, (d) => changeSource(d, path.subscriptionId, 'ICD-MSG-0002'));
    const back = edited(q, (d) => changeSource(d, sub(q, 'FCC-A', 2), 'ICD-MSG-0001'));
    expect([setAside(back), variablesAside(back)]).toEqual([[], []]);
    const committed = { ...p, committed: { ...p, signalBindings: undefined } as unknown as Project['committed'] };
    const r = edited(committed, (d) => changeSource(d, path.subscriptionId, 'ICD-MSG-0002'));
    const discarded = discardChanges(r, pendingChanges(r).map(changeId));
    expect(names(discarded)).toEqual(names(p));
    expect([setAside(discarded), variablesAside(discarded)]).toEqual([[], []]);
  });

  it('writes no source into a name that nobody has assigned', () => {
    const p = start({ unassigned: true });
    const d = structuredClone(keptDesign(p));
    expect(nameSources(d, FCCA, 'ICD-MSG-0002')).toEqual([]);
    expect(d.mappings).toEqual(keptDesign(p).mappings);
  });
});

describe('an LRU', () => {
  it('that is replaced takes all its names along, with their paths', () => {
    const p = twoPorts();
    const next = 'ICD-DEV-9999';
    const q = handOver({ ...p, devices: p.devices.map((d) => (d.uid === FCCA ? { ...d, uid: next } : d)) }, FCCA, next);
    expect(q.signalBindings!.map((b) => [b.path, b.device, b.frameId, b.port])).toEqual([['ONE', next, F(1), 'P1'], ['TWO', next, F(1), 'P2']]);
    expect([setAside(q), variablesAside(q)]).toEqual([[], []]);
    const { aside, along } = changedNames(p, q);
    expect([aside.length, along.length]).toEqual([0, 2]);
  });

  it('keeps the ID of each port that a name is for, also one that says no path', () => {
    const p = twoPorts();
    expect([...portsNamed(p, FCCA)].sort()).toEqual(['P1', 'P2']);
    expect([...portsNamed({ ...p, mappings: [p.mappings[1]], signalBindings: undefined }, FCCA)]).toEqual(['P2']);
    const bare = { ...airData(), mappings: [variable('v')] };
    expect([...portsNamed(bare, FCCA)]).toEqual(['P1']);
    expect([...portsNamed({ ...bare, mappings: [] }, FCCA)]).toEqual([]);
  });

  it('that is deleted takes its variables along, all of them named before, and leaves its bindings set aside', () => {
    const p = twoPorts();
    const q: Project = { ...p, mappings: [p.mappings[0], { ...p.mappings[1], port: 'P7' }, variable('three', { signalId: SAT, unassigned: true })] };
    const review = reviewDelete(q, keptDesign(q), FCCA);
    expect(review.goes.find((x) => x.includes('software variable'))).toMatch(/^3 software variables: one for .*, two for .* and three for /);
    expect(review.project!.mappings).toEqual([]);
    expect(setAside(review.project!).map((x) => [x.binding.path, x.reason])).toEqual([['ONE', 'lru-gone'], ['TWO', 'lru-gone']]);
    let now: ReturnType<typeof useProject>;
    const Grab = () => { now = useProject(); return null; };
    render(<ProjectProvider initial={q}><Grab /></ProjectProvider>);
    act(() => now.update(() => review.project!));
    act(() => now.undo());
    expect(now!.project.mappings).toEqual(q.mappings);
  });

  it('that is gone gives its bindings to another by frame and port, and leaves the rest', () => {
    const p = twoPorts();
    // FCC-B takes the frame at one port, so only one of the two has a place there.
    expect(matchAt(p, p.signalBindings!, FCCB).map((x) => [x.id, x.to.frameId])).toEqual([[p.signalBindings![0].id, F(1)]]);
    const other = p.signalBindings!.map((b) => ({ ...b, frameId: F(3) }));
    expect(matchAt(p, other, FCCB)).toEqual([]);
  });
});

describe('a signal that is replaced', () => {
  it('hands its variables to the successor as they are, sets its bindings aside, and gives all back', () => {
    const p = twoPorts();
    const q: Project = { ...p, mappings: [p.mappings[0], { ...p.mappings[1], port: 'P7' }, variable('three', { subscriptionId: sub(p), unassigned: true })], committed: { ...p, signalBindings: undefined } as unknown as Project['committed'] };
    const NEW = 'ICD-SIG-0998';
    const r = replaceSignal(q, CAS, { ...formOf(q.signals[0]), unit: 'm/s' }, NEW);
    expect(r.mappings).toEqual(q.mappings.map((m) => ({ ...m, signalId: NEW })));
    expect(variablesAside(r).map((x) => [x.binding.variable, x.reason])).toEqual([['two', 'port-gone'], ['three', 'unassigned']]);
    // Each to the same port of the same frame, though there are two.
    expect(setAside(r).map((x) => [x.reason, x.successor, x.to.map((v) => v.port)])).toEqual([['replaced', NEW, ['P1']], ['replaced', NEW, ['P2']]]);
    const moved = moveBindings(r, setAside(r).map((x) => ({ id: x.binding.id, to: toSuccessor(x)! })));
    expect(moved.done).toBe(2);
    expect(setAside(moved.project)).toEqual([]);
    const back = beforeReplacing(r, r.signals.find((s) => s.id === CAS)!, NEW);
    expect(back.mappings).toEqual(q.mappings);
    expect(setAside(back)).toEqual([]);
  });
});

describe('the ID of a port', () => {
  const NEW: Port = { name: 'CAN9', bus: 'CAN-A' };
  const idOfNew = (p: Project) => keptDesign(p).devices.find((d) => d.id === FCCA)!.ports.find((x) => x.name === 'CAN9')!.id;
  it('is not given again while a name says it, set aside or not', () => {
    const p = twoPorts();
    const variables = { ...p, signalBindings: undefined };
    const onlyBindings = { ...p, mappings: [] };
    for (const q of [p, variables, onlyBindings]) {
      const next = wired(without(q, 'P2'), NEW);
      expect(idOfNew(next)).toBe('P3');
      const read = named(opened(kept(next)));
      expect([...setAside(read).map((x) => x.binding.port), ...variablesAside(read).map((x) => x.binding.port)]).toEqual(names(q).filter((x) => x.toLowerCase() === 'two').map(() => 'P2'));
    }
    // Undo brings the port, and the names are at it.
    expect([setAside(p), variablesAside(p)]).toEqual([[], []]);
  });
  it('is what it was in a design where no name says a path, and follows the names of the same LRU object', () => {
    const p = { ...airData(), mappings: [variable('v')] };
    const q = wired(p, NEW);
    expect(idOfNew(q)).toBe('P2');
    expect(idOfNew({ ...q, mappings: [variable('v', { subscriptionId: sub(p), frameId: F(1), port: 'P5' })] })).toBe('P6');
    expect(idOfNew({ ...q, mappings: [variable('v', { subscriptionId: sub(p), frameId: F(1), port: 'P5' }, 'FCC-B')] })).toBe('P2');
  });
});

describe('Undo', () => {
  afterEach(cleanup);
  it('attaches every name again, whatever took the path away', () => {
    const p = twoPorts();
    let now: ReturnType<typeof useProject>;
    const Grab = () => { now = useProject(); return null; };
    render(<ProjectProvider initial={p}><Grab /></ProjectProvider>);
    for (const edit of [(q: Project) => stopTransmitting(q, 'ICD-PHY-0001'), (q: Project) => without(q, 'P2'), (q: Project) => takeOut(q, 'ICD-MSG-0001', CAS)!.project]) {
      act(() => now.update(edit));
      expect(setAside(now!.project).length + variablesAside(now!.project).length).toBeGreaterThan(1);
      expect(names(now!.project)).toEqual(names(p));
      act(() => now.undo());
      expect([setAside(now!.project), variablesAside(now!.project)]).toEqual([[], []]);
    }
  });
});

describe('a large project', () => {
  it('looks no path up twice', () => {
    const p = twoPorts();
    const records: NameRecord[] = [...p.mappings, ...p.signalBindings!];
    for (const r of records) expect(asideOf(p, r)).toBeUndefined();
    expect(setAside(p)).toBe(setAside(p));
    expect(pathsOfValue(p, at(p))).toBe(pathsOfValue(p, at(p)));
    expect(stored(p).signalBindings).toEqual(p.signalBindings as SignalBinding[]);
  });
});
