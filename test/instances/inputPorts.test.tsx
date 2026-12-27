import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { designOfStored, kept } from '../../src/storage/records';
import { Installation } from '../../src/webview/components/instances/Installation';
import { runChecks } from '../../src/webview/lib/checks';
import { barred, connectionsOf, joinsFor, pathsTo } from '../../src/webview/lib/connections';
import { deviceMessages } from '../../src/webview/lib/coverage';
import { requiredDeliveries } from '../../src/webview/lib/deliveries';
import { outcomeOf } from '../../src/webview/lib/guided/review';
import { healthOf } from '../../src/webview/lib/health';
import { evaluateRoute, previewConnection } from '../../src/webview/lib/interfaces';
import { newCombination, planOf, withPairs, withPorts as withPortsOf } from '../../src/webview/lib/combine';
import { dropInterface } from '../../src/webview/lib/instances/fromExisting';
import { install, publishOutput, setValue, transmit, wire } from '../../src/webview/lib/instances/installations';
import { sourcesFor } from '../../src/webview/lib/instances/installed';
import { instanceFindings } from '../../src/webview/lib/instances/findings';
import { editInterface, reviseFrom } from '../../src/webview/lib/instances/revisions';
import { stepFor } from '../../src/webview/lib/instances/roles';
import { bindPaths, changeSource, subscribe } from '../../src/webview/lib/instances/subscriptions';
import type { Edited, InstanceDesign, InterfaceInput, NewId } from '../../src/webview/lib/instances/types';
import { deviceOf } from '../../src/webview/lib/instances/values';
import { upgradeWith } from '../../src/webview/lib/instances/upgrade';
import { lookUp, newInstall, readersIn, sourcesFor as choicesFor } from '../../src/webview/lib/installLru';
import { causeOf } from '../../src/webview/lib/routeCause';
import { carrierBuses } from '../../src/webview/lib/routing';
import { checksOf } from '../../src/webview/lib/shared';
import { timingPaths } from '../../src/webview/lib/timing';
import { editRecords, projectWith } from '../../src/webview/lib/editRecords';
import { redundantExample } from '../../src/webview/model/sampleRedundant';
import type { Project } from '../../src/webview/model/types';
import { dice, done, giver } from './fixtures';

/**
 * The ports of an interface input. FCC-700 air data 1.0 reads Air data 1 at CAN1 and Air data 2 at CAN2. FCC-1 has only
 * CAN1 wired, to CAN-A.
 */

const design = (p: Project) => designOfStored(kept(p));
const made = (p: Project, ...edits: ((d: InstanceDesign, n: NewId) => Edited)[]) => edits.reduce((q, e) => {
  const { project, result } = editRecords(q, e);
  expect(result.problems).toEqual([]);
  return project;
}, p);
const idOf = (p: Project, name: string) => design(p).devices.find((x) => x.name === name)!.id;
const busOf = (p: Project, name: string) => design(p).buses.find((x) => (x.name ?? x.id) === name)!.id;
const inputs = (p: Project) => design(p).interfaces.find((x) => x.revisions[0].name === 'FCC-700 air data')!.revisions[0].inputs;
const portOf = (p: Project, device: string, port: string) => deviceOf(design(p), idOf(p, device))!.ports.find((x) => x.portId === port)!.id;
const messageOf = (p: Project, device: string) => design(p).messages.find((m) => m.publisher === idOf(p, device))!.id;
const errors = (p: Project) => runChecks(p).findings.filter((f) => f.level === 'Error').map((f) => f.text);

/** A fourth air data computer on CAN-A, which nobody reads yet. */
function fourth(): Project {
  const p = redundantExample();
  const like = deviceOf(design(p), idOf(p, 'ADC-L'))!;
  const q = made(p, (d, n) => install(d, { name: 'ADC-S', title: 'Air data computer', typeId: like.typeId!, interfaceRevision: like.interfaceRevision!, diagram: { x: 0, y: 0 } }, n));
  const own = design(q);
  const id = idOf(q, 'ADC-S');
  const r = made(q, (d) => wire(d, id, portOf(q, 'ADC-S', 'CAN1'), busOf(q, 'CAN-A')));
  const s = own.messages.some((m) => m.publisher === id) ? r : made(r, (d, n) => publishOutput(d, id, own.interfaces.flatMap((x) => x.revisions).find((x) => x.id === like.interfaceRevision)!.outputs[0].id, n));
  return made(s, (d, n) => transmit(d, messageOf(s, 'ADC-S'), { bus: busOf(s, 'CAN-A'), port: portOf(s, 'ADC-S', 'CAN1') }, n),
    (d) => setValue(d, d.realizations.find((x) => x.messageId === messageOf(s, 'ADC-S'))!.frames[0].id, 'address', { address: '0x18E' }));
}
/** As the guide has it: FCC-1 reads it at Air data 2. */
const reading = (input = 1) => { const p = fourth(); return made(p, (d) => subscribe(d, { messageId: messageOf(p, 'ADC-S'), device: idOf(p, 'FCC-1'), input: inputs(p)[input].id })); };
const wired = (p: Project, bus: string) => made(p, (d) => wire(d, idOf(p, 'FCC-1'), portOf(p, 'FCC-1', 'CAN2'), busOf(p, bus)));

const TEXT = 'FCC-1 takes it for Air data 2 at CAN2 only, and it would arrive at CAN1, on CAN-A. Wire CAN2 of FCC-1 to CAN-A.';

describe('a source on a port that the input does not take', () => {
  it('is delivered nowhere: not on the route, the bus, the delay, the deliveries or the coverage', () => {
    const p = reading();
    const m = messageOf(p, 'ADC-S');
    expect(pathsTo(p, m, 'FCC-1')).toEqual([]);
    expect(carrierBuses(p, m, 'FCC-1')).toEqual([]);
    expect(timingPaths(p).filter((x) => x.message.id === m).flatMap((x) => x.receivers)).toEqual([]);
    const asked = requiredDeliveries(p).signals.filter((x) => x.message.id === m && x.receiver === 'FCC-1');
    expect(asked.length).toBeGreaterThan(0);
    expect(new Set(asked.map((x) => x.state))).toEqual(new Set(['disconnected']));
    expect(deviceMessages(p, 'FCC-1').find((x) => x.message.id === m)!.buses).toEqual([]);
  });

  it('is one Error in Checks, which says what to wire, and Health has it', () => {
    const p = reading();
    const found = runChecks(p).findings.filter((f) => f.text.includes('Air data 2') && f.level === 'Error');
    expect(found.map((f) => [f.rule, f.text])).toEqual([['routing-undelivered', TEXT]]);
    expect(JSON.stringify(healthOf(p, runChecks(p), requiredDeliveries(p)))).toContain(TEXT);
  });

  it('is said in the same words beside the route, which offers no port that would not help', () => {
    const p = reading();
    expect(causeOf(p, messageOf(p, 'ADC-S'), 'FCC-1')).toEqual({ text: TEXT, attach: [] });
  });

  it('is delivered once it is wired as the finding says', () => {
    const p = wired(reading(), 'CAN-A');
    expect(pathsTo(p, messageOf(p, 'ADC-S'), 'FCC-1').flatMap((x) => x.to.map((e) => e.name))).toEqual([deviceOf(design(p), idOf(p, 'FCC-1'))!.ports.find((x) => x.portId === 'CAN2')!.name]);
    expect(errors(p)).toEqual([]);
  });

  it('says where the right port is wired, when it is on another bus', () => {
    const p = wired(reading(), 'CAN-B');
    expect(errors(p)).toContain('FCC-1 takes it for Air data 2 at CAN2 only, and it would arrive at CAN1, on CAN-A. CAN2 is wired to CAN-B. Choose a source on CAN-B, or wire CAN2 to CAN-A instead.');
  });

  it('is what Routing proposes to wire, and what it proposes works', () => {
    const p = reading();
    const e = evaluateRoute(p, messageOf(p, 'ADC-S'), 'FCC-1');
    expect(e.status).toBe('Unrealized');
    expect(e.connections[0]).toMatchObject({ to: { portId: 'CAN2' }, bus: 'CAN-A', steps: ['Wire FCC-1 CAN2 to CAN-A.'] });
    expect(e.connections.every((c) => c.to.portId === 'CAN2')).toBe(true);
    const { project } = previewConnection(p, e.connections[0]);
    expect(carrierBuses(project, messageOf(p, 'ADC-S'), 'FCC-1')).toEqual(['CAN-A']);
    const wrong = e.rejected.find((x) => x.option.includes('FCC-1 CAN1'));
    expect(wrong?.reason).toBe('FCC-1 takes it for Air data 2 at CAN2 only.');
  });

  it('is not joined by a bus either, for a message that is still to be sent', () => {
    const p = reading();
    const [from, to] = ['ADC-S', 'FCC-1'].map((x) => p.devices.find((d) => d.id === x)!);
    expect(joinsFor(p, from, to, 'CAN-A', messageOf(p, 'ADC-S'))).toEqual([]);
    // One that nothing reads yet can only go to the input that is free, which is Air data 2.
    const q = fourth();
    expect(joinsFor(q, from, q.devices.find((d) => d.id === 'FCC-1')!, 'CAN-A', messageOf(q, 'ADC-S'))).toEqual([]);
    expect(barred(q, messageOf(q, 'ADC-S'), { device: 'ADC-S', name: 'CAN1', bus: 'CAN-A' }, { device: 'FCC-1', name: 'CAN1', bus: 'CAN-A', portId: 'CAN1' }, 'CAN-A')?.step).toBe('Wire that port to CAN-A.');
  });
});

describe('paths that are chosen', () => {
  it('cannot be chosen to a port that the input does not take, and are an Error where they are', () => {
    const p = wired(reading(), 'CAN-A');
    const s = design(p).subscriptions.find((x) => x.messageId === messageOf(p, 'ADC-S'))!;
    const r = design(p).realizations.find((x) => x.messageId === s.messageId)!;
    const wrong = { realizationId: r.id, port: portOf(p, 'FCC-1', 'CAN1') };
    expect(editRecords(p, (d) => bindPaths(d, s.id, [wrong])).result.problems).toEqual(['Air data 2 of FCC-1 takes it at CAN2 only, and not at CAN1.']);
    // As a merge or an older version can leave it.
    const forced = made(p, (d) => ({ design: { ...d, subscriptions: d.subscriptions.map((x) => (x.id === s.id ? { ...x, bindings: [wrong] } : x)) }, problems: [], notes: [] }));
    expect(pathsTo(forced, s.messageId, 'FCC-1')).toEqual([]);
    expect(errors(forced)).toContain('The path chosen for FCC-1 brings ADC-S.AirData_Status to CAN1, and Air data 2 takes it at CAN2 only. Choose another path, or wire CAN2 to CAN-A.');
    const right = made(p, (d) => bindPaths(d, s.id, [{ realizationId: r.id, port: portOf(p, 'FCC-1', 'CAN2') }]));
    expect(errors(right)).toEqual([]);
  });
});

describe('an input without ports, and an LRU without an interface', () => {
  it('take any port, as before', () => {
    const p = reading();
    const open = made(p, (d) => {
      const next = structuredClone(d);
      const own = next.interfaces.find((x) => x.revisions[0].name === 'FCC-700 air data')!.revisions[0];
      own.state = 'working';
      delete own.released;
      for (const i of own.inputs) i.ports = [];
      return { design: next, problems: [], notes: [] };
    });
    expect(carrierBuses(open, messageOf(open, 'ADC-S'), 'FCC-1')).toEqual(['CAN-A']);
    expect(errors(open)).toEqual([]);
  });
  it('gives the example no finding of this kind', () => {
    const p = redundantExample();
    expect(errors(p)).toEqual([]);
    for (const m of p.messages) for (const r of connectionsOf(p, m.id).routes) expect(r.paths.length, `${m.id} to ${r.receiver}`).toBeGreaterThan(0);
  });
});

describe('choosing a source', () => {
  it('puts those that arrive at a port of the input first, everywhere', () => {
    const p = wired(fourth(), 'CAN-C');
    const d = design(p);
    const [, second] = inputs(p);
    expect(sourcesFor(d, idOf(p, 'FCC-1'), second.id).map((m) => m.publisher)[0]).toBe(idOf(p, 'ADC-R'));
    const definition = d.messages.find((m) => m.id === messageOf(p, 'ADC-S'))!.definition;
    const at = (q: Project) => readersIn(design(q), q, definition, messageOf(q, 'ADC-S')).find((c) => c.label === 'FCC-1, Air data 2')!.reached;
    expect([at(p), at(fourth()), at(wired(fourth(), 'CAN-A'))]).toEqual([false, false, true]);
  });
  it('does so in the workflow to install, by the wiring of the draft', () => {
    const p = redundantExample();
    const x = newInstall(p, { revision: design(p).interfaces.find((y) => y.revisions[0].name === 'FCC-700 air data')!.revisions[0].id, name: 'FCC-5', title: 'Flight control computer' });
    const lru = { ...x.lrus[0], wires: { CAN1: busOf(p, 'CAN-A'), CAN2: busOf(p, 'CAN-B') } };
    const at = lookUp(p, x);
    const reached = (input: InterfaceInput) => choicesFor(at, { ...x, lrus: [lru] }, [], lru, input).filter((c) => c.reached).map((c) => c.label);
    const [one, two] = inputs(p);
    expect([reached(one), reached(two)]).toEqual([['ADC-L.AirData_Status'], ['ADC-C.AirData_Status']]);
    expect(reached({ ...one, ports: [] })).toEqual(['ADC-L.AirData_Status', 'ADC-C.AirData_Status']);
  });
  it('and Combine does not narrow an input that takes any port', () => {
    const p = redundantExample();
    const d = done(dropInterface(design(p), idOf(p, 'FCC-3')));
    const own = d.interfaces.find((y) => y.revisions[0].name === 'FCC-700 air data')!.revisions[0];
    own.state = 'working';
    delete own.released;
    for (const i of own.inputs) i.ports = [];
    const x = withPairs(d, withPortsOf(d, { ...newCombination({ model: idOf(p, 'FCC-2') }), others: [idOf(p, 'FCC-3')] }));
    const made = planOf(d, x, giver());
    expect(Object.values(made.problems).flat()).toEqual([]);
    const after = made.design!;
    expect(deviceOf(after, idOf(p, 'FCC-3'))!.interfaceRevision).toBe(own.id);
    expect(after.interfaces.flatMap((y) => y.revisions).find((y) => y.id === own.id)!.inputs.map((i) => i.ports)).toEqual([[], []]);
  });
  it('says in Routing which input it does not arrive at', () => {
    const p = made(fourth(), (d) => ({ design: { ...d, subscriptions: d.subscriptions.filter((s) => d.devices.find((x) => x.id === s.device)!.name !== 'FCC-1') }, problems: [], notes: [] }));
    const step = stepFor(design(p), { messageId: messageOf(p, 'ADC-S'), device: idOf(p, 'FCC-1') }, 'S');
    expect(step).toMatchObject({ kind: 'choose', far: [inputs(p)[1].id] });
    expect(step.kind === 'choose' && step.inputs.map((i) => i.name)).toEqual(['Air data 1', 'Air data 2']);
  });
  it('an upgrade that moves an input to another port shows that it no longer arrives', () => {
    const p = redundantExample();
    const id = design(p).interfaces.find((x) => x.revisions[0].name === 'FCC-700 air data')!.revisions[0].id;
    const q = made(p, (d, n) => reviseFrom(d, id, '1.1', n));
    const next = design(q).interfaces.flatMap((x) => x.revisions).find((r) => r.name === 'FCC-700 air data' && r.label === '1.1')!;
    const moved = made(q, (d, n) => editInterface(d, next.id, (c) => ({ ...c, inputs: c.inputs.map((i, k) => (k ? i : { ...i, ports: ['CAN2'] })) }), n));
    const d = design(moved);
    const after = projectWith(moved, upgradeWith(d, [idOf(p, 'FCC-1')], next.id, {}, () => { throw new Error('Nothing new.'); }).design);
    const { comes } = outcomeOf(checksOf(moved), checksOf(after));
    expect(comes.map((f) => f.text)).toContain('FCC-1 takes it for Air data 1 at CAN2 only, and it would arrive at CAN1, on CAN-A. Wire CAN2 of FCC-1 to CAN-A.');
  });
});

describe('random projects', () => {
  /** The same project, with other ports at every input. */
  const withPorts = (p: Project, ports: (i: InterfaceInput) => string[]) => made(p, (d) => {
    const next = structuredClone(d);
    for (const x of next.interfaces.flatMap((y) => y.revisions)) { x.state = 'working'; delete x.released; for (const i of x.inputs) i.ports = ports(i); }
    return { design: next, problems: [], notes: [] };
  });
  it('deliver what they would without ports, less what arrives at a port that the input does not take', () => {
    let [barredOnes, through] = [0, 0];
    for (let seed = 1; seed <= 40; seed++) {
      const r = dice(seed * 6151);
      const given = new Map<string, string[]>();
      let p = fourth();
      for (let i = 0; i < 14; i++) {
        p = editRecords(p, (d, n) => {
          const x = r.pick(d.devices);
          const kind = r.below(3);
          if (kind === 0) return wire(d, x.id, r.pick(x.ports).id, r.chance(0.2) ? '' : r.pick(d.buses).id);
          const own = d.interfaces.flatMap((y) => y.revisions).find((y) => y.id === x.interfaceRevision);
          if (kind === 1 || !own?.inputs.length) return transmit(d, r.pick(d.messages).id, { bus: r.pick(d.buses).id }, n);
          const input = r.pick(own.inputs).id;
          const had = d.subscriptions.find((y) => y.device === x.id && y.input === input);
          return had ? changeSource(d, had.id, r.pick(d.messages).id) : subscribe(d, { messageId: r.pick(d.messages).id, device: x.id, input });
        }).project;
      }
      const ruled = withPorts(p, (i) => { const x = r.pick([[], ['CAN1'], ['CAN2'], ['CAN1', 'CAN2'], ['CAN9']]); given.set(i.id, x); return x; });
      const open = withPorts(p, () => []);
      const found = runChecks(ruled).findings;
      for (const s of design(ruled).subscriptions) {
        const at = `seed ${seed}, ${s.id}`;
        const reader = deviceOf(design(ruled), s.device)!.name!;
        const ends = (q: Project) => pathsTo(q, s.messageId, reader).flatMap((x) => x.to.map((e) => `${x.realization.id} ${e.name} ${e.portId}`)).sort();
        const takes = given.get(s.input ?? '') ?? [];
        const right = ends(open).filter((x) => !takes.length || takes.includes(x.split(' ')[2]));
        expect(ends(ruled), at).toEqual(right);
        const lost = ends(open).length > 0 && !right.length;
        const said = found.filter((f) => f.rule === 'routing-undelivered' && f.text.startsWith(`${reader} takes it for`) && f.targets[0].param === s.messageId);
        expect(said.length, at).toBe(lost ? 1 : 0);
        // What the reviews of upgrades and merges say agrees with it.
        if (lost) expect(instanceFindings(design(ruled)).some((f) => f.about === `${s.id}/port`), at).toBe(true);
        if (lost) barredOnes += 1; else if (right.length) through += 1;
      }
    }
    expect(barredOnes).toBeGreaterThan(30);
    expect(through).toBeGreaterThan(30);
  }, 60_000);
});

describe('the page of the LRU', () => {
  const page = (p: Project) => render(<Installation view={{ design: design(p), project: p, release: () => {}, run: () => { throw new Error('Nothing is changed here.'); } }} project={p} device={idOf(p, 'FCC-1')} />);
  const row = () => within(screen.getByRole('table', { name: 'Needs' })).getByRole('row', { name: /Air data 2/ });
  it('says Not delivered under Needs, and Delivered after the wiring', () => {
    const { unmount } = page(reading());
    expect(row().textContent).toContain('Not delivered');
    unmount();
    page(wired(reading(), 'CAN-A'));
    expect(row().textContent).toContain('Delivered on CAN-A');
  });
  it('puts sources that do not arrive at a port of the input in a group of their own', () => {
    page(wired(fourth(), 'CAN-C'));
    fireEvent.click(screen.getByRole('button', { name: 'Assign Air data 2' }));
    // It cannot be chosen, as no new source is taken that does not arrive (#311).
    const far = screen.getByRole('group', { name: 'Not available, so it cannot be chosen' });
    expect(within(far).getAllByRole('option').map((o) => o.textContent)).toEqual(expect.arrayContaining(['ADC-S.AirData_Status 1.2, on CAN-A: would arrive at port CAN1, and port CAN2 of FCC-1 is wired to CAN-C']));
    expect(within(far).queryByRole('option', { name: /ADC-R/ })).toBeNull();
  });
});
