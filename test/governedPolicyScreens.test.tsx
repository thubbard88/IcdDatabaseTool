import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement, type ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionHost } from '../src/extension/session';
import type { Answers, CheckReport, Governed, GovernedAct, Question, SecondCheck } from '../src/core/model/governed';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { ConflictError, type Access, type ProjectRepository, type Stored } from '../src/storage/repository';
import { blockersOf, candidateOf } from '../src/core/baselines';
import { checkStanding, governedPolicy, NAME_CHECKER, nameCheckerSql, POLICY_WAITS } from '../src/core/governed';
import { evaluateRelease } from '../src/core/releaseEvaluation';
import { PRESETS, rulingSum, type ReleasePolicy } from '../src/core/releasePolicy';
import type { Project } from '../src/core/model/types';
import { releasable } from './releaseFixture';

/* Issues 403 and 405: the screens of the release policy in a governed project, against a made-up server. */

const THEN = '2030-01-01T10:00:00.000Z';
const ME = 'ann_account';
const SHA = 'a'.repeat(64);
const RECHECK = { version: '0.0.40', sha256: SHA };
const NAMED = { account: 'icd_check', seen: '2030-01-01T09:00:00Z' };
const LAST = { event: 7, name: 'icd_check', date: THEN, revision: 'r1', passed: true, checker: RECHECK };

let held: { project: Project; number: number };
let is: { rights: Governed['rights']; readOnly?: string; rulesNumber: number; noPolicy?: true; check?: SecondCheck; releases: number; released?: Governed['released'] };
let answers: Partial<Answers>;
let acts: GovernedAct[];
let asked: Question[];
let refusal: string | undefined;
let running: Promise<unknown>[];
let here: boolean;
let now: ReturnType<typeof import('../src/webview/model/store').useProject>;

const governed = (): Governed => ({
  account: ME, rights: is.rights, rules: { number: is.rulesNumber, required: ['Systems', 'Safety'], selfApproval: false },
  commits: 1, releases: is.releases, approvals: [], ...(is.noPolicy ? { noPolicy: true as const } : {}), ...(is.check ? { check: is.check } : {}), ...(is.released ? { released: is.released } : {}),
});
const stored = (): Stored => ({ project: structuredClone(held.project), revision: `v${held.number}`, governed: governed() });
const access = (): Access => ({ ...(is.readOnly ? { edit: false as const, why: is.readOnly } : { edit: true as const }), governed: governed() });

function server(): ProjectRepository {
  return {
    load: async () => stored(),
    access: async () => access(),
    async save() { held = { ...held, number: held.number + 1 }; return `v${held.number}`; },
    async act(a, base) {
      acts.push(a);
      if (refusal) throw new Error(refusal);
      if (base !== `v${held.number}`) throw new ConflictError(stored());
      if (a.kind === 'rules') {
        is.rulesNumber++;
        const { releasePolicy: _had, ...rest } = held.project;
        held = { number: held.number + 1, project: a.policy === undefined ? held.project : a.policy === null ? rest : { ...rest, releasePolicy: { ...a.policy, number: 2 } } };
      }
      return stored();
    },
    async ask(q) {
      asked.push(q);
      if (refusal) throw new Error(refusal);
      return { about: q.about, answer: answers[q.about]! } as never;
    },
    watch: () => ({ dispose: () => {} }),
  };
}

const settled = async () => { await act(async () => { while (running.length) await running.shift(); }); };
const role = (right: Governed['rights'][number]['right'], r = '') => ({ right, role: r });
const MANAGER = [role('manage')];
const REVIEWER = [role('review', 'Systems')];
const READER = [role('read')];
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => { fireEvent.click(button(name)); await settled(); };
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const why = (name: string | RegExp) => button(name).getAttribute('title');
const off = (name: string | RegExp) => button(name).getAttribute('aria-disabled') === 'true';
const page = () => document.body.textContent!;
const radio = (name: RegExp) => screen.getByRole('radio', { name }) as HTMLInputElement;

async function open(load: () => Promise<ComponentType<any>>, props: object = {}) {
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const Screen = await load();
  const Spy = () => { now = useProject(); return now.source.folder ? createElement(Screen, props) : null; };
  render(<ProjectProvider><Spy /></ProjectProvider>);
  await settled();
  await waitFor(() => expect(now?.source.folder).toBeTruthy());
}
const baselines = async () => (await import('../src/webview/screens/Baselines')).Baselines;
const withPolicy = (preset: Parameters<typeof governedPolicy>[0], recheck: typeof RECHECK | null = null) => {
  held.project = { ...held.project, releasePolicy: governedPolicy(preset, recheck) };
};
/** A policy that has nothing against the content of the sample. */
const EASY = { rules: { ...PRESETS.development.rules, approvals: 'block' as const }, files: [] };
const checkOf = (more: Partial<SecondCheck> = {}): SecondCheck => ({ says: 'r1 has not been checked independently.', evidence: null, checkers: [NAMED], last: null, ...more });

beforeEach(() => {
  location.hash = '';
  held = { project: { ...releasable(), dispositions: [], approvals: ['Systems', 'Safety'] }, number: 0 };
  is = { rights: MANAGER, rulesNumber: 3, releases: 0 };
  [answers, acts, asked, refusal, running, here] = [{}, [], [], undefined, [], true];
  const host = new SessionHost(server, {
    post: (m: ToWebview) => { if (here) act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) }))); },
    ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {},
  }, { known: 'Typed Name', need: async () => 'Typed Name' }, undefined, { hold: () => {}, any: async () => false, find: async () => [], adopt: async () => true, drop: async () => {} });
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => {
    running.push(m.type === 'ready' ? host.start({ kind: 'folder', path: '/a' }) : host.receive(structuredClone(m)));
  } }));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { here = false; cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the release policy of a governed project', () => {
  it('is chosen by the project manager, at once and with a reason, and is no edit', async () => {
    await open(baselines);
    expect(page()).toContain('No release policy.');
    button('Choose a release policy').focus();
    await press('Choose a release policy');
    expect(document.activeElement).toBe(radio(/^No release policy/));
    expect(screen.queryByRole('radio', { name: /^Development/ })).toBeNull();
    expect(why('Use this policy')).toBe('Nothing is changed.');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('form', { name: 'Change the release policy' })).toBeNull();
    expect(document.activeElement).toBe(button('Choose a release policy'));
    await press('Choose a release policy');
    fireEvent.click(radio(/^Integration/));
    expect(why('Use this policy')).toBe('Give a reason. It is recorded with your account.');
    expect(page()).toContain('cancels every approval');
    expect(page()).not.toContain('Less strict');
    type('Reason', 'start of the rule');
    await press('Use this policy');
    expect(acts).toEqual([{ kind: 'rules', seen: 3, required: ['Systems', 'Safety'], selfApproval: false, reason: 'start of the rule', policy: governedPolicy('integration', null) }]);
    expect([now.dirty, document.activeElement?.textContent]).toEqual([false, 'The release policy is changed.']);
    expect(page()).toContain('Release policy: Integration, version 2');
  });

  it('says what becomes weaker, and takes it away', async () => {
    withPolicy('controlled', RECHECK);
    await open(baselines);
    await press('Change the release policy');
    expect(document.activeElement).toBe(radio(/^Controlled/));
    fireEvent.click(radio(/^Integration/));
    const form = () => screen.getByRole('form', { name: 'Change the release policy' }).textContent!;
    expect(form()).toContain('Less strict than now');
    expect(form()).toContain('A critical path that is within its limit by estimate only');
    expect(form()).toContain('Files that the release must be able to give');
    expect(form()).not.toContain('Less strict than now: The second check');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ask for a second check' }));
    expect(form()).toContain('The second check');
    fireEvent.click(radio(/^No release policy/));
    type('Reason', 'r');
    await press('Use this policy');
    expect(acts[0]).toMatchObject({ kind: 'rules', policy: null });
  });

  it('has own rules in which the approvals always block', async () => {
    withPolicy('integration');
    await open(baselines);
    await press('Change the release policy');
    fireEvent.click(radio(/^Own rules/));
    expect(screen.queryByRole('combobox', { name: /An approval that is asked for/ })).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Every other open warning' }), { target: { value: 'settle' } });
    type('Reason', 'r');
    await press('Use this policy');
    expect((acts[0] as { policy: ReleasePolicy }).policy).toMatchObject({ preset: 'own', rules: { approvals: 'block', warnings: 'settle' } });
  });

  it('asks for a second check with the version and checksum of a checker', async () => {
    withPolicy('integration');
    await open(baselines);
    await press('Change the release policy');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ask for a second check' }));
    type(/^Version of the checker/, '0.0.40');
    type(/^SHA-256/, 'abc');
    type('Reason', 'r');
    expect(why('Use this policy')).toContain('a SHA-256 in lower-case hex');
    type(/^SHA-256/, `  ${SHA.toUpperCase()} `);
    await press('Use this policy');
    expect((acts[0] as { policy: ReleasePolicy }).policy.recheck).toEqual(RECHECK);
    expect(page()).toContain(`checker 0.0.40`);
  });

  it.each([['a reviewer', REVIEWER], ['somebody who only reads', READER]])('is shown to %s, who cannot change it', async (_who, rights) => {
    withPolicy('integration');
    is.rights = rights;
    is.readOnly = 'You can read this project.';
    await open(baselines);
    expect(page()).toContain('Release policy: Integration');
    expect([off('Change the release policy'), why('Change the release policy')]).toEqual([true, 'Only a project manager can change this.']);
    await press('Change the release policy');
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('says on a server with an older form what it cannot do, and who updates it', async () => {
    is.noPolicy = true;
    await open(baselines);
    expect(why('Choose a release policy')).toBe(POLICY_WAITS);
    expect(page()).toContain('Ask the administrator of the database to bring it up to date');
  });
});

const report = (more: Partial<CheckReport> = {}): CheckReport => ({ ...evaluateRelease(held.project, held.project, undefined, { recheck: { fits: true } }), ...more });

describe('the state of the second check', () => {
  const STATES: [name: string, check: () => SecondCheck, label: string, text: string, mend: string | undefined, who: string][] = [
    ['passed', () => checkOf({ says: null, evidence: 7, last: LAST }), 'Passed', 'Checked again by the account icd_check with checker 0.0.40', undefined, 'somebody with the right to release'],
    ['failed', () => checkOf({ says: 'The independent check of r1 found 1 thing that blocks a release: x.', evidence: 7, last: { ...LAST, passed: false } }), 'Failed', 'found 1 thing that blocks a release', 'Mend what the report names, and commit.', 'right to edit'],
    ['old', () => checkOf({ says: 'The last independent check was of r1. The design changed since.', last: LAST }), 'Out of date', 'The design changed since.', 'Run the checker again', 'looks after the checker'],
    ['no right', () => checkOf({ says: 'The account that checked r1 may not do so any more. Run the check with another one.', last: LAST }), 'The account has no right any more', 'may not do so any more', 'A project manager gives the right to check', 'project manager'],
    ['none', () => checkOf({ says: 'r1 has not been checked independently. The checker was last seen on 2030-01-01 09:00 UTC. Run it again: icd-checker --project "Demo".' }), 'Not checked', 'icd-checker --project "Demo"', 'Run the checker again', 'looks after the checker'],
    ['never seen', () => checkOf({ says: 'r1 has not been checked independently. The checker has never been here. Ask the administrator of the database.', checkers: [{ ...NAMED, seen: null }] }), 'No checker has looked at this project yet', 'never been here', NAME_CHECKER, 'administrator of the database'],
  ];

  describe.each(STATES)('%s', (_name, check, label, text, mend, who) => {
    it.each([['a manager', MANAGER], ['a reviewer', REVIEWER], ['somebody who only reads', READER]])('is said to %s', async (_w, rights) => {
      withPolicy('integration', RECHECK);
      [is.rights, is.check] = [rights, check()];
      if (rights !== MANAGER) is.readOnly = 'You can read this project.';
      await open(baselines);
      const panel = screen.getByRole('heading', { name: 'Second check' }).closest('.panel') as HTMLElement;
      for (const said of [label, text, who, mend ?? '']) expect(panel.textContent).toContain(said);
    });
  });

  it('is not there where the policy asks for none', async () => {
    withPolicy('integration');
    await open(baselines);
    expect(screen.queryByRole('heading', { name: 'Second check' })).toBeNull();
    expect(page()).not.toContain('icd-checker');
  });

  it('gives the statement that names a checker, to copy, and runs nothing', async () => {
    withPolicy('integration', RECHECK);
    is.check = STATES[5][1]();
    await open(baselines);
    type('Account of the checker', "o'neill");
    const sql = screen.getByRole('textbox', { name: 'Statement for the administrator' }) as HTMLTextAreaElement;
    expect([sql.readOnly, sql.value]).toEqual([true, nameCheckerSql("o'neill", true, 'Second check of releases')]);
    expect(page()).toContain('icd_readers');
    expect([acts, asked.filter((q) => q.about === 'report')]).toEqual([[], []]);
  });

  it('shows the report, with what the workbench finds else, and looks again', async () => {
    withPolicy('integration', RECHECK);
    [is.rights, is.check] = [READER, STATES[1][1]()];
    const found = report();
    answers.report = { ...found, result: 'blocked', reasons: [...found.reasons, { key: 'errors:x', rule: 'errors', effect: 'blocks', nature: 'failing', item: 'Only the checker', text: 'sees this.', mend: 'm' }] };
    await open(baselines);
    button('Show the report').focus();
    await press('Show the report');
    expect(asked).toEqual([{ about: 'report', event: 7 }]);
    expect(screen.getByRole('heading', { name: 'Report of the checker icd_check, r118, 2030-01-01' }).closest('section')!.textContent).toContain('This is what the checker found.');
    expect(page()).toContain('Only the checker');
    expect(page()).toContain('The report finds this, and the workbench does not');
    expect(page()).toContain('The report counts.');
    answers.report = found;
    await press('Look again');
    expect(page()).not.toContain('The report finds this');
    expect(asked).toHaveLength(2);
    await press('Hide the report');
    expect(document.querySelector('[data-reason]')).toBeNull();
  });

  it('says why a report cannot be read', async () => {
    withPolicy('integration', RECHECK);
    is.check = STATES[1][1]();
    await open(baselines);
    refusal = 'There is no report of a second check under this event.';
    await press('Show the report');
    expect(screen.getByRole('alert').textContent).toBe(refusal);
  });
});

describe('what blocks, with a second check', () => {
  const approved = () => {
    held.project = { ...held.project, approvalRecords: ['Systems', 'Safety'].map((r) => ({ role: r, name: r, date: THEN, ...candidateOf(held.project), policy: rulingSum(held.project)! })) };
  };

  it('is no blocker once the check has passed', () => {
    withPolicy(EASY, RECHECK);
    approved();
    const g = (check: SecondCheck) => ({ ...governed(), check });
    const points = (check: SecondCheck) => evaluateRelease(held.project, held.project, undefined, { recheck: checkStanding(g(check)) }).reasons.filter((r) => r.rule === 'recheck');
    expect(points(checkOf({ says: null }))).toEqual([]);
    expect(points(checkOf())).toHaveLength(1);
    expect(blockersOf(held.project, held.project, { recheck: checkStanding(g(checkOf({ says: null }))) }).some((b) => b.kind === 'policy')).toBe(false);
  });

  it.each([['Baselines', baselines], ['Health', async () => (await import('../src/webview/screens/Health')).Health]] as const)('is not said on %s once it has passed', async (_name, load) => {
    withPolicy(EASY, RECHECK);
    approved();
    is.check = checkOf({ says: null, evidence: 7, last: LAST });
    is.rights = [role('release')];
    await open(load, {});
    await waitFor(() => expect(page()).not.toContain('Being worked out'));
    expect(page()).not.toContain('of the release policy');
  });

  it('is in step 2 in the words of the server, with the approvals that are missing', async () => {
    withPolicy('integration', RECHECK);
    is.check = checkOf();
    await open(async () => (await import('../src/webview/components/prepareRelease/AssessmentStep')).AssessmentStep, { base: held.project, against: '', governed: governed() });
    for (const more of screen.queryAllByRole('button', { name: /^Show all/ })) fireEvent.click(more);
    const blocking = [...document.querySelectorAll('[data-effect="blocks"]')].map((x) => x.textContent).join(' ');
    expect(blocking).toContain('r1 has not been checked independently.');
    expect(blocking).toContain('Systems');
    expect(blocking).toContain('This approval is missing');
  });

  it('is in step 3 in the words of the server', async () => {
    withPolicy(EASY, RECHECK);
    is.check = checkOf();
    await open(async () => (await import('../src/webview/components/prepareRelease/ApprovalsStep')).ApprovalsStep, { base: held.project, saved: held.project });
    const panel = screen.getByRole('heading', { name: 'What blocks this release' }).closest('.panel') as HTMLElement;
    expect(within(panel).getByText('r1 has not been checked independently.')).toBeTruthy();
    expect(panel.textContent).not.toContain('release policy');
    expect(screen.getByRole('heading', { name: 'Second check' })).toBeTruthy();
  });
});

describe('the marks of releases', () => {
  const release = (label: string, more: object = {}) => ({ label, state: 'Released' as const, date: THEN, actor: 'rel', ...more });

  it('say by which account a release was checked again, or that it was not', async () => {
    const checked = { name: 'icd_check', date: THEN, ...RECHECK, event: 12 };
    held.project = { ...held.project, baselines: [release('3', { checked }), release('2'), release('1')] };
    is.releases = 2;
    is.released = { 3: 12, 2: null };
    is.rights = READER;
    await open(baselines);
    const of = (label: string) => [...document.querySelectorAll('dl.kv > div')].find((x) => x.querySelector('dt')!.textContent === label)!.textContent!;
    expect(of('3')).toContain(`Checked again by the account icd_check with checker 0.0.40, ${THEN}`);
    expect(of('2')).toContain('Checks as reported by the releasing account. Not checked again');
    expect(of('1')).not.toContain('checked again');
    answers.report = report();
    await press('Show the report');
    expect(asked).toEqual([{ about: 'report', event: 12 }]);
    expect(page()).not.toContain('tamper');
    expect(page()).not.toContain('the workbench does not');
  });

  it('do not take the word of a release that the server did not make', async () => {
    held.project = { ...held.project, baselines: [release('1', { checked: { name: 'icd_check', date: THEN, ...RECHECK, event: 12 } })] };
    is.released = {};
    is.rights = READER;
    await open(baselines);
    expect(page()).toContain('Checks as written before the project was governed, not verified');
    expect(page()).not.toContain('Checked again by the account');
    expect(screen.queryByRole('button', { name: 'Show the report' })).toBeNull();
  });
});
