import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { approve } from '../src/core/approvals';
import { blockedText, candidateOf, release } from '../src/core/baselines';
import type { Project } from '../src/core/model/types';
import { evaluateRelease } from '../src/core/releaseEvaluation';
import { releaseNow } from '../src/core/releaseNow';
import { checksOf } from '../src/core/shared';
import { policyIn, PRESETS, setReleasePolicy, type PolicyValues } from '../src/core/releasePolicy';
import { stored } from '../src/core/stored/names';
import { Shell } from '../src/webview/App';
import { ApprovalsPanel } from '../src/webview/components/ApprovalsPanel';
import { AssessmentStep } from '../src/webview/components/prepareRelease/AssessmentStep';
import { filesOf, newRelease, notWritten } from '../src/webview/lib/prepareRelease';
import { releaseGuide } from '../src/webview/lib/prepareReleaseSession';
import { navigate, parseHash } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { fromFiles, toFiles } from './present';
import { puffin } from './puffin';
import { releasable } from './releaseFixture';
import { complete } from './simulinkFixture';

/* Issue #403: the screens of the release policy. What blocks is judged in core, and the screens show it. */

const NOW = '2026-05-06T07:08:09Z';
let link: { postMessage: (m: ToHost) => void } | undefined;
vi.mock('../src/webview/model/host', async (real) => ({ ...(await real<object>()), host: () => link }));
let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const radio = (name: RegExp) => screen.getByRole('radio', { name }) as HTMLInputElement;
const box = (name: RegExp) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
const page = () => document.body.textContent!;
const rules = () => screen.getByRole('table', { name: 'Rules of the release policy' });
const own = (values: Partial<PolicyValues> = {}): PolicyValues => ({ rules: PRESETS.development.rules, files: [], ...values });

const show = (p: Project) => {
  act(() => navigate('baselines'));
  render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const toStep = (step: 1 | 2 | 4) => {
  press('Prepare a baseline release');
  fireEvent.change(screen.getByLabelText('Released by'), { target: { value: 'someone' } });
  if (step > 1) press('Continue');
  if (step > 2) { press('Continue'); press('Continue to review'); }
};

beforeEach(() => { link = undefined; releaseGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); releaseGuide.end(); vi.restoreAllMocks(); });

describe('the reasons in Prepare a baseline release', () => {
  it.each(['development', 'integration', 'controlled'] as const)('are those of the core for %s', (preset) => {
    const p = setReleasePolicy(releasable(), preset);
    render(<ProjectProvider initial={p}><AssessmentStep base={p} against="" /></ProjectProvider>);
    for (const more of screen.queryAllByRole('button', { name: /^Show all/ })) fireEvent.click(more);
    const shown = [...document.querySelectorAll('[data-reason]')].map((x) => `${x.getAttribute('data-effect')} ${x.getAttribute('data-reason')}`);
    const { reasons } = evaluateRelease(p);
    expect(reasons.length).toBeGreaterThan(0);
    // Each group has the order of the evaluation, and the groups are in its order too, but for optional and listed.
    expect([...shown].sort()).toEqual(reasons.map((r) => `${r.effect} ${r.key}`).sort());
    for (const r of reasons) expect(page()).toContain(r.text);
    for (const r of reasons.filter((x) => x.effect === 'blocks')) expect(page()).toContain(r.mend);
  });

  it('are in the step of the workflow, each with a link to its place', () => {
    show(setReleasePolicy(releasable(), 'controlled'));
    toStep(2);
    expect(screen.getByRole('heading', { name: 'Blocks the release' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Listed, does not block' })).toBeTruthy();
    expect(page()).not.toContain('nothing here blocks the release');
    const blocking = document.querySelector('[data-effect="blocks"]')!;
    expect(within(blocking as HTMLElement).getAllByRole('link', { name: /^(Open|Mend) / })[0].getAttribute('href')).toMatch(/^#/);
  });

  it('are counted in one way on Baselines and in each step, and each step says whether it blocks', () => {
    const p = setReleasePolicy(releasable(), 'controlled');
    show(p);
    const { blockers } = releaseNow(p);
    const all = blockedText(blockers)!;
    expect(all).toMatch(/missing approvals .* and \d+ points of the release policy$/);
    expect(document.getElementById('release-reason')!.textContent).toBe(all);
    toStep(2);
    expect(screen.getAllByRole('status').map((x) => x.textContent)).toContain(`${all}.`);
    const points = Number(/(\d+) points/.exec(all)![1]);
    const note = (title: string) => screen.getByRole('heading', { name: title }).closest('.panel-head')!.querySelector('.note')!.textContent;
    expect([note('Blocks the release'), note('Blocks the release, settled in step 3')]).toEqual([`${points}`, `${p.approvals.length}`]);
    press('Continue');
    // Finished, and still not done.
    const steps = () => within(screen.getByRole('navigation', { name: 'Steps' })).getAllByRole('button').map((x) => x.textContent);
    expect(steps()[1]).toContain('Blocks the release');
    expect(steps()[1]).not.toContain('Done');
    expect(screen.getByText(`${points} points of the release policy`)).toBeTruthy();
    press('Go to step 2');
    press('Continue');
    press('Continue to review');
    expect(steps()[2]).toContain('Blocks the release');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(`Blocked by ${points} points of the release policy.`);
    for (const [text, step] of [[/points of the release policy/, 2], [/missing approvals/, 3]] as const) expect(within(within(alert).getByText(text)).getByRole('button', { name: `Go to step ${step}` })).toBeTruthy();
  });

  it('are listed once, and a warning that can be accepted leads to where that is done', () => {
    const p = setReleasePolicy(releasable(), 'controlled');
    show(p);
    toStep(2);
    for (const title of ['Open findings', 'Not assessed', 'Accepted warnings']) expect(screen.queryByRole('heading', { name: title })).toBeNull();
    for (const more of screen.queryAllByRole('button', { name: /^Show all/ })) fireEvent.click(more);
    const link = screen.getAllByRole('link', { name: /^Accept in Checks: / })[0];
    const { finding } = parseHash(link.getAttribute('href')!).target!;
    expect(checksOf(p).findings.find((f) => f.id === finding)!.level).toBe('Warning');
    fireEvent.click(link);
    expect(screen.getAllByRole('button', { name: /^Accept warning for / }).length).toBeGreaterThan(0);
    press('Back to the draft');
    expect(screen.getByRole('heading', { name: 'Blocks the release' })).toBeTruthy();
  });

  it('has one line for what is not assessed for the same reason, and says how many Checks counts', async () => {
    const p = setReleasePolicy(await puffin(), 'controlled');
    render(<ProjectProvider initial={p}><AssessmentStep base={p} against="" /></ProjectProvider>);
    const lines = evaluateRelease(p).reasons.filter((r) => r.rule === 'open').length;
    const all = checksOf(p).unassessed.length;
    expect(all).toBeGreaterThan(lines);
    expect(page()).toContain(`Checks counts ${all} that are not assessed. Those that say the same are one line here, so there are ${lines} lines.`);
  });

  it('are not there, and the step reads as before, without a policy', () => {
    show(releasable());
    toStep(2);
    expect(page()).toContain('No error is open, so nothing here blocks the release.');
    expect(screen.queryByRole('heading', { name: 'Blocks the release' })).toBeNull();
    expect(document.querySelector('[data-reason]')).toBeNull();
  });

  it('say that a policy cannot be read', () => {
    show({ ...releasable(), releasePolicy: { form: 1, estimate: 'block' } });
    toStep(2);
    expect(document.querySelector('[data-reason="policy:unreadable"]')!.textContent).toContain('does not know');
  });
});

describe('choosing a release policy', () => {
  it('leaves a project without one as it was, with one button more', () => {
    show(releasable());
    expect((screen.getByLabelText('When an approval is missing') as HTMLSelectElement).value).toBe('warn');
    expect(button('Choose a release policy').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(/Release policy:/)).toBeNull();
  });

  it('shows what each rule does and which change, and applies them with one Undo', () => {
    const p = releasable();
    const approved = approve(p, candidateOf(p), p.approvals[0], 'R. Viewer', NOW).project;
    show(approved);
    press('Choose a release policy');
    expect(document.activeElement).toBe(radio(/^No release policy/));
    expect(button('Use this policy').disabled).toBe(true);
    // Before anything is chosen.
    expect(document.getElementById(button('Use this policy').getAttribute('aria-describedby')!)!.textContent).toContain('you can change it, but not take it away again');
    fireEvent.click(radio(/^Integration/));
    const row = within(rules()).getByRole('row', { name: /^An approval that is asked for/ });
    expect(row.textContent).toContain('Blocks the release');
    expect(row.textContent).toContain('Changes. Now: Listed, does not block');
    expect(within(rules()).getByRole('row', { name: /Files that the release/ }).textContent).toContain('C headers, C++ headers');
    expect(page()).toContain('A change of the release policy cancels the approvals. 1 approval given for the design as it is now will no longer count.');
    press('Use this policy');
    expect(policyIn(now.project)!.policy).toMatchObject({ preset: 'integration', number: 1 });
    expect(page()).toContain('Release policy: Integration, version 1.');
    expect(page()).toContain('Nothing can be released until you save.');
    expect(page()).toContain('the release policy is another one now');
    expect(screen.queryByLabelText('When an approval is missing')).toBeNull();
    expect(document.activeElement).toBe(button('Change the release policy'));
    act(() => now.undo());
    expect(now.project).toBe(approved);
  });

  it('takes own rules, and offers no level that a rule cannot have', () => {
    show(releasable());
    press('Choose a release policy');
    fireEvent.click(radio(/^Own rules/));
    const levels = (name: RegExp) => [...(screen.getByRole('combobox', { name }) as HTMLSelectElement).options].map((o) => o.value);
    expect(levels(/^An approval/)).toEqual(['report', 'block']);
    expect(levels(/^Every other open warning/)).toEqual(['report', 'settle']);
    fireEvent.change(screen.getByRole('combobox', { name: /^Every other open warning/ }), { target: { value: 'settle' } });
    fireEvent.click(box(/^Pin lists/));
    press('Use this policy');
    expect(policyIn(now.project)!.policy).toMatchObject({ preset: 'own', rules: { warnings: 'settle' }, files: ['pins'] });
  });

  it('is in tables that stack their columns in a narrow window, and stay tables for a screen reader', () => {
    show(releasable());
    press('Choose a release policy');
    fireEvent.click(radio(/^Own rules/));
    for (const table of [rules(), screen.getByRole('columnheader', { name: 'Step' }).closest('table')!]) {
      expect(table.closest('.nr')).toBeTruthy();
      expect(table.style.minWidth).toBe('');
      expect(table.querySelectorAll('tr:not([role=row]), td:not([role=cell]), tbody th:not([role=rowheader])')).toHaveLength(0);
    }
  });

  it('closes with Escape and puts the focus back', () => {
    show(releasable());
    press('Choose a release policy');
    fireEvent.keyDown(radio(/^No release policy/), { key: 'Escape' });
    expect(screen.queryByRole('radio')).toBeNull();
    expect(document.activeElement).toBe(button('Choose a release policy'));
    expect(now.project.releasePolicy).toBeUndefined();
  });

  it('offers a new one in place of one that cannot be read', () => {
    show({ ...releasable(), releasePolicy: { form: 9, number: 4 } });
    expect(screen.getByRole('alert').textContent).toContain('cannot be read, so nothing can be released');
    expect(button('Release baseline 2.4').disabled).toBe(true);
    press('Choose a new release policy');
    expect(button('Use this policy').disabled).toBe(true);
    fireEvent.click(radio(/^Development/));
    press('Use this policy');
    expect(policyIn(now.project)!.policy).toMatchObject({ preset: 'development', number: 5 });
  });

  it('is off in a project that cannot be edited, and the policy can still be read', async () => {
    const p = setReleasePolicy(releasable(), 'controlled');
    link = { postMessage: (m) => { if (m.type === 'ready') queueMicrotask(() => act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type: 'project', reason: 'load', session: 1, revision: 'v1', project: stored(p), folder: '/data/icd', readOnly: 'You can read this project.' } satisfies ToWebview })))); } };
    act(() => navigate('baselines'));
    render(<ProjectProvider><Grab /><Shell /></ProjectProvider>);
    await screen.findByText('Release policy: Controlled, version 1.');
    expect(button('Change the release policy').closest('fieldset')!.disabled).toBe(true);
    expect(within(rules()).getAllByRole('row').length).toBeGreaterThan(9);
  });

  it('is no edit where the project is governed, but an act of the project manager', async () => {
    const p = setReleasePolicy(releasable(), 'integration');
    const governed = { account: 'ann', rights: [], rules: { number: 1, required: [], selfApproval: false }, commits: 0, releases: 0, approvals: [] };
    link = { postMessage: (m) => { if (m.type === 'ready') queueMicrotask(() => act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type: 'project', reason: 'load', session: 1, revision: 'v1', project: stored(p), folder: '/data/icd', governed } as unknown as ToWebview })))); } };
    render(<ProjectProvider><Grab /><ApprovalsPanel /></ProjectProvider>);
    await screen.findByText('Release policy: Integration, version 1.');
    const change = button('Change the release policy');
    expect([change.getAttribute('aria-disabled'), change.title]).toEqual(['true', 'Only a project manager can change this.']);
  });
});

describe('the files that a policy asks for', () => {
  it('are on, say why, and can be left out, as they can be written later', () => {
    show(setReleasePolicy(complete(), own({ files: ['pins', 'simulink'] })));
    toStep(4);
    expect([box(/MATLAB files for Simulink/).checked, box(/MATLAB files for Simulink/).disabled]).toEqual([true, false]);
    expect(page()).toContain('The release does not wait for them to be written');
    expect(page()).toContain('The release policy asks for it.');
    const files = screen.getByRole('table', { name: 'Files to make' });
    expect(files.textContent).toContain('icd_bus_CAN_A.m');
    const pins = within(files).getAllByRole('checkbox', { name: /[Pp]in list/ })[0] as HTMLInputElement;
    expect([pins.checked, pins.disabled]).toEqual([true, false]);
    fireEvent.click(pins);
    expect(pins.checked).toBe(false);
    fireEvent.click(box(/MATLAB files for Simulink/));
    expect(box(/MATLAB files for Simulink/).checked).toBe(false);
    expect(files.textContent).not.toContain('icd_bus_CAN_A.m');
    fireEvent.click(box(/MATLAB files for Simulink/));
    expect(files.textContent).toContain('icd_bus_CAN_A.m');
  });

  it('are chosen to begin with, and left out where the draft says so', () => {
    const p = complete();
    const made = release(setReleasePolicy(p, own()), candidateOf(p), '2.4', 'someone', NOW).project.baselines[0];
    // Only the list of files is looked at here, so the release does not have to pass with these.
    const b = { ...made, policy: { ...made.policy!, effective: { ...made.policy!.effective, files: ['pins', 'python-codecs'] as const } } } as unknown as typeof made;
    const all = filesOf(b, newRelease(p)).files.map((f) => f.key);
    const got = filesOf(b, newRelease(p));
    expect([got.options.codecs?.python, got.off, got.files.some((f) => f.kind === 'python-codecs')]).toEqual([true, [], true]);
    expect(filesOf(b, { ...newRelease(p), off: all }).off).toEqual(all);
    const none = { ...newRelease(p), off: ['pins'], noCodecs: true as const };
    expect(filesOf(b, none).files.some((f) => f.key.startsWith('codec:'))).toBe(false);
    expect(notWritten(b, none, () => true)).toEqual([]);
    // What was left out as a kind is named as well as what was left out as a file.
    expect(notWritten(b, none, (key) => key !== 'pins' && !key.startsWith('codec:'))).toEqual(expect.arrayContaining(['Pin lists', expect.stringMatching(/^Python codec/)]));
    // Without a policy the draft is taken as it is.
    expect(filesOf({ ...made, policy: undefined }, { ...newRelease(p), off: all }).off).toEqual(all);
  });
});

describe('a release', () => {
  it('says which policy it was made under, and one without says nothing', () => {
    const p = setReleasePolicy(releasable(), 'development');
    show(release(p, candidateOf(p), '2.4', 'someone', NOW).project);
    expect(screen.getAllByText('Release policy: Development, version 1')).toHaveLength(1);
  });
});

/** A host that opens a project from its files and stores what it is told to save. */
function hosted(p: Project) {
  const saves: ToHost[] = [];
  const say = (m: ToWebview) => window.dispatchEvent(new MessageEvent('message', { data: JSON.parse(JSON.stringify(m)) }));
  link = {
    postMessage: (m) => queueMicrotask(() => act(() => {
      if (m.type === 'ready') say({ type: 'project', reason: 'load', session: 1, revision: 'v1', project: stored(p), folder: '/data/icd', user: 'someone' });
      if (m.type === 'save') { saves.push(m); say({ type: 'saved', session: 1, version: m.version, revision: `v${saves.length + 1}` }); }
      if (m.type === 'exportFolder') say({ type: 'exportFolder', id: m.id, path: '/out' });
      if (m.type === 'exportBytes') say({ type: 'exported', id: m.id, outcome: 'saved' });
    })),
  };
  return saves;
}

it('choose a policy, save, approve, release, and open the release again', async () => {
  const saves = hosted(releasable());
  act(() => navigate('baselines'));
  const first = render(<ProjectProvider><Grab /><Shell /></ProjectProvider>);
  await screen.findByRole('button', { name: 'Choose a release policy' });
  press('Choose a release policy');
  fireEvent.click(radio(/^Own rules/));
  fireEvent.change(screen.getByRole('combobox', { name: /^An approval/ }), { target: { value: 'block' } });
  press('Use this policy');
  // Not before it is saved.
  expect(button('Release baseline 2.4').disabled).toBe(true);
  press('Save');
  await waitFor(() => expect(now.dirty).toBe(false));
  for (const role of now.project.approvals) {
    press(`Record ${role}`);
    fireEvent.change(screen.getByLabelText('Approved by'), { target: { value: 'R. Viewer' } });
    press('Record approval');
  }
  press('Prepare a baseline release');
  press('Continue');
  expect(document.querySelector('[data-effect="blocks"]')).toBeNull();
  press('Continue');
  press('Continue to review');
  expect(page()).toContain('Own rules, version 1');
  for (const x of within(screen.getByRole('table', { name: 'Files to make' })).getAllByRole('checkbox')) if (/Will be skipped/.test(x.closest('tr')!.textContent!)) fireEvent.click(x);
  press('Choose a folder');
  await screen.findByText(/^\/out/);
  press('Release baseline 2.4 and save');
  await screen.findByText(/The package is complete/);
  expect(page()).toContain('Checks as reported by the workbench that released it');
  expect(saves.length).toBeGreaterThan(1);

  // As another window finds it in the folder.
  const again = fromFiles(toFiles(now.saved));
  first.unmount();
  releaseGuide.end();
  cleanup();
  hosted(again);
  act(() => navigate('baselines'));
  render(<ProjectProvider><Grab /><Shell /></ProjectProvider>);
  await screen.findByText('Release policy: Own rules, version 1');
  expect(page()).toContain('Checks as reported by the workbench that released it');
  expect(now.project.baselines[0]).toMatchObject({ label: '2.4', policy: { number: 1 }, evaluation: { result: 'passes' } });
  expect(now.dirty).toBe(false);
});
