import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { emptyRealization, proposeAssignment } from '../src/webview/lib/autoAssign';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader } from '../src/webview/lib/codegen';
import { addressProblem, frameAddress, frameLabel, frameName, frameProblem, layoutSignals, realizationTitle } from '../src/webview/lib/frames';
import { busByName } from '../src/webview/lib/routing';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Frame, Project } from '../src/webview/model/types';
import { Messages } from '../src/webview/screens/Messages';

const RATES = 'ICD-MSG-0143';
const TX3 = 'A429-TX3';
const layout206 = () => structuredClone(sampleProject().realizations.find((r) => r.id === 'ICD-PHY-0302')!.frames[0].layout!);

/** The sample with AirData_Rates also on a bus, in one frame that has a layout, so it can reach the header. */
function withRates(frame: Partial<Frame> = {}, bus = TX3): Project {
  const p = sampleProject();
  const r = emptyRealization(p, RATES, bus, 20);
  r.frames[0] = { ...r.frames[0], layout: layout206(), signalIds: layoutSignals(layout206()), code: { name: 'Rates_Word', bytes: 4 }, ...frame };
  return { ...p, realizations: [...p.realizations, r] };
}
const newest = (p: Project) => p.realizations.at(-1)!;
const frameOf = (p: Project) => newest(p).frames[0];
const addressFindings = (p: Project) => runChecks(p).findings.filter((f) => f.rule.startsWith('address') && f.targets.some((t) => t.target?.frame === frameOf(p).id));
const headerOf = (p: Project, bus = TX3) => {
  const h = generateHeader(p, bus, 'c', 'values');
  return { definition: h.definitions.find((d) => d.frameId === frameOf(p).id)!, message: h.context.messages.find((m) => m.icd_id === newest(p).id) };
};

let project: Project;
let undo: () => void;
function Spy() {
  const s = useProject();
  project = s.project;
  undo = s.undo;
  return null;
}
function open(p: Project) {
  render(<ProjectProvider initial={p}><Spy /><Messages param={newest(p).messageId} target={{ realization: newest(p).id }} /></ProjectProvider>);
  return screen.getByRole('textbox', { name: new RegExp(`ID on the bus of .*${frameOf(p).id}`) }) as HTMLInputElement;
}
const type = (box: HTMLInputElement, value: string) => {
  fireEvent.change(box, { target: { value } });
  fireEvent.keyDown(box, { key: 'Enter' });
};
const summary = () => within(document.querySelector<HTMLElement>('dl.frame-head')!).getByText('Label').nextElementSibling!.textContent;

describe('an ARINC 429 label typed in the ID box', () => {
  it.each(['206', '0206'])('%s is octal label 206, and is reported as already used', (typed) => {
    const box = open(withRates());
    type(box, typed);
    expect(frameOf(project)).toMatchObject({ label: '206', address: '0206' });
    expect(box.value).toBe('0206');
    expect(addressFindings(project).map((f) => f.text)).toEqual(['Label 206: 0206 is already used by AirData_Status on A429-TX3, with the same SDI 01.']);
  });

  it('shows the same label in the title, the summary and the header', () => {
    const box = open(withRates());
    type(box, '210');
    expect(screen.getByText(`${TX3} · label 210 · ${newest(project).id}`)).toBeTruthy();
    expect(summary()).toBe('210');
    expect(headerOf(project).definition.notes).toEqual([]);
    expect(headerOf(project).message).toMatchObject({ name: 'Rates_Word', id: '0210' });
    expect(headerOf(project).definition.title).toBe('AirData_Rates, label 210');
    expect(addressFindings(project)).toEqual([]);
  });

  it.each([['377', '377'], ['0', '000'], ['6', '006'], ['0377', '377']])('accepts %s', (typed, label) => {
    const box = open(withRates());
    type(box, typed);
    expect(frameOf(project)).toMatchObject({ label, address: `0${label}` });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(['400', '8', '0400', '0x86', '198', 'abc'])('refuses %s, says labels are octal, and stores nothing', (typed) => {
    const box = open(withRates());
    type(box, typed);
    expect(screen.getByRole('alert').textContent).toMatch(/octal/);
    expect(frameOf(project).label).toBeUndefined();
    expect(frameOf(project).address).toBeUndefined();
  });

  it('gives an octal example in the empty box', () => {
    expect(open(withRates()).placeholder).toBe('206');
  });

  it('changes label and address together, with the names made from the label, in one Undo step', () => {
    const box = open(withRates({ label: '206', address: '0206', code: { name: 'Label_206', bytes: 4 } }));
    type(box, '210');
    expect(frameOf(project)).toMatchObject({ label: '210', address: '0210', code: { name: 'Label_210' } });
    expect(frameOf(project).layout!.fields.find((f) => f.tag === 'LBL')!.detail).toBe('bits 1–8 · octal 210');
    act(() => undo());
    expect(frameOf(project)).toMatchObject({ label: '206', address: '0206', code: { name: 'Label_206' } });
  });

  it('clears both when the box is emptied', () => {
    const box = open(withRates({ label: '210', address: '0210' }));
    type(box, '');
    expect(frameOf(project).label).toBeUndefined();
    expect(frameOf(project).address).toBeUndefined();
  });

  it('does not store the same label again in another form', () => {
    const start = withRates({ label: '210' });
    const box = open(start);
    type(box, '210');
    expect(box.value).toBe('0210');
    expect(frameOf(project)).toBe(frameOf(start));
  });
});

describe('labels saved before', () => {
  const bus = busByName(sampleProject(), TX3)!;

  it.each<[string, Partial<Frame>, RegExp]>([
    ['a plain number', { address: '206' }, /saved as the plain number 206.*316.*206/],
    ['a plain number beside the same label', { label: '206', address: '206' }, /label 206.*plain number 206.*316/],
    ['a plain number that is not octal', { address: '198' }, /saved as the plain number 198.*306/],
    ['a label and an address that differ', { label: '206', address: '0210' }, /label 206.*0210, which is label 210/],
    ['a label that differs from a hex address', { label: '206', address: '0x87' }, /label 206.*0x87, which is label 207/],
    ['a name that is not a label', { label: 'Rates', address: '0210' }, /Rates.*0210, which is label 210/],
  ])('%s is a finding that says what to do, not a guess', (_what, frame, text) => {
    const p = withRates(frame);
    const f = frameOf(p);
    const [found, ...others] = addressFindings(p);
    expect(others).toEqual([]);
    expect(found.level).toBe('Error');
    expect(found.text).toMatch(text);
    expect(found.text).toMatch(/Type the right label, in octal, in ID on the bus\.$/);
    // Nothing states a label that is in doubt, and the header leaves the frame out.
    expect(frameLabel(bus, f)).toBeUndefined();
    expect(frameAddress(bus, f)).toBeUndefined();
    expect(frameName(bus, f)).toBe('');
    expect(realizationTitle(p, newest(p))).toContain('label ?');
    expect(headerOf(p).definition.state).toBe('blocked');
    expect(headerOf(p).definition.notes).toContain(frameProblem(bus, f));
    expect(headerOf(p).message).toBeUndefined();
    // It has an ID, only one in doubt, so it is not counted as having none.
    expect(runChecks(p).unassessed.some((x) => x.item === TX3 && /no frame ID/.test(x.text))).toBe(false);
  });

  it('is left alone until a label is typed, which settles it', () => {
    const start = withRates({ label: '206', address: '0210', code: { name: 'Label_206', bytes: 4 } });
    const box = open(start);
    expect(box.value).toBe('');
    expect(screen.getByRole('alert').textContent).toMatch(/0210, which is label 210/);
    fireEvent.blur(box);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(frameOf(project)).toBe(frameOf(start));
    type(box, '210');
    expect(frameOf(project)).toMatchObject({ label: '210', address: '0210', code: { name: 'Label_210' } });
    expect(addressFindings(project)).toEqual([]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each<[string, Partial<Frame>]>([
    ['label alone', { label: '210' }], ['octal address alone', { address: '0210' }], ['both', { label: '210', address: '0210' }], ['hex address that agrees', { label: '210', address: '0x88' }],
  ])('%s reads as label 210 everywhere', (_what, frame) => {
    const p = withRates(frame);
    expect(addressFindings(p)).toEqual([]);
    expect(realizationTitle(p, newest(p))).toContain('label 210');
    expect(frameName(bus, frameOf(p))).toBe('label 210');
    expect(headerOf(p).message).toMatchObject({ id: '0210' });
    open(p);
    expect(summary()).toBe('210');
  });
});

describe('IDs on other buses', () => {
  it('are read and stored as typed on CAN', () => {
    const box = open(withRates({ payloadBytes: 4 }, 'CAN-A'));
    expect(box.placeholder).toBe('0x18F');
    type(box, '206');
    expect(frameOf(project).address).toBe('206');
    expect(frameOf(project).label).toBeUndefined();
    expect(headerOf(project, 'CAN-A').definition.notes).toEqual([]);
    expect(headerOf(project, 'CAN-A').message).toMatchObject({ id: '206' });
    // The sample's 0x18F is 399.
    type(box, '399');
    expect(addressFindings(project).map((f) => f.text)).toEqual(['399 is already used by AirData_Status on CAN-A.']);
    type(box, '0x800');
    expect(screen.getByRole('alert').textContent).toBe('Frame ID 0x800 is above the largest value, 0x7FF.');
  });

  it('are judged as before on Ethernet', () => {
    const bus = busByName(sampleProject(), 'ETH-AV1');
    expect(['0x008E', '400', '8', '0206'].map((x) => addressProblem(bus, x))).toEqual([undefined, undefined, undefined, undefined]);
    expect(addressProblem(bus, 'abc')).toBe('Message ID abc is not a number. Use a form such as 0x18F or 399.');
    expect(frameAddress(bus, { id: 'x', rateHz: 1, address: '206' })).toBe('206');
  });
});

describe('auto-assign beside labels stored only as an address', () => {
  it('does not hand out a label that is taken', () => {
    const p = sampleProject();
    p.roles[RATES] = { ...p.roles[RATES], EICAS: 'S' };
    const labels = (q: typeof p) => proposeAssignment(q, RATES, { buses: [TX3] }).realizations.flatMap((r) => r.realization.frames.map((f) => f.label));
    const first = labels(p)[0]!;
    expect(first).toMatch(/^[0-7]{3}$/);
    p.realizations.find((r) => r.id === 'ICD-PHY-0302')!.frames.push({ id: 'OLD', rateHz: 1, address: `0${first}` });
    expect(labels(p)).not.toContain(first);
  });
});
