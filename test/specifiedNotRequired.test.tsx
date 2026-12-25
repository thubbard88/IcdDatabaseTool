import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { likeSignal } from '../src/webview/lib/descriptions/duplicate';
import { packingsOf, definitionState, unavailableSubscriptions } from '../src/webview/lib/eligibility';
import { comparedOf } from '../src/webview/lib/endToEndCompare';
import { rateNote } from '../src/webview/lib/frames';
import { requirementsCsv } from '../src/webview/lib/requirements';
import { meaningRows } from '../src/webview/lib/descriptions/resembles';
import { emptyForm } from '../src/webview/lib/newSignal';
import { reportCsv } from '../src/webview/lib/report/reportCsv';
import { buildReport } from '../src/webview/lib/report/reportModel';
import { reportPdf } from '../src/webview/lib/report/reportPdf';
import { navigate } from '../src/webview/lib/router';
import { checksOf, healthNow, requirementsOf } from '../src/webview/lib/shared';
import { simulationFiles } from '../src/webview/lib/simulation/files';
import { exampleProject, sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Frame, Project, Signal } from '../src/webview/model/types';
import { entered, SENT_HZ, STEP, type Needs } from './enteredFixture';
import { readPdf } from './pdfReader';
import { fromFiles, toFiles } from './present';
import { inputFor } from './reportFixture';

/* Issue 361: what a supplier's word or frame sends is not what the aircraft requires. */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const saved = (p: Project) => named(fromFiles(toFiles(p)));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getAllByRole('button', { name })[0]);
const form = () => screen.getByRole('form', { name: /^Add a (word|frame) on/ });
const set = (label: string | RegExp, value: string) => fireEvent.change(within(form()).getByLabelText(label), { target: { value } });
const box = (label: string) => within(form()).getByLabelText(label) as HTMLInputElement;
const named_ = (p: Project, name: string) => p.signals.find((s) => s.name === name)!;
const air = (p: Project) => named_(p, '[Airspeed]');

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function begin(protocol: 'ARINC 429' | 'CAN') {
  const p = entered({}, 'description');
  const id = p.deviceTypes![0].id;
  const q = { ...p, deviceTypes: p.deviceTypes!.map((t) => (t.id === id ? { ...t, ports: [...t.ports, { id: 'CAN1', protocol: 'CAN', direction: 'Transmit' as const, rates: [500_000] }] } : t)) };
  show(q, 'descriptions', undefined, { type: id, tab: 'sends' } as never);
  press(protocol === 'CAN' ? /^Add frame/ : /^Add word/);
}
function meaning(name: string) {
  set('Name of the new signal', name); set('Unit, if it has one', 'kt'); set('Minimum', '0'); set('Maximum', '100');
}
function word() {
  begin('ARINC 429');
  set('Label, octal', '210'); set('Rate (Hz)', '25'); set('First data bit', '11'); set('Scale, per count', '0.125');
  meaning('True Airspeed');
}

describe('the form of a word', () => {
  it('leaves both boxes empty, says whose figures they are, and stores no requirement', () => {
    word();
    const group = within(form()).getByRole('group', { name: 'What the aircraft requires' });
    expect(group.textContent).toContain('are what the LRU sends, and are not taken as a requirement');
    expect(box('Required rate (Hz)').value).toBe('');
    expect(box('Required resolution').value).toBe('');
    fireEvent.click(within(form()).getByRole('button', { name: 'Save word' }));
    const s = named_(saved(store.project), '[True Airspeed]');
    expect(s).toMatchObject({ min: 0, max: 100 });
    expect(s).not.toHaveProperty('rateHz');
    expect(s).not.toHaveProperty('resolution');
    // The word keeps what it sends.
    const frames = store.project.records!.definitions.flatMap((d) => d.revisions.flatMap((r) => r.encodings.flatMap((e) => e.frames)));
    expect(frames.find((f) => f.signalIds?.includes(s.id) || JSON.stringify(f.layout).includes(s.id))).toMatchObject({ rateHz: 25 });
  });
  it('stores what is typed as required, not what is sent, and says where the word falls short', () => {
    word();
    set('Required rate (Hz)', '50'); set('Required resolution', '0.05');
    expect(form().textContent).toContain('25 Hz is slower than the 50 Hz required, and steps of 0.125 kt are coarser than the 0.05 kt required');
    fireEvent.click(within(form()).getByRole('button', { name: 'Save word' }));
    expect(named_(saved(store.project), '[True Airspeed]')).toMatchObject({ rateHz: 50, resolution: '0.05' });
  });
  it('says at the box itself what cannot be a requirement', () => {
    word();
    set('Required rate (Hz)', '0');
    const before = store.project.signals.length;
    fireEvent.click(within(form()).getByRole('button', { name: 'Save word' }));
    expect(store.project.signals).toHaveLength(before);
    expect(box('Required rate (Hz)').getAttribute('aria-invalid')).toBe('true');
  });
});

it('leaves both boxes empty in the form of a frame', () => {
  begin('CAN');
  expect(within(form()).getByRole('group', { name: 'What the aircraft requires' })).toBeTruthy();
  expect(box('Required rate (Hz)').value).toBe('');
});

describe('a definition', () => {
  const revision = (p: Project) => p.records!.definitions[0].revisions[0];
  const state = (p: Project, n = 0) => definitionState(p, revision(p), packingsOf(p, revision(p))[n]);
  const frames = (p: Project, change: (f: Frame) => Frame): Project => {
    const q = structuredClone(p);
    for (const e of revision(q).encodings) e.frames = e.frames.map(change);
    return q;
  };
  const scaleless = (f: Frame): Frame => { const g = structuredClone(f); const walk = (x: unknown) => { if (x && typeof x === 'object') { delete (x as { scale?: unknown }).scale; Object.values(x).forEach(walk); } }; walk(g.layout); return g; };

  it('is complete with the rate and step of its words, also after a save', () => {
    const p = saved(entered({}, 'description'));
    expect(state(p).missing).toEqual([]);
    expect(unavailableSubscriptions(saved(entered()))).toEqual([]);
  });
  it('is not complete where neither says it', () => {
    const p = entered({}, 'description');
    const lacks = (q: Project) => state(q).missing.filter((x) => x.layer === 'logical').map((x) => x.field);
    expect(lacks(frames(p, (f) => ({ ...f, rateHz: 0 })))).toEqual(['rate', 'rate']);
    expect(lacks(frames(p, scaleless))).toEqual(['resolution']);
  });
  it('keeps the rule it had without a packing', () => {
    const p = entered({}, 'description');
    expect(definitionState(p, revision(p)).missing.filter((x) => x.layer === 'logical').map((x) => x.field).sort()).toEqual(['rate', 'rate', 'resolution']);
  });
});

/** Every word a screen or export has about the airspeed, where it was entered with these needs. */
const verdicts = (p: Project) => comparedOf(p, p.devices.find((d) => d.name === 'FCC-A' || d.id === 'FCC-A')!.id, air(p)).map((c) => [c.verdict, ...c.values.filter((v) => v.key === 'rate' || v.key === 'resolution').map((v) => v.verdict)]);
const FULL: Needs = { rateHz: String(SENT_HZ), resolution: STEP };

describe('a signal that nobody has stated a need for', () => {
  const p = entered();
  const asked = entered(FULL);
  it('is unassessed on both paths, and never met', () => {
    expect(verdicts(p)).toEqual([['Unassessed', 'unknown', 'unknown'], ['Unassessed', 'unknown', 'unknown']]);
    expect(verdicts(asked).map((x) => x.slice(1))).toEqual([['meets', 'meets'], ['meets', 'meets']]);
  });
  it('is named by Checks and Health, and no line there says that its rate passes', () => {
    const PASS = 'Every periodic signal is sent at least as fast as it needs';
    const said = checksOf(p).unassessed.filter((x) => x.item === '[Airspeed]').map((x) => x.text);
    expect(said).toEqual(['No required rate is stated, so the rate it is sent at is not compared with anything.']);
    expect(checksOf(p).passing).not.toContain(PASS);
    expect(checksOf(asked).passing).toContain(PASS);
    const physical = (q: Project) => healthNow(q).rows.find((r) => r.label === 'Physical assignment')!.items.map((i) => i.verdict);
    expect(new Set(physical(p))).toEqual(new Set(['Unassessed']));
    expect(new Set(physical(asked))).toEqual(new Set(['Verified']));
    expect(rateNote(p, p.realizations[0])).toMatchObject({ open: true, text: expect.stringContaining('No required rate is stated for [Airspeed]') });
    expect(rateNote(asked, asked.realizations[0])!.open).toBeUndefined();
  });
  it('withholds the pass where only some of the signals state a rate', () => {
    const some: Project = { ...asked, signals: asked.signals.map((s) => (s.name === '[Airspeed]' ? { ...s, rateHz: undefined } : s)) };
    expect(checksOf(some).passing).not.toContain('Every periodic signal is sent at least as fast as it needs');
    expect(rateNote(some, some.realizations[0])).toMatchObject({ ok: true, open: true, text: expect.stringMatching(/^No required rate is stated for \[Airspeed\], so its rate is not compared\. Meets the update rate of the other signal\./) });
  });
  it('gets no requirement with a figure that nobody required', () => {
    const texts = (q: Project) => requirementsOf(q).filter((r) => /-0[45]0$/.test(r.id) && r.id.startsWith('HLR')).map((r) => r.text).join('\n');
    expect(texts(p)).toContain('a resolution of [TBD] or finer');
    expect(texts(p)).toContain('not less than [TBD] Hz');
    expect(texts(p)).not.toMatch(/0\.0625|50 Hz/);
    expect(texts(asked)).toMatch(/0\.0625 kt/);
    expect(requirementsCsv(p, requirementsOf(p))).toContain('Incomplete (TBD)');
    expect(JSON.stringify(simulationFiles(p))).not.toContain('neededRateHz');
  });
  it('reads "Not stated" on the signal and on End to end', () => {
    show(p, 'signals', air(p).id);
    expect(screen.getByRole('main').textContent).toMatch(/Required rate\s*Not stated/);
    cleanup();
    show(p, 'endtoend' as never, 'FCC-A', { signal: air(p).id } as never);
    const row = screen.getByRole('rowheader', { name: 'Rate' }).closest('tr')!;
    expect(row.textContent).toContain('Not stated');
    expect(within(row).getByRole('link', { name: /Required rate/ }).getAttribute('href')).toContain(air(p).id);
  });
  it('is told apart from one sent on change in the latency report', () => {
    const said = (change: Partial<Signal>) => {
      const q = sampleProject();
      q.signals = q.signals.map((s) => (s.id === 'ICD-SIG-0611' ? { ...s, rateHz: undefined, ...change } : s));
      const b = buildReport(inputFor(q));
      if ('problem' in b) throw new Error(b.problem);
      expect(reportCsv(b.report)).toBeTruthy();
      return readPdf(reportPdf(b.report)).texts.map((x) => x.text).join(' ');
    };
    expect(said({})).toContain('none stated');
    expect(said({ onChange: true })).not.toContain('none stated');
    expect(said({ onChange: true })).toContain('none required');
  });
});

describe('what a new signal is held against', () => {
  const s: Signal = { id: 'X', name: '[X]', type: 'float', unit: 'kt', min: 0, max: 10, resolution: '0.5', rateHz: 20 };
  const rows = (form: Partial<ReturnType<typeof emptyForm>>) => Object.fromEntries(meaningRows(s, { ...emptyForm(), unit: 'kt', min: '0', max: '10', ...form }, '', '40', '0.25').map((x) => [x.label, x.verdict]));
  it('compares required with required, and what is sent with the need', () => {
    expect(rows({ rateHz: '20', resolution: '0.5' })).toMatchObject({ 'Required rate': 'same', 'Required resolution': 'same', 'Rate sent': 'same', 'Step sent': 'same' });
    expect(rows({ rateHz: '40', resolution: '0.25' })).toMatchObject({ 'Required rate': 'differs', 'Required resolution': 'differs', 'Rate sent': 'same', 'Step sent': 'same' });
    expect(rows({})).toMatchObject({ 'Required rate': 'none', 'Required resolution': 'none' });
  });
  it('takes no requirement over into a copy', () => { expect(likeSignal(s).form).toMatchObject({ rateHz: '', resolution: '' }); });
});

it.each([['sample', sampleProject], ['example', exampleProject], ['redundant', redundantExample]])('says nothing new about the %s project', (_name, make) => {
  expect(JSON.stringify(checksOf(make()))).not.toContain('No required rate is stated');
});
