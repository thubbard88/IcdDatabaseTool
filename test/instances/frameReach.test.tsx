import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptDesign } from '../../src/storage/records';
import { Shell } from '../../src/webview/App';
import { candidateOf, newRate, problemsByStep, reviewRate, type RateDraft } from '../../src/webview/lib/changeRate';
import { CHANGE_RATE, rateGuide } from '../../src/webview/lib/changeRateSession';
import { applyFix, newFix, optionsFor, problemsByStep as fixProblems, reviewFix, type FixDraft } from '../../src/webview/lib/fixLatency';
import { frameReach } from '../../src/webview/lib/frameReach';
import type { Setting } from '../../src/webview/lib/instances/types';
import { navigate } from '../../src/webview/lib/router';
import { timingPaths } from '../../src/webview/lib/timing';
import { previewOf } from '../../src/webview/lib/timingCandidate';
import { refOf } from '../../src/webview/lib/timingSelection';
import { whatIfFaster } from '../../src/webview/lib/timingWhatIf';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { copy, threeAdcs } from './fixtures';
import { projectOf } from './project';

/* Change rate and Fix latency, for the definition or for one of the LRUs that send it. */

const scene = (o: { released?: boolean; configurable?: Setting[]; shared?: boolean } = {}) => {
  const s = threeAdcs(o);
  const d = copy(s.d);
  // A limit that no delivery keeps, so that there is something to correct.
  for (const x of d.signals) Object.assign(x, { latencyMs: 5, endToEndMs: 20, rateHz: 10 });
  const p = projectOf(d);
  const frames = s.messages.map((m) => d.realizations.find((r) => r.messageId === m)!.frames[0].id);
  return { s, p, frames, signal: d.definitions[0].revisions[0].signalIds[0] };
};
const rates = (p: Project, frames: string[]) => frames.map((id) => p.realizations.flatMap((r) => r.frames).find((f) => f.id === id)!.rateHz);
const addresses = (p: Project, frames: string[]) => frames.map((id) => p.realizations.flatMap((r) => r.frames).find((f) => f.id === id)!.address);
const draft = (p: Project, signal: string, frame: string, more: Partial<RateDraft> = {}): RateDraft => ({ ...newRate(p, { signal, rateHz: 200 }), frames: { [frame]: null }, ...more });
const firstPath = (p: Project) => { const r = timingPaths(p).flatMap((x) => x.results)[0]; return { r, ref: refOf(r) }; };

describe('changing the rate', () => {
  it('is for the definition unless something else is said, and names everyone it reaches', () => {
    const { p, frames, signal } = scene({ released: false, configurable: ['rate'] });
    const [was] = rates(p, frames);
    const d = draft(p, signal, frames[0]);
    expect(problemsByStep(p, d, false)[2]).toEqual([]);
    expect(rates(candidateOf(p, d), frames)).toEqual([200, 200, 200]);
    const review = reviewRate(p, d);
    expect(review.changes).toHaveLength(3);
    expect(review.changes[0]).toMatchObject({ field: 'Frame rate, in AirData_Status 1.2', before: `${was} Hz`, after: '200 Hz' });
  });

  it('is for one LRU where its interface permits that, and leaves the definition alone', () => {
    const { p, frames, signal } = scene({ configurable: ['rate'] });
    const [was] = rates(p, frames);
    const d = draft(p, signal, frames[0], { only: [frames[0]] });
    expect(problemsByStep(p, d, false)[2]).toEqual([]);
    const next = candidateOf(p, d);
    expect(rates(next, frames)).toEqual([200, was, was]);
    expect(keptDesign(next).definitions).toEqual(keptDesign(p).definitions);
    expect(reviewRate(p, d).changes).toMatchObject([{ field: 'Frame rate, for ADC-L only' }]);
  });

  it('is refused with a reason where neither can be changed', () => {
    const { p, frames, signal } = scene();
    expect(problemsByStep(p, draft(p, signal, frames[0]), false)[2][0].text).toContain('AirData_Status 1.2 is released and cannot be changed. Make a new revision of the message.');
    expect(problemsByStep(p, draft(p, signal, frames[0], { only: [frames[0]] }), false)[2][0].text).toContain('The description of ADC-L does not let it set its own rate.');
    expect(() => reviewRate(p, draft(p, signal, frames[0]))).not.toThrow();
  });

  it('leaves an LRU with a rate of its own as it is when the definition changes', () => {
    const { p, frames, signal } = scene({ released: false, configurable: ['rate'] });
    const own = candidateOf(p, draft(p, signal, frames[2], { only: [frames[2]] }));
    const next = candidateOf(own, { ...draft(own, signal, frames[0]), rate: '100' });
    expect(rates(next, frames)).toEqual([100, 100, 200]);
    expect(reviewRate(own, { ...draft(own, signal, frames[0]), rate: '100' }).changes).toHaveLength(2);
  });

  it('does not take two rates for one definition', () => {
    const { p, frames, signal } = scene({ released: false });
    const d = draft(p, signal, frames[0], { frames: { [frames[0]]: '100', [frames[1]]: '200' } });
    expect(problemsByStep(p, d, false)[2].map((x) => x.text).join()).toContain('have one definition, so they get one rate');
  });

  it('asks nothing in a project without interfaces and second instances', () => {
    const { s } = scene({ released: false });
    const d = copy(s.d);
    const [keep] = s.messages;
    d.messages = d.messages.filter((m) => m.id === keep).map(({ output: _o, ...m }) => m);
    d.realizations = d.realizations.filter((r) => r.messageId === keep);
    d.subscriptions = d.subscriptions.filter((x) => x.messageId === keep);
    d.interfaces = [];
    for (const x of d.devices) delete x.interfaceRevision;
    expect(frameReach(projectOf(d), d.realizations[0].frames[0].id, 'rate')).toBeUndefined();
  });
});

describe('a delivery that is late, of a released definition', () => {
  it('still offers what can be done at the receiver', () => {
    const { p } = scene({ configurable: [] });
    const { r, ref } = firstPath(p);
    expect(r.late).toBe(true);
    const found = optionsFor(p, r, ref);
    expect(found.options.map((o) => o.id)).not.toContain('order');
    expect(found.notes.join(' ')).toContain('AirData_Status 1.2 is released and cannot be changed.');
    const d: FixDraft = { ...newFix(p, { ref }), receiverHz: '1000' };
    expect(fixProblems(p, d, false)[2]).toEqual([]);
    expect(reviewFix(p, d).after!.knownMs!.worst).toBeLessThan(r.knownMs!.worst);
    expect(fixProblems(p, { ...d, address: '0x10' }, false)[2][0].text).toContain('is released and cannot be changed');
  });

  it('can give one LRU another ID where its interface permits that', () => {
    const { p, frames } = scene();
    const { ref } = firstPath(p);
    const d: FixDraft = { ...newFix(p, { ref }), address: '0x10', only: true };
    expect(fixProblems(p, d, false)[2]).toEqual([]);
    const was = addresses(p, frames);
    const review = reviewFix(p, d);
    expect(addresses(review.next, frames)).toEqual(was.map((x, i) => (frames[i] === ref.frame ? '0x10' : x)));
    expect(review.changes[0].field).toContain(', for ADC-');
    expect(applyFix(true, p, { ...newFix(p, { ref }), address: '0x10' })).not.toHaveProperty('project');
  });
});

it('Timing works out another rate for a released definition, and does not apply it', () => {
  const { p } = scene();
  const { r, ref } = firstPath(p);
  const preview = previewOf(p, ref, { frameHz: 500 })!;
  expect(preview.blocking.join(' ')).toContain('AirData_Status 1.2 is released');
  expect(preview.changes[0].after).toBe('500 Hz');
  expect(() => whatIfFaster(p, r.path)).not.toThrow();
});

describe('on screen', () => {
  it('says at the first step that the definition is released', () => {
    const { p, signal } = scene();
    act(() => navigate('signals', CHANGE_RATE, { signal }));
    render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
    expect(screen.getByText(/^AirData_Status 1.2 is released, so its rate and frame ID cannot change for everyone who sends it. ADC-L can be given its own frame ID/)).toBeTruthy();
  });

  let now: ReturnType<typeof useProject>;
  const Grab = () => { now = useProject(); return null; };
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
  beforeEach(() => { rateGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
  afterEach(() => { cleanup(); rateGuide.end(); vi.restoreAllMocks(); });

  it('offers the definition first, and one LRU as the other choice', () => {
    const { p, frames, signal } = scene({ released: false, configurable: ['rate'] });
    const [was] = rates(p, frames);
    act(() => navigate('signals', CHANGE_RATE, { signal }));
    render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
    fireEvent.change(screen.getByLabelText(/^Rate, Hz/), { target: { value: '200' } });
    press(/^Continue/);
    fireEvent.click(screen.getAllByRole('checkbox', { name: /^Send this frame at/ })[0]);
    const choice = screen.getByLabelText('Change it for') as HTMLSelectElement;
    expect(choice.value).toBe('definition');
    expect([...choice.options].map((o) => o.textContent)).toEqual(['All 3 that send AirData_Status 1.2', 'ADC-L only']);
    expect(screen.getByText(/This changes AirData_Status 1.2 for ADC-L, ADC-C and ADC-R: 3 installations, 3 messages on a bus and 6 subscriptions/)).toBeTruthy();
    expect(screen.getAllByText(/^Changes to 200 Hz with/)).toHaveLength(2);
    fireEvent.change(choice, { target: { value: 'installation' } });
    expect(screen.queryByText(/^Changes to 200 Hz with/)).toBeNull();
    fireEvent.change(choice, { target: { value: 'definition' } });
    press(/^Continue/); press(/^Continue/);
    expect(screen.getByRole('heading', { name: 'Changes AirData_Status 1.2 for everyone who sends it' })).toBeTruthy();
    expect(screen.getByText('This changes 3 installations, 3 messages on a bus and 6 subscriptions.')).toBeTruthy();
    press('Back'); press('Back');
    fireEvent.change(screen.getByLabelText('Change it for'), { target: { value: 'installation' } });
    press(/^Continue/); press(/^Continue/);
    expect(screen.queryByRole('heading', { name: /^Changes AirData_Status/ })).toBeNull();
    const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box);
    press(/^Apply/);
    expect(rates(now.project, frames)).toEqual([200, was, was]);
    act(() => now.undo());
    expect(rates(now.project, frames)).toEqual([was, was, was]);
  });
});
