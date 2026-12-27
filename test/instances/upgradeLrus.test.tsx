import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptDesign, withDesign } from '../../src/storage/records';
import { Shell } from '../../src/webview/App';
import { upgrade } from '../../src/webview/lib/instances/installations';
import { editDefinition, editInterface, release, reviseFrom } from '../../src/webview/lib/instances/revisions';
import type { Edited, InstanceDesign, NewId } from '../../src/webview/lib/instances/types';
import { currentRoute, navigate } from '../../src/webview/lib/router';
import { checksOf } from '../../src/webview/lib/shared';
import { newUpgrade, planOf, reviewUpgrade, upgradeProblems, type UpgradeDraft } from '../../src/webview/lib/upgradeLrus';
import { upgradeGuide } from '../../src/webview/lib/upgradeLrusSession';
import { sampleProject } from '../../src/webview/model/sample';
import { redundantExample } from '../../src/webview/model/sampleRedundant';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { done, giver } from './fixtures';

/* Change message step by step: a new revision of a message, its interfaces and its LRUs, as one edit. */

const p = redundantExample();
const start = keptDesign(p);
const [adc, fcc] = ['ADC-500 air data', 'FCC-700 air data'].map((n) => start.interfaces.find((x) => x.revisions[0].name === n)!.id);
const owner = start.definitions[0];
const frame = owner.revisions[0].encodings[0].frames[0].id;
const rate = `${frame} rate`;
const newId = giver(50000);
const run = (d: InstanceDesign, ...edits: ((d: InstanceDesign, newId: NewId) => Edited)[]) => edits.reduce((x, e) => done(e(x, newId)), d);
const last = (d: InstanceDesign, id: string) => [...d.interfaces, ...d.definitions].find((x) => x.id === id)!.revisions.at(-1)!.id;
const lrus = (d: InstanceDesign, id: string) => d.devices.filter((x) => d.interfaces.find((i) => i.id === id)!.revisions.some((r) => r.id === x.interfaceRevision)).map((x) => x.id);
const named = (d: InstanceDesign, name: string) => d.devices.find((x) => x.name === name)!.id;
const revise = (id: string, label: string) => (d: InstanceDesign, n: NewId) => reviseFrom(d, last(d, id), label, n);
const at100 = (d: InstanceDesign, n: NewId) => editDefinition(d, last(d, owner.id), (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, n);
const accept = (d: InstanceDesign, n: NewId) => editInterface(d, last(d, fcc), (c) => { for (const i of c.inputs) i.accepts.push(last(d, owner.id)); return c; }, n);
const send = (d: InstanceDesign, n: NewId) => editInterface(d, last(d, adc), (c) => { c.outputs[0].definition = last(d, owner.id); return c; }, n);
const move = (id: string, who?: string[]) => (d: InstanceDesign, n: NewId) => upgrade(d, who?.map((x) => named(d, x)) ?? lrus(d, id), last(d, id), n);
/** The way by hand, as the guide has it. */
const made = run(start, revise(owner.id, '1.3'), at100);
const byHand = run(made, revise(fcc, '1.1'), accept, revise(adc, '1.3'), send, move(fcc), move(adc));
const project = (d: InstanceDesign) => withDesign(p, d);
const errors = (x: Project) => checksOf(x).findings.filter((f) => f.level === 'Error').map((f) => f.text);

const draft = (x: Project, part: Partial<UpgradeDraft> = {}): UpgradeDraft => ({ ...newUpgrade(x), on: keptDesign(x).devices.map((y) => y.id), ...part });
const texts = (x: Project, d: UpgradeDraft) => { const all = upgradeProblems(d, planOf(x, d)); return [all[1], all[2], all[3]].map((y) => y.map((z) => z.text)); };

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (x: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); render(<ProjectProvider initial={x}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const heading = (name: string) => expect(screen.getByRole('heading', { level: 1, name })).toBeTruthy();
beforeEach(() => { upgradeGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); upgradeGuide.end(); vi.restoreAllMocks(); });

describe('the redundant example from 50 to 100 Hz', () => {
  it('gives the design of the way by hand, with no error on the way, and one Undo takes it back', () => {
    open(p, 'messages', undefined, { definition: owner.id });
    press('Change message step by step');
    heading('Say what changes');
    expect((screen.getByLabelText('Label of the new revision') as HTMLInputElement).value).toBe('1.3');
    type('Rate (Hz)', '100');
    press('Continue');
    heading('Let the descriptions send and accept it');
    expect(screen.getByText('It sends AirData_Status 1.3.')).toBeTruthy();
    expect(screen.getByText('Air data 1 and Air data 2 accept 1.3 besides what they accept now.')).toBeTruthy();
    press('Continue');
    const boxes = screen.getAllByRole('checkbox').map((x) => x.closest('label')!.textContent);
    expect(boxes).toEqual(['FCC-1 on 1.0', 'FCC-2 on 1.0', 'FCC-3 on 1.0', 'FCC-4 on 1.0', 'ADC-L on 1.2', 'ADC-C on 1.2', 'ADC-R on 1.2']);
    // Nobody moves without being chosen, and the review does not open before.
    expect(screen.getAllByRole<HTMLInputElement>('checkbox').filter((x) => x.checked)).toEqual([]);
    expect(screen.getByText('0 of 7 LRUs selected')).toBeTruthy();
    // Beside each LRU, what it affects, before the review (#381).
    const beside = () => screen.getAllByText(/^Affects \d+ receivers?\. \d+ names? at \S+ itself\.$/).map((x) => x.textContent!);
    expect(beside()).toHaveLength(7);
    expect(beside()).toContainEqual(expect.stringMatching(/^Affects 2 receivers\. 0 names at /));
    expect(beside()).toContainEqual(expect.stringMatching(/^Affects 0 receivers\. 6 names at /));
    press('Continue to review');
    expect(screen.getAllByText('Tick at least one LRU.').length).toBeGreaterThan(0);
    press('Select all');
    expect(screen.getByText('7 of 7 LRUs selected')).toBeTruthy();
    const told = screen.getAllByRole('checkbox').map((x) => { const row = x.closest('label')!; return [row.textContent!.split(' on ')[0], /(\d+) names? at \S+ itself\.$/.exec(row.parentElement!.nextElementSibling!.textContent!)![1]]; });
    press('Continue to review');
    // The numbers of the review agree.
    const touched = screen.getByRole('region', { name: 'Installed LRUs touched' });
    for (const [name, names] of told) {
      const summary = [...touched.querySelectorAll('summary')].find((x) => x.querySelector('strong')!.textContent === name)!;
      expect(/(\d+) names?/.exec(summary.textContent!)?.[1] ?? '0', name).toBe(names);
    }
    expect(screen.queryByRole('checkbox', { name: /^Apply with/ })).toBeNull();
    expect(screen.getAllByText(/% becomes .*%/).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByRole('region', { name: 'Installed LRUs touched' }).textContent).toContain('FCC-1');
    expect(now.project).toBe(p);
    press('Apply to working copy');
    expect(screen.getByRole('heading', { name: 'AirData_Status 1.3 is in the working copy' })).toBeTruthy();
    const got = keptDesign(now.project);
    // The records it makes have numbers of their own.
    const numbers = (d: InstanceDesign) => new Map([...d.definitions, ...d.interfaces].flatMap((x) => x.revisions.map((r): [string, string] => [r.id, `${x.id} ${r.label}`])));
    const plain = (d: InstanceDesign) => { let text = JSON.stringify([d.definitions, d.interfaces, d.devices, d.messages, d.realizations, d.subscriptions]); for (const [id, name] of numbers(d)) text = text.replaceAll(`"${id}"`, `"${name}"`); return JSON.parse(text); };
    expect(plain(got)).toEqual(plain(byHand));
    expect(errors(now.project)).toEqual(errors(p));
    expect(now.edits).toBe(1);
    expect([...got.definitions, ...got.interfaces].flatMap((x) => x.revisions.map((r) => r.state)).filter((x) => x === 'working')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Open ADC-500 air data 1.3' })).toBeTruthy();
    press('Undo this upgrade');
    expect(now.project).toBe(p);
  });
  it('begins from an interface and from the next steps as well', () => {
    open(p, 'devices', undefined, { interface: fcc });
    press('Change message step by step');
    expect(upgradeGuide.current()!.draft.definition).toBe(owner.id);
    cleanup(); upgradeGuide.end();
    open(project(made), 'messages', undefined, { definition: owner.id, revision: last(made, owner.id) });
    fireEvent.click(within(screen.getByRole('region', { name: 'Next steps' })).getByRole('button', { name: 'Change message step by step' }));
    expect(upgradeGuide.current()!.draft.to).toBe(last(made, owner.id));
  });
  it('is not offered where no LRU sends a message by an interface', () => {
    open(sampleProject(), 'messages');
    expect(screen.queryByRole('button', { name: 'Change message step by step' })).toBeNull();
  });
});

describe('signals and layout', () => {
  it('are changed on Messages, and the draft goes on with the revision that was made there', () => {
    open(p, 'messages', undefined, { definition: owner.id });
    press('Change message step by step');
    press('Change signals or layout on Messages');
    expect(currentRoute().param).toBe(p.messages[0].id);
    act(() => { now.update((x) => withDesign(x, made)); });
    press('Back to the draft');
    heading('Say what changes');
    press('Check against the project now');
    expect(screen.getByText('AirData_Status 1.3 was made in the meantime. This upgrade now goes to it.')).toBeTruthy();
    expect(upgradeGuide.current()!.draft.to).toBe(last(made, owner.id));
    press('Continue');
    heading('Let the descriptions send and accept it');
  });
});

describe('a draft that already goes to a new revision', () => {
  const two = run(made, (d, n) => reviseFrom(d, d.definitions[0].revisions[0].id, '1.4', n));
  it('goes on with the one made on Messages only if it was left for that, and says what that one lacks', () => {
    open(project(made), 'messages', undefined, { definition: owner.id });
    fireEvent.click(screen.getAllByRole('button', { name: 'Change message step by step' })[0]);
    expect(screen.getByText(/1\.2 is released, so press Change 1\.3 there when it is offered\. This upgrade goes to 1\.3, with your change\.$/)).toBeTruthy();
    expect(screen.queryByText(/It does not have what is new/)).toBeNull();
    const { rebase } = upgradeGuide.rules;
    const x = upgradeGuide.current()!.draft;
    expect(rebase(project(two), x).draft.to).toBe(last(made, owner.id));
    const { draft: after } = rebase(project(two), { ...x, waits: true });
    expect([after.to, after.waits]).toEqual([last(two, owner.id), undefined]);
  });
  it('stays with the revision in work that is changed on Messages', () => {
    open(project(made), 'messages', undefined, { definition: owner.id });
    fireEvent.click(screen.getAllByRole('button', { name: 'Change message step by step' })[0]);
    press('Change signals or layout on Messages');
    const box = screen.getByLabelText(/^Frame ID of/) as HTMLInputElement;
    fireEvent.change(box, { target: { value: '0x199' } });
    fireEvent.blur(box);
    press('Change 1.3, which is in work');
    expect(currentRoute().target).toEqual({ definition: owner.id, revision: last(made, owner.id) });
    press('Back to the draft');
    press('Check against the project now');
    expect(screen.queryByText(/was made in the meantime/)).toBeNull();
    expect(upgradeGuide.current()!.draft.to).toBe(last(made, owner.id));
  });
  it('says what a released one has that a revision made on Messages would lack', () => {
    open(project(run(made, (d) => release(d, last(made, owner.id), 'A', '2026-01-01'))), 'messages', undefined, { definition: owner.id });
    fireEvent.click(screen.getAllByRole('button', { name: 'Change message step by step' })[0]);
    expect(screen.getByText('That revision is made from 1.2. It does not have what is new in 1.3.')).toBeTruthy();
  });
  it('is kept when the workbench is closed', () => {
    const at = { opening: {}, folder: '/a' };
    upgradeGuide.open(p, at, { origin: { screen: 'messages' } });
    upgradeGuide.edit((x) => ({ ...x, typed: { [rate]: '100' } }));
    const kept = JSON.parse(JSON.stringify(upgradeGuide.kept(upgradeGuide.current()!)));
    upgradeGuide.end();
    expect(upgradeGuide.restore(kept, p, at)).toBe(true);
    expect(upgradeGuide.current()!.draft.typed).toEqual({ [rate]: '100' });
  });
});

describe('one LRU of several', () => {
  it('moves alone, and the others stay as they are', () => {
    const x = draft(project(made), { on: [named(start, 'FCC-1')] });
    const r = reviewUpgrade(project(made), x);
    expect([r.blocking, r.plan.moved]).toEqual([[], [named(start, 'FCC-1')]]);
    const [was, is] = [made, keptDesign(r.candidate)].map((d) => d.devices.filter((y) => y.name !== 'FCC-1'));
    expect(is).toEqual(was);
    expect(keptDesign(r.candidate).subscriptions).toEqual(made.subscriptions);
  });
  it('is not chosen by a draft from before, which held those that were not ticked', () => {
    const at = { opening: {}, folder: '/a' };
    upgradeGuide.open(p, at, { origin: { screen: 'messages' } });
    upgradeGuide.edit((x) => ({ ...x, typed: { [rate]: '100' } }));
    const kept = JSON.parse(JSON.stringify(upgradeGuide.kept(upgradeGuide.current()!)));
    upgradeGuide.end();
    for (const x of [kept.draft, kept.initial]) { delete x.on; x.off = []; }
    expect(upgradeGuide.restore(kept, p, at)).toBe(true);
    expect(upgradeGuide.current()!.draft).toMatchObject({ on: [], typed: { [rate]: '100' } });
    expect(upgradeGuide.current()!.draft).not.toHaveProperty('off');
  });
});

describe('a revision of an interface that is there already', () => {
  const half = run(made, revise(fcc, '1.1'), move(fcc, ['FCC-1']));
  it('is used, and says which LRUs have it and change too', () => {
    const plan = planOf(project(half), draft(project(half)));
    const party = plan.parties.find((x) => x.owner.id === fcc)!;
    expect([party.way.to, party.fits, party.has]).toEqual([last(half, fcc), false, ['FCC-1']]);
    expect(plan.along).toEqual([named(half, 'FCC-1')]);
    const r = reviewUpgrade(project(half), draft(project(half)));
    expect(r.blocking).toEqual([]);
    expect(errors(r.candidate)).toEqual(errors(p));
    expect(keptDesign(r.candidate).interfaces.map((x) => x.revisions.length)).toEqual([2, 2]);
    open(project(half), 'messages', undefined, { definition: owner.id });
    press('Change message step by step');
    press('Continue');
    expect(screen.getByText('FCC-1 has this revision already, and changes too.')).toBeTruthy();
  });
  it('is used as it is where it fits, also when it is released, and otherwise a new one can be asked for', () => {
    const ready = run(made, revise(fcc, '1.1'), accept, (d) => release(d, last(d, owner.id), 'A', '2026-01-01'), (d) => release(d, last(d, fcc), 'A', '2026-01-01'));
    const party = (x: UpgradeDraft) => planOf(project(ready), x).parties.find((y) => y.owner.id === fcc)!;
    expect(party(draft(project(ready)))).toMatchObject({ fits: true, way: { to: last(ready, fcc) } });
    const fresh = draft(project(ready), { ways: { [fcc]: { to: '', label: '2' } } });
    expect(party(fresh).way).toEqual({ to: '', label: '2' });
    expect(keptDesign(reviewUpgrade(project(ready), fresh).candidate).interfaces.find((x) => x.id === fcc)!.revisions.map((r) => r.label)).toEqual(['1.0', '1.1', '2']);
  });
});

describe('what is missing or wrong', () => {
  it('is said at its step', () => {
    expect(texts(p, draft(p))[0]).toEqual(['Nothing is new in this revision yet. Change a value, or choose a revision that has the change.']);
    expect(texts(p, draft(p, { typed: { [rate]: '0' } }))[0]).toEqual(['Enter a rate above zero.']);
    expect(texts(p, draft(p, { typed: { [rate]: '100' }, label: '1.2' }))[0]).toEqual(['There is a revision 1.2 already. Choose another label.']);
    expect(texts(p, draft(p, { typed: { [rate]: '100' }, ways: { [adc]: { label: '1.2' } } }))[1]).toEqual(['ADC-500 air data: There is a revision 1.2 already. Choose another label.']);
    expect(texts(p, draft(p, { typed: { [rate]: '100' }, on: [] }))).toEqual([[], [], ['Tick at least one LRU.']]);
    expect(texts(project(byHand), draft(project(byHand)))[0]).toEqual(['Every LRU with a description is on 1.3 already. Choose another revision, or change a value.']);
    expect(texts(p, draft(p, { typed: { [rate]: '100' } }))).toEqual([[], [], []]);
  });
  it('names receivers that are not ticked, and holds the errors back until they are accepted', () => {
    const x = draft(p, { typed: { [rate]: '100' }, on: lrus(start, adc) });
    const r = reviewUpgrade(p, x);
    expect(r.plan.behind.flatMap((y) => y.lrus)).toEqual(['FCC-1', 'FCC-2', 'FCC-3', 'FCC-4']);
    expect(r.evidence).toBeTruthy();
    // Receivers alone can go ahead.
    expect(reviewUpgrade(p, { ...x, on: lrus(start, fcc) }).evidence).toBeUndefined();
  });
  it('leaves LRUs without an interface out, and says so', () => {
    const d = structuredClone(start);
    const right = d.devices.find((x) => x.name === 'ADC-R')!;
    delete right.interfaceRevision;
    delete d.messages.find((m) => m.publisher === right.id)!.output;
    const r = reviewUpgrade(project(d), draft(project(d), { typed: { [rate]: '100' } }));
    expect(r.plan.free).toEqual(['ADC-R']);
    expect(r.blocking).toEqual([]);
    const after = keptDesign(r.candidate);
    expect(after.messages.map((m) => m.definition === last(after, owner.id))).toEqual([true, true, false]);
  });
});
