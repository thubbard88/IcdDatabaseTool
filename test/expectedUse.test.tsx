import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { editRecords } from '../src/webview/lib/editRecords';
import { signalBindingsOf } from '../src/webview/lib/bindings/bound';
import { pathsAt, valuesOf } from '../src/webview/lib/bindings/resolve/values';
import { generateHeader } from '../src/webview/lib/codegen';
import { choicesOf, valueRowsOf } from '../src/webview/lib/endToEndPath';
import { healthOf } from '../src/webview/lib/health';
import { receiveRows } from '../src/webview/lib/receives';
import { deliveriesOf, requirementsOf } from '../src/webview/lib/shared';
import { availability } from '../src/webview/lib/eligibility';
import { forSenderOnly, alsoExpected } from '../src/webview/lib/expected/ownCopy';
import { addressKey, lookUp, newInstall, readersFor, reviewInstall, sentBy, sourcesFor } from '../src/webview/lib/installLru';
import { edit } from '../src/webview/lib/instances/edit';
import { addDefinition, editDefinition, editInterface } from '../src/webview/lib/instances/revisions';
import { subscribe } from '../src/webview/lib/instances/subscriptions';
import type { DefinitionContent, Edited, InstanceDesign, NewId } from '../src/webview/lib/instances/types';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { ADAHRS, CAS, twoPaths } from './lruFirstFixture';

/* What an input expects, held against what comes, in lists, edits and Checks (issue #370). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const design = (p: Project) => designOfStored(kept(p));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const change = (p: Project, f: (d: InstanceDesign, newId: NewId) => Edited): Project => { const x = editRecords(p, f); expect(x.result.problems).toEqual([]); return x.project; };
const findings = (p: Project) => runChecks(p).findings.filter((f) => /^instance-input:.*\/(revision|wire)$/.test(f.id));

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const airOf = (d: InstanceDesign) => d.definitions.find((x) => x.revisions[0].name === 'AirData')!.revisions[0];
const fccOf = (d: InstanceDesign) => d.interfaces.find((x) => x.revisions[0].name.startsWith('FCC'))!.revisions[0];
/** The FCC accepts a definition of its own in place of that of the sender, with a change in it. */
function expecting(p: Project, work: (c: DefinitionContent) => void = () => {}): Project {
  const { id: _i, label: _l, state: _s, ...content } = structuredClone(airOf(design(p)));
  for (const e of content.encodings) { e.id = ''; for (const f of e.frames) f.id = ''; }
  work(content);
  const q = change(p, (d, newId) => addDefinition(d, content, '1.0', newId));
  const made = design(q).definitions.at(-1)!.revisions[0].id;
  return change(q, (d, newId) => editInterface(d, fccOf(d).id, (c) => ({ ...c, inputs: c.inputs.map((i) => ({ ...i, accepts: [made] })) }), newId));
}
const without = (p: Project, device: string) => change(p, (d) => edit(d, (next) => { const id = next.devices.find((x) => x.name === device)!.id; next.subscriptions = next.subscriptions.filter((s) => s.device !== id); }));
const message = (p: Project) => p.messages[0].id;

describe('a message that is the same on the wire', () => {
  it('is accepted under another record, by lists, edits and Checks', () => {
    const p = expecting(twoPaths());
    expect(findings(p)).toEqual([]);
    const free = without(p, 'FCC-A');
    expect(availability(free, 'FCC-A', message(free))).toMatchObject({ available: true, reasons: [] });
    const fcc = design(free).devices.find((x) => x.name === 'FCC-A')!.id;
    const joined = change(free, (d) => subscribe(d, { messageId: message(free), device: fcc, input: fccOf(d).inputs[0].id }));
    expect(findings(joined).filter((f) => f.devices.includes('FCC-A') && f.id.includes('revision'))).toEqual([]);
    show(p, 'devices', 'FCC-A', { show: 'receives' });
    expect(document.body.textContent).toContain('Same on the wire as Air data L expects');
  });

  it('is followed like the one that is named: names in software, End to end, code, requirements and Health', () => {
    const [named, same] = [twoPaths(), expecting(twoPaths())];
    const read = (p: Project) => ({
      paths: choicesOf(p, 'FCC-A', CAS).map((c) => [c.sender, c.receiver, c.route?.realization.id, valueRowsOf(p, c)]),
      values: valuesOf(p).map((v) => [v.device.id, v.signal.id, pathsAt(p, v)]),
      bindings: signalBindingsOf(p),
      code: p.buses.map((b) => generateHeader(p, b.name, 'c', 'raw').definitions),
      requirements: requirementsOf(p),
      health: healthOf(p, runChecks(p), deliveriesOf(p)).rows,
    });
    expect(read(named).paths.length).toBeGreaterThan(1);
    expect(read(same)).toEqual(read(named));
  });
  it('is not where the places of the signals are not stated, as nobody can say it then', () => {
    const p = expecting(twoPaths(), (c) => { for (const e of c.encodings) for (const f of e.frames) delete f.layout; });
    expect(findings(p).every((f) => f.level === 'Error' && / does not accept .+; it accepts /.test(f.text))).toBe(true);
    expect(findings(p).length).toBeGreaterThan(0);
    const free = without(p, 'FCC-A');
    expect(availability(free, 'FCC-A', message(free)).reasons[0].text).toMatch(/^No input of FCC-A accepts AirData 1\.0\. Its interface is/);
  });
  it('is told for each path by what differs there', () => {
    const p = without(expecting(twoPaths(), (c) => { c.encodings[0].frames[0].rateHz = 100; c.encodings[1].frames[0].address = '0x321'; }), 'FCC-A');
    const why = (q: Project) => receiveRows(q, 'FCC-A').filter((r) => r.message.id === message(q)).map((r) => [r.bus, r.reasons.flatMap((x) => x.wire?.rows.filter((y) => !y.same).map((y) => y.label) ?? [])]);
    expect(why(p)).toEqual([['A429-TX3', ['Rate']], ['CAN-A', ['ID']]]);
    const one = without(expecting(twoPaths(), (c) => { c.encodings[1].frames[0].address = '0x321'; }), 'FCC-A');
    expect(receiveRows(one, 'FCC-A')[0].reasons[0].text).toMatch(/expects on CAN-A\.$/);
  });
  it('is judged at the ports that the input takes, and not at others of the unit', () => {
    const p = change(expecting(twoPaths(), (c) => { c.encodings.find((e) => e.frames[0].address === '0x18F')!.frames[0].address = '0x500'; }), (d, newId) => editInterface(d, fccOf(d).id, (c) => ({ ...c, inputs: c.inputs.map((i) => ({ ...i, ports: ['RX1', 'RX2', 'RX3'] })) }), newId));
    expect(findings(p)).toEqual([]);
  });
  it('is not when one field differs, and every list says which, with both values and both ways', () => {
    const p = expecting(twoPaths(), (c) => { c.encodings[0].frames[0].layout!.fields.find((f) => f.signalId)!.code = { ...(c.encodings[0].frames[0].layout!.fields.find((f) => f.signalId)!.code as object), scale: 0.125 } as never; });
    const [f] = findings(p);
    expect(f).toMatchObject({ level: 'Error' });
    expect(f.text).toContain('Scale 0.0625 kt per count, expected 0.125 kt per count.');
    expect(f.wire!.rows.filter((x) => !x.same)).toMatchObject([{ label: 'Scale', sent: '0.0625 kt per count', expected: '0.125 kt per count' }]);
    const free = without(p, 'FCC-A');
    expect(availability(free, 'FCC-A', message(free)).reasons).toMatchObject([{ kind: 'revision', text: expect.stringMatching(/^No input of FCC-A accepts AirData 1\.0: it differs from what Air data/) }]);
    show(p, 'devices', 'FCC-A', { show: 'receives' });
    const [table] = screen.getAllByRole('table', { name: /sent and expected$/ });
    expect(within(table).getAllByRole('row').slice(1).map((r) => [...r.children].map((c) => c.textContent))).toEqual([['[Calibrated Airspeed] · Scale', '0.0625 kt per count', '0.125 kt per count', 'Mismatch']]);
    expect(screen.getAllByRole('link', { name: /^Open the sender/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: /^Open what is expected/ }).length).toBeGreaterThan(0);
  });
});

describe('installing an LRU', () => {
  const start = (p: Project, revision: string, name: string, wires: Record<string, string>) => {
    const x = newInstall(p, { revision, name, title: 'One more' });
    const buses = Object.fromEntries(p.buses.map((b) => [b.name, b.id!]));
    return { ...x, lrus: x.lrus.map((l) => ({ ...l, wires: Object.fromEntries(Object.entries(wires).map(([port, bus]) => [port, buses[bus]])) })) };
  };
  it('offers a source that is the same on the wire, and none that differs', () => {
    const offered = (p: Project) => {
      const x = start(p, fccOf(design(p)).id, 'FCC-E', { CAN1: 'CAN-A' });
      const at = lookUp(p, x);
      return { x, at, all: sourcesFor(at, x, sentBy(at, x), x.lrus[0], at.own!.inputs[0]) };
    };
    const p = expecting(twoPaths());
    const { x, at, all } = offered(p);
    expect(all.map((c) => c.key)).toContain(message(p));
    const r = reviewInstall(p, { ...x, lrus: [{ ...x.lrus[0], sources: { [at.own!.inputs[0].id]: message(p) } }] });
    expect(r.blocking).toEqual([]);
    expect(design(r.candidate).subscriptions).toHaveLength(design(p).subscriptions.length + 1);
    expect(offered(expecting(twoPaths(), (c) => { for (const e of c.encodings) for (const f of e.frames) f.address = '0x7'; })).all.map((c) => c.key)).not.toContain(message(p));
  });
  it('offers a receiver that expects the same on the wire, and Review says why where the LRU sends it with another ID', () => {
    const p = change(without(expecting(twoPaths()), 'FCC-A'), (d, newId) => editInterface(d, d.interfaces[0].revisions[0].id, (c) => ({ ...c, outputs: c.outputs.map((o) => ({ ...o, configurable: ['address'] })) }), newId));
    const x = start(p, design(p).interfaces[0].revisions[0].id, 'ADAHRS-Z', { CAN1: 'CAN-A' });
    const at = lookUp(p, x);
    const output = at.own!.outputs[0];
    const reader = readersFor(at, x, sentBy(at, x), x.lrus[0], output).find((c) => c.label === `FCC-A, ${fccOf(design(p)).inputs[0].name}`)!;
    const [sent] = sentBy(at, x);
    const as = (addresses: Record<string, string>) => reviewInstall(p, { ...x, lrus: [{ ...x.lrus[0], sends: { [output.id]: { readers: [reader.key], addresses } } }] }).blocking.map((b) => b.problem.text).join(' ');
    expect(as({})).not.toContain('accept');
    expect(as({ [addressKey(sent.port, sent.encoding.frames[0].id)]: '0x2A8' })).toContain('Air data L of FCC-A does not accept ADAHRS-Z.AirData revision 1.0 (frame ID 0x2A8); it accepts AirData revision 1.0 (frame ID 0x18F).');
  });
});

describe('an ID that one LRU has of its own', () => {
  const own = (p: Project) => change(p, (d) => edit(d, (next) => { next.realizations.find((r) => r.bus === next.buses.find((b) => b.name === 'CAN-A')!.id)!.frames[0].address = '0x320'; }));
  it('is told where a receiver expects that of the definition', () => {
    expect(findings(twoPaths())).toEqual([]);
    const all = findings(own(twoPaths()));
    // Nobody sends the ID that it waits for, so nothing arrives.
    expect(all).toMatchObject([{ level: 'Error', devices: ['FCC-A'], text: 'ADAHRS-L.AirData does not come as FCC-A expects it at Air data L. ID 0x320, expected 0x18F.' }]);
  });
  it('is one finding for one cause, however many read it', () => {
    const p = change(twoPaths(), (d) => edit(d, (next) => { next.realizations.find((r) => r.bus === next.buses.find((b) => b.name === 'A429-TX4')!.id)!.frames[0].rateHz = 20; }));
    expect(findings(p)).toMatchObject([{ level: 'Warning', devices: ['FCC-A', 'FCC-B', 'FCC-C', 'FCC-D'], text: 'ADAHRS-C.AirData does not come as FCC-A, FCC-B, FCC-C and FCC-D expect it. label 206: Rate 20 Hz, expected 50 Hz.' }]);
  });
  it('is no finding where another LRU has the ID of the definition on the same bus', () => {
    const p = redundantExample();
    const second = change(p, (d) => edit(d, (next) => { next.realizations[1].bus = next.realizations[0].bus; next.realizations[1].frames[0].address = '0x190'; }));
    expect(findings(second)).toEqual([]);
    const alone = change(p, (d) => edit(d, (next) => { next.realizations[1].frames[0].address = '0x190'; }));
    expect(findings(alone)).toMatchObject([{ level: 'Error', text: expect.stringContaining('ID 0x190, expected 0x18F.') }]);
  });
  it('is compared with the ID that the unit is strapped to, where each has its own', () => {
    const p = own(twoPaths());
    const strapped = (address?: string) => change(p, (d) => edit(d, (next) => {
      const input = fccOf(next).inputs[0];
      input.configurable = ['address'];
      const fcc = next.devices.find((x) => x.name === 'FCC-A')!;
      if (address) fcc.strapped = [{ input: input.id, address }];
    }));
    // Nobody said which it is: not judged, and said.
    expect(findings(strapped())).toEqual([]);
    expect(runChecks(strapped()).findings.some((f) => f.level === 'Info' && f.text.includes('The ID that FCC-A is strapped to for Air data L is not stated'))).toBe(true);
    expect(findings(strapped('0x320'))).toEqual([]);
    expect(findings(strapped('0x2A8'))).toMatchObject([{ level: 'Error', text: expect.stringContaining('strapped to 0x2A8. ID 0x320, expected 0x2A8.') }]);
  });
});

describe('an edit of what a sender sends and somebody else expects', () => {
  const faster = (d: InstanceDesign, newId: NewId) => editDefinition(d, airOf(d).id, (c) => ({ ...c, encodings: c.encodings.map((e) => ({ ...e, frames: e.frames.map((f) => ({ ...f, rateHz: 25 })) })) }), newId);
  it('can be made for the sender alone, and the expectation stays', () => {
    const p = twoPaths();
    const before = design(p);
    expect(alsoExpected(before, editRecords(p, faster).result.design)).toMatchObject([{ by: ['Flight Control Computer'] }]);
    const after = design(change(p, forSenderOnly(faster)));
    expect(after.definitions).toHaveLength(before.definitions.length + 1);
    expect(airOf(after)).toEqual(airOf(before));
    const copy = after.definitions.at(-1)!.revisions[0];
    expect(copy.encodings[0].frames[0].rateHz).toBe(25);
    expect(after.messages.every((m) => m.definition === copy.id)).toBe(true);
    expect(after.realizations.every((r) => copy.encodings.some((e) => e.id === r.encodingId && r.frames.every((f) => e.frames.some((g) => g.id === f.of))))).toBe(true);
    expect(findings(change(p, forSenderOnly(faster)))[0].text).toContain('Rate 25 Hz, expected 50 Hz.');
  });
  it('says so first in the preview, with the copy beside it', () => {
    show(twoPaths(), 'descriptions', undefined, { type: ADAHRS, tab: 'sends' });
    const before = design(store.project);
    fireEvent.click(screen.getByRole('button', { name: 'Add word on A429-TX1' }));
    const form = screen.getByRole('form', { name: /^Add a word/ });
    const set = (label: string, value: string) => fireEvent.change(within(form).getByLabelText(label), { target: { value } });
    set('Label, octal', '310'); set('Rate (Hz)', '50'); set('First data bit', '11'); set('Scale, per count', '1');
    set('Name of the new signal', 'Vertical Speed'); set('Minimum', '0'); set('Maximum', '100');
    fireEvent.click(within(form).getByRole('button', { name: 'Save word' }));
    const ask = screen.getByRole('region', { name: 'Preview of the change' });
    expect(ask.textContent).toContain('Flight Control Computer expects AirData 1.0 as it is now. This edit changes that too.');
    fireEvent.click(within(ask).getByRole('button', { name: 'Give the sender its own copy' }));
    const after = design(store.project);
    expect(airOf(after)).toEqual(airOf(before));
    expect(after.definitions).toHaveLength(before.definitions.length + 1);
    act(() => store.undo());
    expect(design(store.project)).toEqual(before);
  });
});
