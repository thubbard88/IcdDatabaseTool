import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named as readable } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { messageProblems as draftMessageProblems, signalProblems } from '../src/webview/lib/addSignal';
import { reviewOf } from '../src/webview/lib/addSignalReview';
import { endDraft } from '../src/webview/lib/addSignalSession';
import { releaseBlockers } from '../src/webview/lib/baselines';
import { runChecks, type Finding } from '../src/webview/lib/checks';
import { codegenBuses, generateHeader } from '../src/webview/lib/codegen';
import { nameAdvice, nameFault, refusedName, usableName } from '../src/webview/lib/codeNames';
import { editMessage, messageForm, messageProblems } from '../src/webview/lib/editMessage';
import { changeProblems, editSignal, formOf, replaceProblem } from '../src/webview/lib/editSignal';
import { emptyForm, formProblems, type SignalForm } from '../src/webview/lib/newSignal';
import { navigate } from '../src/webview/lib/router';
import { missingParts } from '../src/webview/lib/targets';
import { sampleProject } from '../src/webview/model/sample';
import { channelFields, fromText } from '../src/webview/lib/analogEdit';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { CodeField, Project } from '../src/webview/model/types';
import { complete, hardware, logical } from './addSignalFixture';
import { A, analogProject, channelOf, editChannel, editReceiver, editSignal as patchSignal } from './analogFixture';

/* Issue #77: the forms, Checks and the header generator agree on which names can be used in code. */

const AIR = 'ICD-MSG-0142';
const SOURCE = 'ICD-SIG-0616';
const reload = (p: Project) => readable(fromFiles(toFiles(p)));
const named = (r: { findings: Finding[] }) => r.findings.filter((f) => f.rule === 'code-name');
const messageNamed = (p: Project, name: string): Project => ({ ...p, messages: p.messages.map((m) => (m.id === AIR ? { ...m, name } : m)) });
const valueNamed = (p: Project, name: string, value = 0): Project => ({ ...p, signals: p.signals.map((s) => (s.id === SOURCE ? { ...s, enumValues: s.enumValues!.map((v) => (v.value === value ? { ...v, name } : v)) } : s)) });
/** Changes the code entry of every field of a signal that has one of its own. */
const entry = (p: Project, signalId: string, change: Partial<CodeField>): Project => ({
  ...p, realizations: p.realizations.map((r) => ({ ...r, frames: r.frames.map((f) => (f.layout ? { ...f, layout: { ...f.layout, fields: f.layout.fields.map((x) => (x.signalId === signalId && x.code && !Array.isArray(x.code) ? { ...x, code: { ...x.code, ...change } } : x)) } } : f)) })),
});
const frameNamed = (p: Project, name: string): Project => ({ ...p, realizations: p.realizations.map((r) => (r.id === 'ICD-PHY-0301' ? { ...r, frames: r.frames.map((f) => ({ ...f, code: { ...f.code!, name } })) } : r)) });
const row = (value: string, name: string, reserved = false) => ({ value, name, meaning: '', reserved });

describe('the rule', () => {
  it('accepts what the header can hold', () => {
    for (const name of ['AirData_Status', 'Label_206', 'ADC1', '_x', 'Class']) expect(nameFault(name), name).toBeUndefined();
  });
  it('says why not, and whether that is so in both languages', () => {
    expect(nameFault('Probe Health')).toMatchObject({ cppOnly: false, why: expect.stringMatching(/letters A to Z/) });
    expect(nameFault('Température')).toMatchObject({ cppOnly: false });
    expect(nameFault('')).toMatchObject({ cppOnly: false, why: 'it is blank' });
    expect(nameFault('2nd')).toMatchObject({ cppOnly: false, why: 'it starts with a digit' });
    expect(nameFault('int')).toMatchObject({ cppOnly: false });
    expect(nameFault('class')).toMatchObject({ cppOnly: true });
    // An enumeration value has a prefix in C.
    for (const name of ['2nd', 'int', 'class']) expect(nameFault(name, 'value'), name).toMatchObject({ cppOnly: true });
    expect(refusedName('2nd', false, 'value')).toBeUndefined();
  });
  it('knows every keyword of C and C++', () => {
    // C11 6.4.1 with the additions of C23; C++ [lex.key] with the alternative tokens of [lex.digraph].
    const c = 'auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while _Alignas _Alignof _Atomic _Bool _Complex _Generic _Imaginary _Noreturn _Static_assert _Thread_local alignas alignof bool constexpr false nullptr static_assert thread_local true typeof typeof_unqual _BitInt _Decimal32 _Decimal64 _Decimal128';
    const cpp = 'alignas alignof asm auto bool break case catch char char8_t char16_t char32_t class concept const consteval constexpr constinit const_cast continue contract_assert co_await co_return co_yield decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept nullptr operator private protected public register reinterpret_cast requires return short signed sizeof static static_assert static_cast struct switch template this thread_local throw true try typedef typeid typename union unsigned using virtual void volatile wchar_t while and and_eq bitand bitor compl not not_eq or or_eq xor xor_eq';
    for (const w of c.split(' ')) expect(refusedName(w, false), w).toBeTruthy();
    for (const w of cpp.split(' ')) for (const use of ['symbol', 'value'] as const) expect(refusedName(w, true, use), w).toBeTruthy();
    // Free in C, so a warning only.
    for (const w of ['bitor', 'not_eq', 'static_cast', 'co_await', 'wchar_t']) expect(nameFault(w), w).toMatchObject({ cppOnly: true });
    // Words that only look like one.
    for (const w of ['override', 'final', 'module', 'import', 'Static_cast', 'bit_or']) expect(nameFault(w), w).toBeUndefined();
  });
  it('suggests a name that is itself accepted', () => {
    expect(usableName('Probe Health')).toBe('Probe_Health');
    for (const name of ['Probe Health!', '2nd', 'class', 'int', ' a-b ', 'Température']) expect(nameFault(usableName(name)!), name).toBeUndefined();
    expect(usableName('!!')).toBeUndefined();
    expect(nameAdvice('Full power', 'value')).toBe('Full power cannot be used as a name in code: it may only hold the letters A to Z, digits and underscores. Try Full_power.');
  });
});

describe('Checks', () => {
  const cases: [string, Project, Finding['level'], string][] = [
    ['message', messageNamed(sampleProject(), 'Air Data'), 'Error', 'Air Data'],
    ['message, C++ only', messageNamed(sampleProject(), 'class'), 'Warning', 'class'],
    ['frame', frameNamed(sampleProject(), 'Air Data'), 'Error', 'Air Data'],
    ['field', entry(sampleProject(), 'ICD-SIG-0611', { name: 'air speed' }), 'Error', 'air speed'],
    ['blank field', entry(sampleProject(), 'ICD-SIG-0611', { name: '' }), 'Error', '(blank)'],
    ['enumeration', entry(sampleProject(), SOURCE, { value: 'Source Select' }), 'Error', 'Source Select'],
    ['value', valueNamed(sampleProject(), 'Full power'), 'Error', 'Full power'],
    ['value, C++ only', valueNamed(sampleProject(), '2nd'), 'Warning', '2nd'],
  ];
  it.each(cases)('has one finding for a bad name of a %s, which matches every note of the generator', (_what, made, level, name) => {
    const p = reload(made);
    const found = named(runChecks(p));
    expect(found.map((f) => [f.level, f.text.includes(`${name} cannot be used as a name in`)])).toEqual([[level, true]]);
    const notes = (['c', 'cpp'] as const).map((lang) => codegenBuses(p).flatMap((b) => generateHeader(p, b.name, lang, 'values').definitions.flatMap((d) => d.notes.filter((n) => /cannot be used as a name in code/.test(n)))));
    expect(notes[0].length > 0).toBe(level === 'Error');
    expect(notes[1].length).toBeGreaterThan(0);
    for (const note of notes.flat()) expect(note).toContain(`${name} cannot be used`);
  });
  it('finds nothing in the sample, in examples or in a reserved value', () => {
    expect(named(runChecks(sampleProject()))).toEqual([]);
    expect(named(runChecks(valueNamed(sampleProject(), 'Not used', 3)))).toEqual([]);
    const p = messageNamed(sampleProject(), 'Air Data');
    expect(named(runChecks({ ...p, realizations: p.realizations.map((r) => ({ ...r, example: true })) }))).toEqual([]);
  });
  it('names the message once when it is sent in several frames, and says nothing of one that ends up usable', () => {
    const split = (name: string) => { const p = messageNamed(sampleProject(), name); return { ...p, realizations: p.realizations.map((r) => (r.id === 'ICD-PHY-0301' ? { ...r, frames: [...r.frames, { ...r.frames[0], id: 'ICD-PHY-0301-F2' }] } : r)) }; };
    expect(named(runChecks(split('Air Data')))).toHaveLength(1);
    expect(named(runChecks(split('class')))).toEqual([]);
  });
  it('leads to the record', () => {
    expect(named(runChecks(messageNamed(sampleProject(), 'Air Data')))[0].targets[0]).toMatchObject({ screen: 'messages', param: AIR });
    expect(named(runChecks(valueNamed(sampleProject(), 'Full power')))[0].targets).toEqual([expect.objectContaining({ screen: 'signals', param: SOURCE })]);
    expect(named(runChecks(entry(sampleProject(), 'ICD-SIG-0611', { name: 'air speed' })))[0].targets).toEqual(expect.arrayContaining([expect.objectContaining({ screen: 'messages', param: AIR, action: 'Locate field' })]));
  });
  it('stops a release only for a name that neither language takes', () => {
    const errors = (p: Project) => JSON.stringify(releaseBlockers(p)).match(/\d+ errors/)![0];
    expect(errors(messageNamed(sampleProject(), 'Air Data'))).not.toBe(errors(sampleProject()));
    expect(errors(messageNamed(sampleProject(), 'class'))).toBe(errors(sampleProject()));
  });
});

describe('analog links', () => {
  const p = analogProject();
  const c = channelOf(p, A);
  const message = p.messages.find((m) => m.signalIds.includes(c.signalId))!;
  const own = (name: string) => editChannel(p, A, (x) => ({ ...x, code: { name } }));
  const analogMessage = (name: string): Project => ({ ...p, messages: p.messages.map((m) => (m === message ? { ...m, name } : m)) });
  const notes = (q: Project, lang: 'c' | 'cpp') => generateHeader(q, 'ANA-SPL', lang, 'values').definitions.flatMap((d) => d.notes.filter((n) => /cannot be used as a name in code/.test(n)));
  it.each<[string, Project, string, Finding['level'], string]>([
    ['its own name', own('left sensor'), 'left sensor', 'Error', 'analog'], ['its own name, C++ only', own('bitor'), 'bitor', 'Warning', 'analog'], ['a blank name', own(''), '(blank)', 'Error', 'analog'],
    ['the name made from its signal', patchSignal(editChannel(p, A, ({ code: _, ...x }) => x), c.signalId, { name: '[2nd Sensor]' }), '2nd_sensor', 'Error', 'analog'], ['its message', analogMessage('Surface Sense'), 'Surface Sense', 'Error', 'messages'],
  ])('Checks finds what the generator refuses: %s', (_what, made, name, level, where) => {
    const q = reload(made);
    const found = named(runChecks(q));
    expect(found.map((f) => [f.level, f.where, f.text.includes(`${name} cannot be used`)])).toEqual([[level, where, true]]);
    expect(notes(q, 'c').length > 0).toBe(level === 'Error');
    expect(notes(q, 'cpp')).toEqual([`${name} cannot be used as a name in code.`]);
    for (const t of found[0].targets) expect(missingParts(q, t)).toEqual([]);
    if (where === 'analog') expect(found[0].targets).toContainEqual(expect.objectContaining({ screen: 'analog', param: 'ANA-SPL', target: expect.objectContaining({ channel: A }) }));
  });
  it('are looked at before the scaling is stated, when the generator does not get as far as the name', () => {
    const q = editChannel(own('left sensor'), A, ({ scaling: _, ...x }) => x);
    expect(notes(q, 'c')).toEqual([]);
    expect(named(runChecks(q))).toHaveLength(1);
  });
  it('have no name in code without a converter, or as an example', () => {
    const direct = editReceiver(editChannel(own('left sensor'), A, (x) => ({ ...x, source: { ...x.source, kind: 'direct' } })), A, { kind: 'direct' });
    expect(named(runChecks(direct))).toEqual([]);
    const q = own('left sensor');
    expect(named(runChecks({ ...q, realizations: q.realizations.map((r) => ({ ...r, example: true })) }))).toEqual([]);
    expect(named(runChecks(p))).toEqual([]);
  });
  it('refuse a new bad name in the channel form, and let one be that is there already', () => {
    const f = channelFields(c, 'deg')[0].fields.find((x) => x.key === 'code.name')!;
    expect(fromText(f, { '': 'left sensor' }, undefined)).toEqual({ problem: expect.stringMatching(/Try left_sensor/), part: '' });
    expect(fromText(f, { '': 'left sensor' }, 'left sensor')).toEqual({ value: 'left sensor' });
    expect(fromText(f, { '': 'left_sensor' }, undefined)).toEqual({ value: 'left_sensor' });
  });
});

describe('a new name', () => {
  const form = (x: Partial<SignalForm>): SignalForm => ({ ...emptyForm(), name: 'Heater Mode', ...x });
  it('is refused in the definition of a signal', () => {
    const p = sampleProject();
    expect(formProblems(p, form({ type: 'enum', enumValues: [row('0', 'Off'), row('1', 'Full power'), row('2', '2nd'), row('3', 'Not used', true)] }))).toEqual({
      'enumValues.1.name': expect.stringMatching(/Try Full_power\./), 'enumValues.2.name': expect.stringMatching(/C\+\+ code.*Try N2nd\./),
    });
    expect(formProblems(p, form({}))).toEqual({});
  });
  it('of a signal is judged by what code makes of it', () => {
    const p = sampleProject();
    expect(formProblems(p, form({ name: '2nd Stage' })).name).toMatch(/Code calls this signal 2nd_stage\..*starts with a digit/);
    expect(formProblems(p, form({ name: '[Default]' })).name).toMatch(/reserved word in C/);
    expect(formProblems(p, form({ name: '温度' })).name).toMatch(/letters from A to Z/);
  });
  it('is refused in Add signal, and the review of names that are fine has no finding about them', () => {
    const p = hardware();
    const d = logical(p);
    for (const name of ['Probe Health', 'Probe Health!', 'class']) expect(draftMessageProblems(p, { ...d, message: { ...d.message, name } }), name).toEqual([{ field: 'name', text: expect.stringMatching(/cannot be used as a name/) }]);
    expect(draftMessageProblems(p, d)).toEqual([]);
    expect(signalProblems(p, { ...d, signal: { ...d.signal, type: 'enum', enumValues: [row('0', 'Off'), row('1', 'Full power')] } })).toEqual([{ field: 'enumValues.1.name', text: expect.stringMatching(/Try Full_power/) }]);
    expect(reviewOf(p, complete(p)).added.filter((x) => x.finding.rule === 'code-name')).toEqual([]);
  });
  it('is refused in the message editor', () => {
    const p = sampleProject();
    const f = { ...messageForm(p), subsystem: 'air', name: 'Fuel Status' };
    expect(messageProblems(p, f).name).toMatch(/Try Fuel_Status/);
    expect(messageProblems(p, { ...f, name: 'Air Data' }, AIR).name).toMatch(/Try Air_Data/);
  });
});

describe('a name the project holds already', () => {
  it('does not stop the rest of a message from being edited, and is not changed', () => {
    const p = reload(messageNamed(sampleProject(), 'Air Data'));
    const m = p.messages.find((x) => x.id === AIR)!;
    const q = editMessage(p, AIR, { ...messageForm(p, m), description: 'New text.' });
    expect(q.messages.find((x) => x.id === AIR)).toMatchObject({ name: 'Air Data', description: 'New text.' });
  });
  it('does not stop the rest of a signal from being edited or replaced', () => {
    const base = valueNamed(sampleProject(), 'Full power');
    const s = base.signals.find((x) => x.id === SOURCE)!;
    const form = { ...formOf(s), latencyMs: '75' };
    expect(changeProblems(base, s, form)).toEqual({});
    const fixed = { ...base, committed: { ...base.committed, signals: base.signals } };
    expect(replaceProblem(fixed, SOURCE, form)).toBeUndefined();
    const free = { ...base, committed: { ...base.committed, signals: [] }, baselines: [] };
    expect(editSignal(free, SOURCE, form).signals.find((x) => x.id === SOURCE)).toMatchObject({ latencyMs: 75, enumValues: expect.arrayContaining([expect.objectContaining({ name: 'Full power' })]) });
    // Another bad name beside it is a new one.
    expect(changeProblems(base, s, { ...form, enumValues: form.enumValues.map((v, i) => (i === 1 ? { ...v, name: 'Half power' } : v)) })).toEqual({ 'enumValues.1.name': expect.stringMatching(/Half_power/) });
  });
});

describe('on screen', () => {
  let store: ReturnType<typeof useProject>;
  const Spy = () => { store = useProject(); return null; };
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
  const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  beforeEach(() => { endDraft(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
  afterEach(() => { cleanup(); endDraft(); vi.restoreAllMocks(); });

  it('Add signal stays at the step, with the message at the field', () => {
    navigate('signals');
    render(<ProjectProvider initial={hardware()}><Spy /><Shell /></ProjectProvider>);
    press('New signal');
    type('Name', 'Heater Mode');
    press('Enumeration');
    type('Name of value 1', 'Full power');
    type('Minimum update rate, Hz', '20');
    press('Continue');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Define the signal');
    const cell = screen.getByLabelText('Name of value 1');
    expect(cell.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(cell.getAttribute('aria-describedby')!)!.textContent).toMatch(/Try Full_power/);
    type('Name of value 1', 'Full_power');
    press('Continue');
    press('Create a message');
    type('Message name', 'Probe Health');
    press('Continue');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Choose the message');
    expect(document.getElementById(screen.getByLabelText('Message name').getAttribute('aria-describedby')!)!.textContent).toMatch(/Try Probe_Health/);
    expect(store.dirty).toBe(false);
  });
  it('the finding opens the message', () => {
    navigate('checks');
    render(<ProjectProvider initial={messageNamed(sampleProject(), 'Air Data')}><Spy /><Shell /></ProjectProvider>);
    fireEvent.click(screen.getAllByRole('button', { name: /Air Data/ })[0]);
    fireEvent.click(within(document.body).getAllByRole('link', { name: 'Open in Messages: Air Data' })[0]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Air Data');
  });
});
