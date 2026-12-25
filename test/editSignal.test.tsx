import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { designOf } from '../src/storage/migrate';
import { EMPTY } from '../src/storage/repository';
import { referenceProblems } from '../src/storage/validate';
import { Shell } from '../src/webview/App';
import { commitChanges, coupled, discardChanges, pendingItems } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { runChecks } from '../src/webview/lib/checks';
import { acceptWarning } from '../src/webview/lib/dispositions';
import {
  canSetMaxRate, changeProblems, deleteSignal, editSignal, fixedIn, formOf, replaceProblem, replaceSignal, replacementOf, setMaxRate, setValidity, signalReferences,
} from '../src/webview/lib/editSignal';
import { changeMany } from '../src/webview/lib/editSignals';
import { nextSignalId } from '../src/webview/lib/newSignal';
import { signalRequirements } from '../src/webview/lib/requirements';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, Signal } from '../src/webview/model/types';
import { stored, named } from '../src/storage/names';
import { jsonRepository } from './present';

const CAS = 'ICD-SIG-0611';
const SAT = 'ICD-SIG-0618';
const NEW = 'ICD-SIG-100000';
/** The sample with everything in it committed. */
const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)) }; };
const sig = (p: Project, id: string) => p.signals.find((s) => s.id === id)!;
const form = (p: Project, id: string, x = {}) => ({ ...formOf(sig(p, id)), ...x });

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const open = (p: Project, id: string) => {
  window.location.hash = `#/signals/${id}`;
  return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const reload = async (p: Project) => {
  const dir = mkdtempSync(join(tmpdir(), 'icd-edit-signal-'));
  try {
    await jsonRepository(dir).save(p, EMPTY);
    return named((await jsonRepository(dir).load())!.project);
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

describe('when a specification is fixed', () => {
  it('is once the signal is committed or in a baseline', () => {
    const p = sampleProject();
    expect(fixedIn(p, CAS)).toBe('the committed design');
    expect(fixedIn(p, SAT)).toBeUndefined();
    expect(fixedIn({ ...p, baselines: [{ label: '9', state: 'Released', snapshot: designOf(p) }] }, SAT)).toBe('baseline 9');
  });

  it('refuses to edit a fixed signal, or replace one that is not', () => {
    const p = sampleProject();
    expect(editSignal(p, CAS, form(p, CAS, { rateHz: '10' }))).toBe(p);
    expect(replaceSignal(p, SAT, form(p, SAT, { rateHz: '10' }))).toBe(p);
    expect(replaceProblem(p, 'ICD-SIG-0614', form(p, 'ICD-SIG-0614', { rateHz: '1' }))).toMatch(/already retired/);
  });
});

describe('the end-to-end limit of a fixed signal', () => {
  /** A project from before there was such a limit: neither the design nor any fixed copy has one. */
  const older = (): Project => {
    const p = sampleProject();
    const bare = <T extends { signals: Signal[] }>(x: T): T => ({ ...x, signals: x.signals.map(({ endToEndMs: _, ...s }) => s) });
    const q = bare(p);
    return { ...q, committed: bare(p.committed), baselines: [{ label: '9', state: 'Released', snapshot: designOf(stored(q)) }] };
  };
  it('can be given in place, without a new signal, and corrected until it is committed', () => {
    const p = older();
    expect(fixedIn(p, CAS)).toBe('the committed design');
    const q = editSignal(p, CAS, form(p, CAS, { endToEndMs: '40' }));
    expect(sig(q, CAS)).toEqual({ ...sig(p, CAS), endToEndMs: 40 });
    expect(q.signals).toHaveLength(p.signals.length);
    expect(sig(editSignal(q, CAS, form(q, CAS, { endToEndMs: '50' })), CAS).endToEndMs).toBe(50);
    expect(replaceProblem(p, CAS, form(p, CAS, { endToEndMs: '40' }))).toMatch(/needs no new signal/);
  });
  it('does not open the other values', () => {
    const p = older();
    expect(editSignal(p, CAS, form(p, CAS, { endToEndMs: '40', latencyMs: '10' }))).toBe(p);
    expect(sig(replaceSignal(p, CAS, form(p, CAS, { endToEndMs: '40', latencyMs: '10' })), NEW)).toMatchObject({ endToEndMs: 40, latencyMs: 10, replaces: CAS });
  });
  it('is fixed like the rest once a commit or a baseline holds one', () => {
    const p = sampleProject();
    expect(sig(p, CAS).endToEndMs).toBe(40);
    expect(editSignal(p, CAS, form(p, CAS, { endToEndMs: '60' }))).toBe(p);
    expect(editSignal(p, CAS, form(p, CAS, { endToEndMs: '' }))).toBe(p);
    const base = older();
    const held = { ...base, baselines: [{ ...base.baselines[0], snapshot: designOf(stored(p)) }] };
    expect(editSignal(held, CAS, form(held, CAS, { endToEndMs: '60' }))).toBe(held);
    expect(sig(replaceSignal(p, CAS, form(p, CAS, { endToEndMs: '60' })), NEW)).toMatchObject({ endToEndMs: 60, replaces: CAS });
  });
  it('can be given to several fixed signals at once, but no other value can', () => {
    const p = older();
    const made = changeMany(p, [CAS, 'ICD-SIG-0612'], 'endToEndMs', '45');
    expect([sig(made.project, CAS).endToEndMs, sig(made.project, 'ICD-SIG-0612').endToEndMs, made.project.signals.length]).toEqual([45, 45, p.signals.length]);
  });
});

describe('editing in place', () => {
  it('changes nothing when the form is applied as it opened, for every signal', () => {
    const p = { ...sampleProject(), committed: { ...sampleProject().committed, signals: [] } };
    for (const s of p.signals) {
      expect(changeProblems(p, s, formOf(s))).toEqual({});
      expect(editSignal(p, s.id, formOf(s))).toBe(p);
    }
  });

  it('keeps a range written in words until the range itself is changed', () => {
    const p = clean();
    const words: Signal = { id: NEW, name: '[Gain]', type: 'float', range: 'any positive number', owner: 'Taylor' };
    const q = { ...p, signals: [...p.signals, words] };
    expect(sig(editSignal(q, NEW, form(q, NEW, { rateHz: '5' })), NEW)).toEqual({ ...words, rateHz: 5 });
    expect(sig(editSignal(q, NEW, form(q, NEW, { min: '0', max: '4' })), NEW)).toMatchObject({ range: '0 to 4', min: 0, max: 4, owner: 'Taylor' });
  });

  it('drops what does not belong to a new type', () => {
    const p = sampleProject();
    const s = sig(editSignal(p, SAT, form(p, SAT, { type: 'bool' })), SAT);
    expect(s).toMatchObject({ type: 'bool', range: 'false, true', replaces: 'ICD-SIG-0614', validWhen: '[Air Data Valid] is true' });
    for (const k of ['min', 'max', 'unit', 'resolution']) expect(s).not.toHaveProperty(k);
  });

  it('writes a new name wherever the old one stood', () => {
    const base = sampleProject();
    const p = { ...base, committed: { ...base.committed, signals: [] } };
    const q = editSignal(p, 'ICD-SIG-0615', form(p, 'ICD-SIG-0615', { name: 'Air Data OK' }));
    expect(sig(q, 'ICD-SIG-0615').name).toBe('[Air Data OK]');
    expect(sig(q, SAT).validWhen).toBe('[Air Data OK] is true');
    expect(JSON.stringify([q.signals, q.realizations])).not.toContain('[Air Data Valid]');
    expect(editSignal(p, 'ICD-SIG-0615', form(p, 'ICD-SIG-0615', { name: 'mach' }))).toBe(p);
  });

  it('works on the page: every field, one undo step, saved, reloaded and listed in Changes', async () => {
    const base = clean();
    const p = { ...base, signals: [...base.signals, { id: NEW, name: '[Probe Heat]', type: 'float' as const }] };
    open(p, NEW);
    press('Edit definition');
    const values: [string, string][] = [['Name', 'Probe Temp'], ['Unit', '°C'], ['Minimum', '-55'], ['Maximum', '300'], ['Resolution', '0.5'], ['Update rate (Hz)', '10'], ['Specified delay (ms): longest wait at the source, one period of the frame included', '80'], ['End-to-end limit (ms)', '120'], ['Bandwidth (Hz)', '2'], ['Fastest change (°C/s)', '1.5'], ['Description', 'Heater temperature.']];
    values.forEach(([l, v]) => type(l, v));
    press('Apply');
    const want = { id: NEW, name: '[Probe Temp]', type: 'float', unit: '°C', range: '−55 to 300', min: -55, max: 300, resolution: '0.5', rateHz: 10, latencyMs: 80, endToEndMs: 120, bandwidthHz: 2, maxRate: 1.5, description: 'Heater temperature.' };
    expect(sig(store.project, NEW)).toEqual(want);
    expect(store.edits).toBe(1);
    const back = await reload(store.project);
    expect(sig(back, NEW)).toEqual(want);
    expect(pendingItems(back).map((i) => [i.id, i.kind])).toEqual([[NEW, 'added']]);
    press(/^Undo/);
    expect(sig(store.project, NEW).name).toBe('[Probe Heat]');
  });

  it('edits enumeration values and an on-change signal', () => {
    const base = clean();
    open({ ...base, signals: [...base.signals, { id: NEW, name: '[Probe Mode]', type: 'enum' }] }, NEW);
    press('Edit definition');
    press('Add value');
    type('Name of value 1', 'Off');
    type('Sent', 'change');
    press('Apply');
    expect(sig(store.project, NEW)).toEqual({ id: NEW, name: '[Probe Mode]', type: 'enum', range: 'Off', enumValues: [{ value: 0, name: 'Off', meaning: '' }], onChange: true });
  });
});

describe('replacing', () => {
  it('leaves no reference on the retired signal except the lineage, for every signal', () => {
    const p = clean();
    for (const s of p.signals.filter((x) => !x.retiredBy)) {
      const q = replaceSignal(p, s.id, form(p, s.id, { latencyMs: '7' }));
      expect(sig(q, s.id)).toEqual({ ...s, retiredBy: NEW });
      expect(sig(q, NEW)).toEqual({ ...s, id: NEW, latencyMs: 7, replaces: s.id });
      expect(JSON.stringify([q.messages, q.realizations, q.mappings])).not.toContain(s.id);
      // The same places, in the same order, under the new ID.
      expect(JSON.stringify([q.messages, q.realizations, q.mappings])).toBe(JSON.stringify([p.messages, p.realizations, p.mappings]).replaceAll(s.id, NEW));
      expect(referenceProblems(q)).toEqual([]);
      expect(runChecks(q).findings.filter((f) => f.rule === 'unique-signal')).toEqual([]);
    }
  });

  it('says what follows and what needs attention', () => {
    const p = clean();
    const x = replacementOf(p, CAS, form(p, CAS, { unit: 'm/s', max: '5000', rateHz: '100' }))!;
    expect(x.id).toBe(NEW);
    expect(x.spec).toEqual([
      { label: 'Unit', before: 'kt', after: 'm/s' }, { label: 'Functional range', before: '0 to 512', after: '0 to 5000' }, { label: 'Update rate (Hz)', before: '50', after: '100' },
    ]);
    const follows = x.follows.join('\n');
    for (const part of ['Message AirData_Status', 'ICD-PHY-0301-F1', 'ICD-PHY-0302-F1', 'EXAMPLE-ETH-F1, example', 'FCC-A: adc_in.cas_kt']) expect(follows).toContain(part);
    const attention = x.attention.join('\n');
    expect(attention).toMatch(/ICD-PHY-0301-F1\) is still encoded for kt/);
    expect(attention).toMatch(/adc_in.cas_kt in FCC-A \(float32\) was mapped for kt/);
    expect(attention).toMatch(/SRS-FCC-0457 in FCC-A was written against ICD-SIG-0611/);
    expect(attention).toMatch(/needs 5000 m\/s but the highest it can hold/);
    expect(attention).toMatch(/slower than the 100 Hz it needs/);
    expect(attention).toMatch(/generated requirements get new numbers, with 100000 in place of 0611/);
  });

  it('does not report what was wrong before, and says when an accepted warning opens again', () => {
    let p = clean();
    const mild = replacementOf(p, 'ICD-SIG-0621', form(p, 'ICD-SIG-0621', { latencyMs: '900' }))!;
    expect(mild.attention.join('\n')).not.toContain('not mapped to software');
    const unmapped = runChecks(p).findings.find((f) => f.rule === 'unmapped')!;
    p = acceptWarning(p, unmapped, 'Later', 'Taylor', '2026-01-01');
    expect(replacementOf(p, 'ICD-SIG-0621', form(p, 'ICD-SIG-0621', { latencyMs: '900' }))!.attention.join('\n')).toMatch(/accepted warning on FCC-A opens again/);
  });

  it('on the page: nothing happens without a change or before the review is confirmed; then the old one links to the new', async () => {
    open(clean(), CAS);
    expect(screen.queryByRole('button', { name: 'Edit definition' })).toBeNull();
    press('Replace signal');
    const f = screen.getByRole('form', { name: 'Replace [Calibrated Airspeed]' });
    expect(within(f).queryByLabelText('Name')).toBeNull();
    press('Review replacement');
    expect(within(f).getByText(/Nothing in the specification has changed/)).toBeTruthy();
    type('Resolution', '0.125');
    press('Review replacement');
    expect(screen.getByText('Follows the new signal')).toBeTruthy();
    expect(store.dirty).toBe(false);
    press('Back');
    expect((screen.getByLabelText('Resolution') as HTMLInputElement).value).toBe('0.125');
    press('Review replacement');
    press(`Create ${NEW} and retire ${CAS}`);
    expect(store.edits).toBe(1);
    expect(sig(store.project, NEW)).toMatchObject({ name: '[Calibrated Airspeed]', resolution: '0.125', replaces: CAS });
    const back = await reload(store.project);
    expect(sig(back, CAS).retiredBy).toBe(NEW);
    expect(pendingItems(back).map((i) => i.id)).toEqual(expect.arrayContaining([CAS, NEW, 'ICD-MSG-0142', 'ICD-PHY-0301', `ICD-DEV-0004|${NEW}`]));
    fireEvent.click(screen.getByRole('link', { name: /0.0625 kt, retired/ }));
    expect(screen.getByRole('link', { name: NEW })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Replace signal' })).toBeNull();
    // Not committed yet, so a second thought is an edit and not another signal.
    fireEvent.click(screen.getByRole('link', { name: NEW }));
    expect(screen.getByRole('button', { name: 'Edit definition' })).toBeTruthy();
  });
});

describe('a message that still holds a retired signal', () => {
  const swapped = () => { const p = clean(); return replaceSignal(p, CAS, form(p, CAS, { latencyMs: '7' })); };
  const idsOf = (p: Project, keys: string[]) => pendingItems(p).filter((i) => keys.includes(i.key)).flatMap((i) => i.changes.map(changeId));
  const retired = (p: Project) => runChecks(p).findings.filter((f) => f.rule === 'retired-signal');

  it('is an error that leads to the message', () => {
    const p = swapped();
    expect(retired(p)).toEqual([]);
    expect(runChecks(p).passing).toContain('No message holds a retired signal');
    // Only the change to the message is discarded, without what goes with it.
    const half = discardChanges(p, idsOf(p, ['messages/ICD-MSG-0142']));
    expect(retired(half)).toMatchObject([{ item: 'AirData_Status', level: 'Error', targets: [{ screen: 'messages', param: 'ICD-MSG-0142' }, { screen: 'signals', param: NEW }] }]);
    expect(retired(half)[0].text).toBe(`Holds [Calibrated Airspeed] (${CAS}), which was retired in favour of ${NEW}.`);
  });

  it('cannot be left behind by committing or discarding only part of a replacement', () => {
    const p = swapped();
    const signals = idsOf(p, [`signals/${CAS}`, `signals/${NEW}`]);
    const commit = coupled(p, signals, 'commit');
    expect(commit.reasons.join()).toContain('which is retired');
    expect(commit.extra).toContain('definitions/ICD-DEF-0142/revisions/ICD-DEF-0142-R1/signalIds');
    const done = commitChanges(p, [...signals, ...commit.extra], { message: 'm', author: 'a', date: '2026-01-01' });
    expect(retired({ ...done, ...done.committed })).toEqual([]);

    const message = idsOf(p, ['messages/ICD-MSG-0142']);
    const discard = coupled(p, message, 'discard');
    expect(discard.extra).toContain(`signals/${CAS}/retiredBy`);
    expect(retired(discardChanges(p, [...message, ...discard.extra]))).toEqual([]);
  });
});

it('takes a bandwidth of zero, and none for a signal that is not a number', () => {
  const p = sampleProject();
  expect(changeProblems(p, sig(p, SAT), form(p, SAT, { bandwidthHz: '0' }))).toEqual({});
  expect(Object.keys(changeProblems(p, sig(p, SAT), form(p, SAT, { bandwidthHz: '-1' })))).toEqual(['bandwidthHz']);
  expect(changeProblems(p, sig(p, SAT), form(p, SAT, { type: 'bool', bandwidthHz: 'x' }))).toEqual({});
});

describe('#105: the fastest change', () => {
  /** Committed and released before the field existed. */
  const before = (): Project => {
    const p = sampleProject();
    const q = { ...p, signals: p.signals.map(({ maxRate: _none, ...s }) => s) };
    const committed = designOf(stored(q));
    return { ...q, committed, baselines: [{ label: '9', state: 'Released', snapshot: committed }] };
  };
  const link = 'Set how fast [Calibrated Airspeed] can change to see this';

  it('can be filled in on a signal that is fixed without one, and is fixed itself once held', () => {
    const p = before();
    expect(fixedIn(p, CAS)).toBeDefined();
    const q = setMaxRate(p, CAS, 10);
    expect(sig(q, CAS)).toEqual({ ...sig(p, CAS), maxRate: 10 });
    expect(q.signals).toHaveLength(p.signals.length);
    // Not committed yet, so it can still be put right or taken back.
    expect(setMaxRate(setMaxRate(q, CAS, 12), CAS, undefined)).toEqual(p);
    for (const held of [{ ...q, committed: designOf(stored(q)) }, { ...q, baselines: [{ label: '10', state: 'Released' as const, snapshot: designOf(stored(q)) }] }]) {
      expect(canSetMaxRate(held, sig(held, CAS))).toBe(false);
      expect(setMaxRate(held, CAS, 12)).toBe(held);
      expect(sig(replaceSignal(held, CAS, form(held, CAS, { maxRate: '12' })), NEW)).toMatchObject({ maxRate: 12, replaces: CAS });
    }
    for (const bad of [0, -1, NaN, Infinity]) expect(setMaxRate(p, CAS, bad)).toBe(p);
    expect(setMaxRate(p, 'ICD-SIG-0615', 1)).toBe(p);
    expect(setMaxRate(p, 'ICD-SIG-0614', 1)).toBe(p);
  });

  it('can be given together with the end-to-end limit, unless one of them is already fixed', () => {
    const p = before();
    const bare = { ...p, signals: p.signals.map(({ endToEndMs: _, ...s }) => s) };
    const open = { ...bare, committed: designOf(stored(bare)), baselines: [] };
    const both = (q: Project) => editSignal(q, CAS, form(q, CAS, { maxRate: '10', endToEndMs: '40' }));
    expect(sig(both(open), CAS)).toEqual({ ...sig(open, CAS), maxRate: 10, endToEndMs: 40 });
    const limited = editSignal(open, CAS, form(open, CAS, { endToEndMs: '30' }));
    const held = { ...limited, committed: designOf(stored(limited)) };
    expect(both(held)).toBe(held);
  });

  it('leaves the generated requirements alone', () => {
    const p = before();
    expect(signalRequirements(setMaxRate(p, CAS, 10), CAS)).toEqual(signalRequirements(p, CAS));
  });

  it('has to be a number above zero', () => {
    const p = before();
    for (const maxRate of ['0', '-1', 'x']) expect(Object.keys(changeProblems(p, sig(p, CAS), form(p, CAS, { maxRate })))).toEqual(['maxRate']);
    expect(changeProblems(p, sig(p, CAS), form(p, CAS, { maxRate: '' }))).toEqual({});
  });

  it('is set from the link where the error would be, saved, and then the error is there', async () => {
    open(before(), CAS);
    const delays = () => within(screen.getByRole('region', { name: 'Delay by receiver' }));
    expect(delays().queryByRole('textbox')).toBeNull();
    fireEvent.click(delays().getAllByRole('link', { name: link })[0]);
    const box = within(screen.getByRole('form', { name: 'Fastest change' })).getByLabelText('Most it can change, kt/s');
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: '0' } });
    press('Apply');
    expect(screen.getByText(/It must be above zero/)).toBeTruthy();
    fireEvent.change(box, { target: { value: '10' } });
    press('Apply');
    expect(store.edits).toBe(1);
    expect(screen.queryByRole('form', { name: 'Fastest change' })).toBeNull();
    expect(delays().queryByRole('link', { name: link })).toBeNull();
    expect(delays().getAllByText('0.2 kt', { exact: false }).length).toBeGreaterThan(0);
    const back = await reload(store.project);
    expect(sig(back, CAS).maxRate).toBe(10);
    expect(pendingItems(back).map((i) => [i.id, i.kind])).toEqual([[CAS, 'modified']]);
  });

  it('goes on the signal itself when it is all that was filled in to replace it', () => {
    open(before(), CAS);
    press('Replace signal');
    type('Fastest change (kt/s)', '10');
    press('Review replacement');
    expect(sig(store.project, CAS)).toMatchObject({ maxRate: 10 });
    expect(store.project.signals.some((s) => s.replaces === CAS)).toBe(false);
  });
});

describe('validity, loss and owner', () => {
  it('can be set on a committed signal, are kept over a reload, and complete its requirements', async () => {
    open(clean(), CAS);
    const incomplete = (p: Project) => signalRequirements(p, CAS).filter((r) => r.tbd).map((r) => r.id);
    expect(incomplete(store.project)).toEqual(expect.arrayContaining(['HLR-0611-070', 'HLR-0611-080', 'HLR-0611-090', 'HLR-0611-100']));
    press('Edit validity, loss and owner');
    ([['Valid when', '[Air Data Valid] is true.'], ['Stale after', '100 ms'], ['Value on loss', 'the last valid value'], ['Positive direction', 'forward'], ['Owner', 'Air data team']] as const).forEach(([l, v]) => type(l, v));
    press('Apply');
    expect(store.edits).toBe(1);
    const back = await reload(store.project);
    expect(sig(back, CAS)).toMatchObject({ validWhen: '[Air Data Valid] is true', staleAfter: '100 ms', valueOnLoss: 'the last valid value', positiveDirection: 'forward', owner: 'Air data team' });
    expect(incomplete(back).filter((id) => /-(070|080|090|100)$/.test(id))).toEqual([]);
    expect(pendingItems(back).map((i) => [i.id, i.kind])).toEqual([[CAS, 'modified']]);
    expect(setValidity(back, CAS, {}).signals.find((s) => s.id === CAS)).toEqual(sig(clean(), CAS));
  });

  it('shows no bracketed placeholder for the owner', () => {
    open(clean(), CAS);
    expect(screen.queryByText('[OWNER]')).toBeNull();
  });
});

describe('deleting', () => {
  it('is refused with the list of what refers to the signal', () => {
    const p = clean();
    open(p, CAS);
    press('Delete signal');
    const box = screen.getByRole('alertdialog', { name: '[Calibrated Airspeed] cannot be deleted' });
    expect(within(box).getByRole('link', { name: /Message AirData_Status/ })).toBeTruthy();
    expect(within(box).getByRole('link', { name: /ICD-PHY-0302-F1\) carries it/ })).toBeTruthy();
    expect(within(box).getByRole('link', { name: 'Software mapping in FCC-A: adc_in.cas_kt' })).toBeTruthy();
    expect(within(box).queryByRole('button', { name: 'Confirm deletion' })).toBeNull();
    expect(deleteSignal(p, CAS)).toBe(p);
    // Lineage and texts are references too.
    expect(signalReferences(p, 'ICD-SIG-0614').map((r) => r.text)).toEqual(['ICD-SIG-0618 replaced it']);
    expect(signalReferences(p, 'ICD-SIG-0615').map((r) => r.text)).toContain('The text of [Static Air Temp] (ICD-SIG-0618) names it');
  });

  it('clears mappings nothing uses any more, then deletes, and never gives the ID out again', () => {
    const base = clean();
    open({ ...base, signals: [...base.signals, { id: NEW, name: '[Probe Heat]', type: 'float' }], mappings: [...base.mappings, { device: 'FCC-A', signalId: NEW, variable: 'x', type: '', requirement: '' }] }, NEW);
    press('Delete signal');
    press('Clear 1 software mapping');
    press('Confirm deletion');
    expect(sig(store.project, NEW)).toBeUndefined();
    expect(nextSignalId(store.project)).toBe('ICD-SIG-100001');
    expect(screen.getByRole('heading', { level: 1, name: 'Signal catalogue' })).toBeTruthy();
  });
});

it('does not carry a half-typed edit over to another signal', () => {
  open(sampleProject(), SAT);
  press('Edit definition');
  fireEvent.click(screen.getByRole('link', { name: /0.5 °C, retired/ }));
  expect(screen.queryByRole('form')).toBeNull();
});
