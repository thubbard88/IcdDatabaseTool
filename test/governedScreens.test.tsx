import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement, type ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionHost } from '../src/extension/session';
import type { Answers, GivenApproval, Governed, GovernedAct, Question } from '../src/core/model/governed';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { UnreachableError, ConflictError, type Access, type ProjectRepository, type Stored } from '../src/storage/repository';
import { candidateOf } from '../src/core/baselines';
import { FORM } from '../src/core/stored/names';
import { keptToShow } from '../src/core/stored/records';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { acceptWarning } from '../src/core/dispositions';
import { runChecks } from '../src/core/checks';
import { ACCOUNT, BEFORE, PROTECTED, PROTECTION, RECORDED, standingSaid, UPDATE_DUE } from '../src/core/governed';
import type { Project } from '../src/core/model/types';
import { FILES } from '../src/webview/lib/files';
import { href } from '../src/webview/lib/router';
import { releasable } from './releaseFixture';

/** The screens of a governed project against a made-up server. See governedPage.test.tsx for the store and the host. */

const THEN = '2030-01-01T10:00:00.000Z';
const ME = 'ann_account';

let held: { project: Project; number: number };
let is: { governed: boolean; rights: Governed['rights']; required: string[]; selfApproval: boolean; commits: number; releases: number; approvals: GivenApproval[]; readOnly?: string; rulesNumber: number; oldRules?: true; updateDue?: true; noPolicy?: true };
let answers: Partial<Answers>;
let acts: GovernedAct[];
let asked: Question[];
let refusal: string | undefined;
let gate: Promise<void> | undefined;
let tellChange: (s: Stored) => void;
let tellError: (e: Error) => void;
let tellFine: () => void;
let tellAccess: (a: Access) => void;
let running: Promise<unknown>[];
let here: boolean;
/** Files that were written, by their name. */
let disk: Map<string, string>;
let now: ReturnType<typeof import('../src/webview/model/store').useProject>;

const governed = (): Governed => ({
  account: ME, rights: is.rights, rules: { number: is.rulesNumber, required: is.required, selfApproval: is.selfApproval },
  commits: is.commits, releases: is.releases, approvals: is.approvals, ...(is.oldRules ? { oldRules: is.oldRules } : {}), ...(is.updateDue ? { updateDue: is.updateDue } : {}), ...(is.noPolicy ? { noPolicy: is.noPolicy } : {}),
});
const stored = (): Stored => ({ project: structuredClone(held.project), revision: `v${held.number}`, ...(is.governed ? { governed: governed() } : {}) });
const access = (): Access => ({ ...(is.readOnly ? { edit: false as const, why: is.readOnly } : { edit: true as const }), ...(is.governed ? { governed: governed() } : {}) });
const put = (project: Project) => { held = { project, number: held.number + 1 }; };

function server(): ProjectRepository {
  return {
    load: async () => stored(),
    access: async () => access(),
    async save(project, base) {
      await gate;
      if (base !== `v${held.number}`) throw new ConflictError(stored());
      put(project);
      return `v${held.number}`;
    },
    async act(a, base) {
      acts.push(a);
      await gate;
      if (refusal) throw new Error(refusal);
      if (base !== `v${held.number}`) throw new ConflictError(stored());
      const p = held.project;
      if (a.kind === 'approve') {
        const record = { role: a.role, name: ME, date: THEN, ...candidateOf(p) };
        is.approvals = [{ ...record, event: 9, verified: true, counts: true }, ...is.approvals];
        put({ ...p, approvalRecords: [...(p.approvalRecords ?? []), record] });
      } else if (a.kind === 'revoke') {
        is.approvals = is.approvals.filter((x) => x.event !== a.event);
        put(p);
      } else if (a.kind === 'withdraw') put({ ...p, dispositions: p.dispositions!.filter((d) => d.finding !== a.finding) });
      else if (a.kind === 'release') {
        is.releases++;
        const c = candidateOf(p);
        put({ ...p, baseline: a.release.label, nextRelease: a.next!, baselines: [{ ...a.release, state: 'Released', date: THEN, actor: ME, id: `${a.release.label}-x`, ...c, approvals: { given: [], missing: [] }, format: FORM, snapshot: structuredClone(keptToShow(p).committed) }, ...p.baselines] });
      } else if (a.kind === 'rules') {
        [is.required, is.selfApproval, is.rulesNumber] = [a.required, a.selfApproval, is.rulesNumber + 1];
        put({ ...p, approvals: a.required });
      } else put(p);
      return stored();
    },
    async ask(q) {
      asked.push(q);
      if (refusal) throw new Error(refusal);
      return { about: q.about, answer: answers[q.about]! } as never;
    },
    watch: (onChange, onError, onFine, onAccess) => { [tellChange, tellError, tellFine, tellAccess] = [onChange, onError, () => onFine!(false), onAccess!]; return { dispose: () => {} }; },
  };
}

const settled = async () => { await act(async () => { while (running.length) await running.shift(); }); };
const role = (right: Governed['rights'][number]['right'], r = '') => ({ right, role: r });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => { fireEvent.click(button(name)); await settled(); };
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const off = (name: string | RegExp) => button(name).getAttribute('aria-disabled') === 'true' || (button(name) as HTMLButtonElement).disabled;
const why = (name: string | RegExp) => button(name).getAttribute('title');
const page = () => document.body.textContent!;

/** A screen with the store and the host behind it. `load` imports it, after the modules were reset. */
async function open(load: () => Promise<ComponentType<any>>, props: object = {}) {
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const Screen = await load();
  const Spy = () => { now = useProject(); return now.source.folder ? createElement(Screen, props) : null; };
  render(<ProjectProvider><Spy /></ProjectProvider>);
  await settled();
  await waitFor(() => expect(now?.source.folder).toBeTruthy());
}

const commitAll = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'why', author: 'Typed Name', date: THEN });
const describeSignal = (text: string) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description: text })) });

beforeEach(() => {
  location.hash = '';
  held = { project: { ...releasable(), dispositions: [] }, number: 0 };
  is = { governed: true, rights: [role('edit')], required: ['Systems', 'Safety'], selfApproval: false, commits: 1, releases: 0, approvals: [], rulesNumber: 3 };
  held.project.approvals = is.required;
  [answers, acts, asked, refusal, gate, running, here, disk] = [{}, [], [], undefined, undefined, [], true, new Map()];
  const host = new SessionHost(server, {
    post: (m: ToWebview) => { if (here) act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) }))); },
    ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {},
  }, { known: 'Typed Name', need: async () => 'Typed Name' }, undefined, { hold: () => {}, any: async () => false, find: async () => [], adopt: async () => true, drop: async () => {} });
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => {
    const back = (x: ToWebview) => queueMicrotask(() => { if (here) act(() => void window.dispatchEvent(new MessageEvent('message', { data: x }))); });
    if (m.type === 'exportFolder') return back({ type: 'exportFolder', id: m.id, path: '/out' });
    if (m.type === 'export') return void disk.set(m.name, m.text);
    if (m.type === 'exportBytes') { disk.set(m.name.slice(m.name.lastIndexOf('/') + 1), atob(m.base64)); return back({ type: 'exported', id: m.id, outcome: 'saved' }); }
    running.push(m.type === 'ready' ? host.start({ kind: 'folder', path: '/a' }) : host.receive(structuredClone(m)));
  } }));
});
afterEach(() => { here = false; cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const saveBar = async () => (await import('../src/webview/components/SaveBar')).SaveBar;
const changes = async () => (await import('../src/webview/screens/Changes')).Changes;
const baselines = async () => (await import('../src/webview/screens/Baselines')).Baselines;

it.each([[undefined], [true]] as const)('a list of names is taken, and only removed where the protection is of the form before (%s)', async (oldRules) => {
  is.oldRules = oldRules;
  held.project = { ...held.project, symbolLists: [{ id: 'ICD-TGT-0001', file: 'x.csv', read: THEN, symbols: [{ name: 'a' }] }] };
  const { allTargets } = await import('../src/core/bindings/data');
  await open(async () => (await import('../src/webview/components/endpoints/NameList')).NameList, { target: allTargets(held.project).find((t) => t.id === 'ICD-TGT-0001') });
  expect(page()).toContain('1 name from x.csv');
  expect(!!screen.queryByRole('button', { name: 'Replace…' })).toBe(!oldRules);
  expect(page().includes('icd-workbench govern update')).toBe(!!oldRules);
  await press(/^Remove/);
  expect(now.project.symbolLists).toBeUndefined();
});

describe('names and accounts', () => {
  const released = () => {
    held.project = commitAll(describeSignal('one')(held.project));
    held.project = commitAll(describeSignal('two')(held.project));
    held.project = { ...held.project, baselines: ['2', '1'].map((n) => ({ label: n, state: 'Released' as const, date: THEN, actor: `actor${n}`, approvals: { given: [{ role: 'Systems', name: `given${n}`, date: THEN, revision: 'r', checksum: 'x' }], missing: [] } })) };
  };

  it('says in the bar which account is signed in, and what it is used for', async () => {
    await open(saveBar);
    expect(screen.getByText(`Signed in as ${ME}`).title).toContain('Other changes get the name you gave, which nobody checks.');
    await press('Details');
    expect(page()).toContain(`${ME}. Commits, approvals, releases`);
  });

  it('marks who committed and released by whether the server checked it', async () => {
    released();
    is.releases = 1;
    await open(changes);
    const list = [...document.querySelectorAll('li > div.muted')].map((x) => x.textContent!);
    expect(list[0]).toContain(`Typed Name ${ACCOUNT}`);
    expect(list[1]).toContain(`Typed Name ${RECORDED}`);
    cleanup();
    await open(baselines);
    expect(page()).toContain(`Released by: actor2 ${ACCOUNT}`);
    expect(page()).toContain(`Released by: actor1 ${RECORDED}`);
    expect(page()).toContain(`given2 ${ACCOUNT}`);
    expect(page()).toContain(`given1 ${RECORDED}`);
  });

  it('puts the recorded-name mark after who last saved, and asks for no author', async () => {
    held.project = { ...describeSignal('pending')(held.project), lastChanged: {} };
    const { markChanges, withMarks } = await import('../src/core/people');
    const before = releasable();
    held.project = withMarks(held.project, markChanges(before, held.project, 'Bo', THEN).lastChanged);
    await open(changes);
    expect(page()).toContain(`Last saved by Bo, `);
    expect(page()).toContain(RECORDED);
    expect(screen.queryByLabelText('Author, required')).toBeNull();
    expect(page()).toContain(`It is recorded with the account ${ME}.`);
    expect(page()).not.toContain('Names are recorded as given');
  });

  it('adds nothing to who last saved in an ordinary project, nor where nobody is named', () => {
    const mark = { by: 'Bo', at: THEN, content: 'x' };
    expect(standingSaid(undefined, { unsaved: false, mark })).not.toContain(RECORDED);
    expect(standingSaid(governed(), { unsaved: false })).not.toContain(RECORDED);
    expect(standingSaid(governed(), { unsaved: false, mark })).toContain(RECORDED);
  });

  it('leaves an ordinary project as it was', async () => {
    is.governed = false;
    released();
    await open(changes);
    expect(screen.getByLabelText('Author, required')).toBeTruthy();
    expect(page()).toContain('Names are recorded as given');
    expect(page()).not.toMatch(/checked by the server|Signed in as/);
    cleanup();
    await open(baselines);
    expect(page()).not.toMatch(/checked by the server/);
    expect(page()).toContain('given2 (recorded name, not verified)');
    cleanup();
    await open(saveBar);
    await press('Details');
    expect(page()).not.toContain('Signed in as');
  });
});

const approval = (more: Partial<GivenApproval> = {}): GivenApproval => ({ role: 'Systems', name: 'rita', date: THEN, revision: 'r1', checksum: 'x', event: 4, verified: true, counts: true, ...more });
const review = (...roles: string[]) => roles.map((r) => role('review', r));

/** The approvals where they are, after the screen is open. */
const approvalsScreen = async (more: Partial<typeof is> = {}) => { Object.assign(is, { rights: review('Systems') }, more); await open(baselines); };
const goOffline = () => act(() => tellError(new UnreachableError('No route.')));
/** Somebody else's change of a value that is edited here too. */
const conflict = async () => {
  act(() => void now.update(describeSignal('mine')));
  const theirs = describeSignal('theirs')(held.project);
  put(theirs);
  await act(async () => tellChange(stored()));
  await settled();
};

describe('approvals', () => {
  it('asks first, approves at once, and leaves unsaved edits', async () => {
    await approvalsScreen();
    act(() => void now.update(describeSignal('mine')));
    expect(screen.queryByText('When an approval is missing')).toBeNull();
    expect(screen.queryByRole('button', { name: /Stop asking|Record/ })).toBeNull();
    expect(page()).toContain('Any new commit, change to the accepted warnings or change to the rules cancels these approvals. Nobody can approve changes they wrote themselves.');
    expect(page()).toContain('This project is governed: a release needs every approval.');
    expect(screen.getByRole('link', { name: 'Rules for approvals' })).toBeTruthy();
    expect(screen.getAllByText('Missing, blocks the release')).toHaveLength(2);
    button('Approve Systems').focus();
    await press('Approve Systems');
    const c = candidateOf(held.project);
    expect(screen.getByRole('form').textContent).toContain(`This approves Systems for revision ${c.revision}, checksum ${c.checksum.slice(0, 12)}, as it is committed. It takes effect at once. Changes that are not committed are no part of it.`);
    expect(acts).toEqual([]);
    expect(document.activeElement).toBe(button('Cancel'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('form')).toBeNull();
    expect(document.activeElement).toBe(button('Approve Systems'));
    await press('Approve Systems');
    await press('Confirm approval');
    expect(acts).toEqual([{ kind: 'approve', role: 'Systems' }]);
    expect(page()).toContain(`Approved by ${ME} ${ACCOUNT}`);
    expect(document.activeElement?.textContent).toBe('Approved.');
    expect([now.dirty, now.project.signals[0].description]).toEqual([true, 'mine']);
  });

  it('shows a refusal where the button is, and asks again when the design moved on', async () => {
    await approvalsScreen();
    await press('Approve Systems');
    refusal = 'Nobody approves their own work in this project.';
    await press('Confirm approval');
    expect(within(screen.getByRole('form')).getByRole('alert').textContent).toBe(refusal);
    refusal = undefined;
    put(commitAll(describeSignal('theirs')(held.project)));
    act(() => tellChange(stored()));
    await press('Confirm approval');
    expect(screen.getByRole('alert').textContent).toContain('The committed design changed since you opened this');
    expect(acts).toHaveLength(1);
    await press('Confirm approval');
    expect(acts).toHaveLength(2);
  });

  it('takes back with a reason, and lists what does not count', async () => {
    is.approvals = [approval({ name: ME }), approval({ event: 2, name: 'old', counts: false, revision: 'r7' }), approval({ event: undefined, name: 'paper', verified: false, counts: false })];
    await approvalsScreen();
    expect(page()).toContain('old approved r7. It no longer counts.');
    expect(page()).toContain(`paper ${BEFORE}`);
    await press(`Take back Systems by ${ME}`);
    expect(document.activeElement).toBe(screen.getByLabelText('Reason'));
    expect([off('Take back'), why('Take back')]).toEqual([true, 'Give a reason. It is recorded with your account.']);
    await press('Take back');
    expect(acts).toEqual([]);
    type('Reason', 'wrong sheet');
    refusal = 'no';
    await press('Take back');
    expect([screen.getByRole('alert').textContent, (screen.getByLabelText('Reason') as HTMLTextAreaElement).value]).toEqual(['no', 'wrong sheet']);
    refusal = undefined;
    await press('Take back');
    expect(acts[1]).toEqual({ kind: 'revoke', event: 4, reason: 'wrong sheet' });
    expect(document.activeElement?.textContent).toBe('Taken back.');
  });

  it('is off with the reason, also for somebody who cannot edit', async () => {
    is.approvals = [approval()];
    await approvalsScreen({ rights: review('Safety'), readOnly: 'You can read this project.' });
    expect([off('Approve Safety'), off(`Take back Systems by rita`)]).toEqual([false, true]);
    expect(why(`Take back Systems by rita`)).toContain('whoever gave it');
    cleanup();
    await approvalsScreen({ rights: [] });
    expect(why('Approve Safety')).toBe(`The account "${ME}" may not give the approval Safety. Ask a project manager for the right.`);
    expect(page()).toContain(why('Approve Safety')!);
    cleanup();
    await approvalsScreen();
    goOffline();
    expect(why('Approve Safety')).toBe('Nothing can be approved or released until storage can be reached again. No route.');
    cleanup();
    is.approvals = [];
    await approvalsScreen({ readOnly: undefined });
    await conflict();
    expect(now.blocked).toBe(true);
    expect(why('Approve Systems')).toBe('Settle the conflicts first.');
  });

  it('waits while the server works, and keeps the focus', async () => {
    await approvalsScreen({ rights: review('Systems', 'Safety') });
    await press('Approve Systems');
    let go!: () => void;
    gate = new Promise((r) => { go = r; });
    button('Confirm approval').focus();
    fireEvent.click(button('Confirm approval'));
    expect([why('Confirm approval'), why('Approve Safety')]).toEqual(['The save is under way.', 'The save is under way.']);
    expect(document.activeElement).toBe(button('Confirm approval'));
    fireEvent.click(button('Confirm approval'));
    go();
    await settled();
    expect(acts).toHaveLength(1);
  });

  it('says once that an approval no longer counts', async () => {
    is.approvals = [approval({ event: 2, name: 'sam', counts: false, revision: 'r123' }), approval({ event: 6, name: 'sam', counts: false, revision: 'r123' }), approval({ event: 8, name: 'sam', counts: false, revision: 'r124' })];
    await approvalsScreen();
    expect(page().match(/sam approved r123\. It no longer counts\./g)).toHaveLength(1);
    expect(page()).toContain('sam approved r124. It no longer counts.');
  });

  it('says in the bar what was refused when the form that asked is gone', async () => {
    Object.assign(is, { rights: review('Systems') });
    await open(baselines);
    await press('Approve Systems');
    let go!: () => void;
    gate = new Promise((r) => { go = r; });
    refusal = 'Systems is given already.';
    fireEvent.click(button('Confirm approval'));
    is.approvals = [approval()];
    act(() => tellAccess(access()));
    expect(screen.queryByRole('form')).toBeNull();
    go();
    await settled();
    expect(now.notice).toBe('Systems is given already.');
  });

  it('keeps in the bar that nothing was approved, when the change that stopped it is found once more', async () => {
    await approvalsScreen();
    act(() => void now.update(describeSignal('mine')));
    await press('Approve Systems');
    put({ ...held.project, signals: held.project.signals.map((s, i) => (i === 1 ? { ...s, description: 'theirs' } : s)) });
    await press('Confirm approval');
    const said = /^Nothing was done\. The project changed meanwhile\. Look at what came in, and then try again\. The stored files changed\./;
    expect(now.notice).toMatch(said);
    expect(within(screen.getByRole('form')).getByRole('alert').textContent).toContain('Nothing was done.');
    await act(async () => tellChange(stored()));
    expect(now.notice).toMatch(said);
    await press('Confirm approval');
    expect([acts.length, now.notice]).toEqual([2, undefined]);
  });

  it('are the same in Prepare a baseline release', async () => {
    is.rights = review('Systems');
    await open(async () => {
      const { ApprovalsStep } = await import('../src/webview/components/prepareRelease/ApprovalsStep');
      return () => <ApprovalsStep base={now.project} saved={now.saved} />;
    });
    expect(page()).toContain('These approvals are missing: Systems and Safety.');
    await press('Approve Systems');
    await press('Confirm approval');
    expect(acts).toEqual([{ kind: 'approve', role: 'Systems' }]);
  });

  it('leave an ordinary project as it was', async () => {
    is.governed = false;
    await open(baselines);
    expect(screen.getByLabelText('When an approval is missing')).toBeTruthy();
    expect(button('Record Systems')).toBeTruthy();
    expect(page()).not.toMatch(/governed|Missing, blocks/);
  });
});

const allGiven = () => [approval({ name: ME }), approval({ role: 'Safety', event: 5 })];
const releaser = (more: Partial<typeof is> = {}) => { Object.assign(is, { rights: [role('release')], approvals: allGiven() }, more); held.project.approvalRecords = is.approvals.map((a) => ({ role: a.role, name: a.name, date: a.date, ...candidateOf(held.project) })); };

describe('release', () => {
  it('asks, releases at once for somebody who cannot edit, and leaves unsaved edits alone', async () => {
    releaser({ readOnly: 'You can read this project.' });
    await open(baselines);
    const label = held.project.nextRelease;
    expect(button('Prepare a baseline release')).toBeTruthy();
    expect(page()).not.toContain('Nothing can be released here');
    button(`Release baseline ${label}`).focus();
    await press(`Release baseline ${label}`);
    const form = screen.getByRole('form', { name: 'Release' });
    expect(form.textContent).toContain('This takes effect at once and cannot be withdrawn. A later release takes its place.');
    expect(form.textContent).toContain(`It is recorded with the account ${ME}.`);
    expect(screen.queryByLabelText('Released by')).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('Label'));
    type('Label', ' ');
    expect(why('Confirm release')).toBe('Give the release a label.');
    type('Label', '7.0');
    refusal = 'These approvals are missing: Safety.';
    await press('Confirm release');
    expect([screen.getByRole('alert').textContent, (screen.getByLabelText('Label') as HTMLInputElement).value]).toEqual([refusal, '7.0']);
    refusal = undefined;
    await press('Confirm release');
    expect(acts[1]).toMatchObject({ kind: 'release', release: { label: '7.0', validation: { errors: 0 } } });
    expect(document.activeElement?.textContent).toBe(`Released 7.0 from ${held.project.baselines[0].revision}.`);
    expect(screen.queryByRole('form', { name: 'Release' })).toBeNull();
  });

  it('names no accepted warning that is not saved yet, on either way to release', async () => {
    releaser();
    const [warning] = runChecks(held.project).findings.filter((f) => f.level === 'Warning');
    const accept = () => act(() => void now.update((p) => acceptWarning(p, warning, 'meant', ME, THEN)));
    await open(baselines);
    accept();
    await press(`Release baseline ${held.project.nextRelease}`);
    await press('Confirm release');
    cleanup();
    releaser();
    await prepare();
    accept();
    await settled();
    const again = screen.queryByRole('button', { name: 'Check against the project now' });
    if (again) fireEvent.click(again);
    await toLast();
    await press(`Release baseline ${held.project.nextRelease}`);
    expect(acts.map((a) => a.kind === 'release' && [a.release.validation!.accepted, a.release.validation!.decisions])).toEqual([[0, []], [0, []]]);
  });

  it('says that an accepted warning which is not saved will not be recorded, and counts what will be', async () => {
    releaser();
    const [one, two] = runChecks(held.project).findings.filter((f) => f.level === 'Warning');
    held.project = acceptWarning(held.project, one, 'meant', ME, THEN);
    const accept = () => act(() => void now.update((p) => acceptWarning(p, two, 'this too', ME, THEN)));
    const says = '1 accepted warning is not saved. A release records only what is saved. To have it in it, save first. That cancels the approvals';
    await open(baselines);
    expect(page()).not.toContain('not saved. A release');
    accept();
    expect(page()).toContain(says);
    expect(page()).toContain(', 1 accepted with a reason');
    cleanup();
    await prepare();
    accept();
    await settled();
    const again = screen.queryByRole('button', { name: 'Check against the project now' });
    if (again) fireEvent.click(again);
    await press('Continue');
    expect(page()).toContain(says);
    expect(page()).toContain('Accepted warnings1');
    await press('Continue');
    await press('Continue to review');
    expect(page()).toContain(says);
    expect(page()).toMatch(/open warnings?, 1 accepted/);
  });

  it('is off with the reason: the right, then the approvals, then what blocks any release', async () => {
    releaser({ rights: [] });
    await open(baselines);
    const name = `Release baseline ${held.project.nextRelease}`;
    expect(why(name)).toBe(`The account "${ME}" may not release. Ask a project manager for the right.`);
    cleanup();
    releaser({ approvals: [] });
    await open(baselines);
    expect(why(name)).toBe('These approvals are missing: Systems and Safety.');
    expect(page()).toContain('A release needs every approval.');
    expect(page()).not.toContain('You can still release');
    cleanup();
    releaser();
    await open(baselines);
    act(() => void now.update(describeSignal('mine')));
    expect(why(name)).toBe('Blocked by 1 uncommitted change');
    cleanup();
    await open(baselines);
    goOffline();
    expect(why(name)).toContain('until storage can be reached');
  });

  const prepare = async () => {
    await open(async () => {
      const { PrepareRelease } = await import('../src/webview/components/prepareRelease/PrepareRelease');
      return () => <PrepareRelease />;
    });
    await settled();
  };
  const toLast = async () => {
    await press('Continue');
    await press('Continue');
    await press('Continue to review');
    // No files, or a folder for them has to be chosen first.
    for (const box of within(screen.getByRole('table', { name: 'Files to make' })).queryAllByRole('checkbox')) fireEvent.click(box);
  };

  it('ends the draft of the same label when it is released on Baselines', async () => {
    releaser();
    await open(async () => {
      const { DraftBar } = await import('../src/webview/components/guided/DraftBar');
      const Baselines = await baselines();
      return () => <><DraftBar /><Baselines /></>;
    });
    const { releaseGuide } = await import('../src/webview/lib/prepareReleaseSession');
    const label = held.project.nextRelease;
    act(() => releaseGuide.open(now.project, { opening: now.opening, folder: now.source.folder }, { origin: { screen: 'baselines' } }));
    act(() => releaseGuide.patch({ draft: { ...releaseGuide.current()!.draft, off: ['pins'] } }));
    expect(screen.getByRole('region', { name: 'Release draft' }).textContent).toContain(label);
    await press(`Release baseline ${label}`);
    await press('Confirm release');
    expect(held.project.baselines[0].label).toBe(label);
    expect([screen.queryByRole('region', { name: 'Release draft' }), releaseGuide.current()]).toEqual([null, undefined]);
  });

  it('goes through Prepare a release with the account, for somebody who cannot edit', async () => {
    releaser({ readOnly: 'You can read this project.' });
    await prepare();
    expect(screen.queryByLabelText('Released by')).toBeNull();
    expect(page()).not.toContain('What you entered stays here');
    expect(page()).not.toContain('Not saved');
    await toLast();
    expect(page()).toContain('This takes effect at once and cannot be withdrawn.');
    expect(page()).not.toContain('The project is saved');
    const name = `Release baseline ${held.project.nextRelease}`;
    button(name).focus();
    refusal = 'Somebody else released just now.';
    await press(name);
    expect(screen.getByText(refusal)).toBeTruthy();
    expect(document.activeElement).toBe(button(name));
    refusal = undefined;
    await press(name);
    expect(acts[1]).toMatchObject({ kind: 'release' });
    expect(page()).toContain('is released');
  });

  // Issue 182.
  it.each([
    ['holds', { project: 'Demo', number: 12, sum: 'a'.repeat(64), read: THEN }, `# Audit project,Demo\r\n# Audit event,12,${'a'.repeat(64)}\r\n# Audit read,${THEN}\r\n`, 'The list of the files holds the number of the audit history: event 12.'],
    ['misses', { missing: 'The database could not be reached.', detail: 'No answer from db.example.org.' }, '# Audit event,missing,The database could not be reached.\r\n', 'is missing in the list of the files, which says so. The database could not be reached. No answer from db.example.org.'],
  ])('writes a list of the files that %s the last number of the audit history', async (_, mark, rows, text) => {
    releaser();
    answers.mark = mark;
    await prepare();
    for (const x of ['Continue', 'Continue', 'Continue to review']) await press(x);
    expect(page()).toContain('The list of the files also gets the last number of the audit history. Keep the files outside the database');
    await press('Choose a folder');
    await screen.findByText(/^\/out/);
    await press(`Release baseline ${held.project.nextRelease}`);
    await waitFor(() => expect(page()).toContain(text));
    expect(disk.get('release-manifest.csv')).toContain(rows);
    expect(disk.get('release-manifest.csv')).not.toContain('db.example.org');
    expect(asked.at(-1)).toEqual({ about: 'mark', release: { label: held.project.baselines[0].label, checksum: held.project.baselines[0].checksum } });
  });

  it('asks before a typed reason or label is left behind', async () => {
    releaser();
    await open(baselines);
    await press(`Release baseline ${held.project.nextRelease}`);
    type('Label', '7.0');
    const { hasOpenEdits } = await import('../src/webview/lib/openEdits');
    expect(hasOpenEdits()).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText('Label'), { key: 'Escape' });
    expect(hasOpenEdits()).toBeFalsy();
  });

  it('cannot be confirmed there without the right', async () => {
    releaser({ rights: [] });
    await prepare();
    await toLast();
    const name = `Release baseline ${held.project.nextRelease}`;
    expect([off(name), page().includes('may not release')]).toEqual([true, true]);
    await press(name);
    expect(acts).toEqual([]);
  });

  it('leaves an ordinary project as it was', async () => {
    is.governed = false;
    await open(baselines);
    await press(`Release baseline ${held.project.nextRelease}`);
    expect(screen.getByLabelText('Released by')).toBeTruthy();
    expect(page()).toContain('Confirming saves the project at once');
    expect(screen.getByRole('button', { name: 'Confirm release' }).getAttribute('aria-disabled')).toBeNull();
    cleanup();
    await prepare();
    expect(screen.getByLabelText('Released by')).toBeTruthy();
    expect(page()).toContain('Not saved');
  });
});

const checks = async () => (await import('../src/webview/screens/Checks')).Checks;
const warnings = () => runChecks(held.project).findings.filter((f) => f.level === 'Warning');
const checksScreen = async (more: Partial<typeof is> = {}) => {
  Object.assign(is, more);
  const [one] = warnings();
  held.project = acceptWarning(held.project, one, 'is meant so', 'ann_account', THEN);
  await open(checks);
  await waitFor(() => expect(screen.getByRole('list', { name: 'Accepted warnings' })).toBeTruthy(), { timeout: 10_000 });
  return one;
};

describe('accepted warnings', () => {
  it('takes a stored one back at once, with a reason and what it cancels', async () => {
    const one = await checksScreen();
    act(() => void now.update(describeSignal('mine')));
    await press(`Withdraw the decision on ${one.item}`);
    expect(page()).toContain('Accepting a warning, or taking that back, cancels every approval that was given for the design as it is now.');
    expect(document.activeElement).toBe(screen.getByLabelText('Reason'));
    type('Reason', 'not so');
    refusal = 'no';
    await press('Withdraw');
    expect([screen.getByRole('alert').textContent, (screen.getByLabelText('Reason') as HTMLTextAreaElement).value]).toEqual(['no', 'not so']);
    refusal = undefined;
    await press('Withdraw');
    expect(acts[1]).toEqual({ kind: 'withdraw', finding: one.id, reason: 'not so' });
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Accepted warnings' })).toBeNull());
    expect([now.dirty, now.edits]).toEqual([true, 1]);
    expect(page()).toContain(`Decision withdrawn: ${one.item} is open`);
  });

  it('is off without the right to edit, with the reason', async () => {
    const one = await checksScreen({ rights: [role('release')], readOnly: 'You can read this project.' });
    expect(why(`Withdraw the decision on ${one.item}`)).toBe(`The account "${ME}" may not take back that a warning is accepted. Ask a project manager for the right.`);
  });

  it('accepts with the account, stored with the next save, and takes an unsaved one back as an edit', async () => {
    await open(checks);
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Accept warning/ }).length).toBeGreaterThan(0), { timeout: 10_000 });
    fireEvent.click(screen.getAllByRole('button', { name: /^Accept warning/ })[0]);
    expect(screen.queryByLabelText('Accepted by')).toBeNull();
    expect(page()).toContain('Accepting a warning, or taking that back, cancels every approval');
    expect(page()).toContain(`It is recorded with the account ${ME}.`);
    type(/^Reason for accepting/, 'meant');
    await press('Accept');
    expect(now.project.dispositions).toMatchObject([{ reviewer: ME, reason: 'meant' }]);
    await waitFor(() => expect(screen.getByRole('button', { name: /^Withdraw the decision/ })).toBeTruthy());
    await press(/^Withdraw the decision/);
    expect([now.project.dispositions, acts]).toEqual([[], []]);
  });

  it('leaves an ordinary project as it was', async () => {
    const one = await checksScreen({ governed: false });
    await press(`Withdraw the decision on ${one.item}`);
    expect([screen.queryByLabelText('Reason'), now.project.dispositions, now.dirty]).toEqual([null, [], true]);
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Accept warning/ }).length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByRole('button', { name: /^Accept warning/ })[0]);
    expect(screen.getByLabelText('Accepted by')).toBeTruthy();
    expect(page()).not.toContain('cancels every approval');
  });
});

const protection = async (more: Partial<typeof is> = {}) => {
  Object.assign(is, { rights: [role('manage')] }, more);
  await open(baselines, { param: PROTECTION });
  await settled();
};
const HELD = [
  { account: ME, right: 'manage' as const, role: '', holds: true },
  { account: 'rita', right: 'review' as const, role: 'Systems', holds: true },
  { account: 'gone', right: 'edit' as const, role: '', holds: false },
];
const lines = (from: number) => [0, 1].map((i) => ({ number: from - i, at: THEN, account: 'ann', action: 'commit' as const, revision: `r${from - i}`, ...(i ? {} : { reason: 'because' }) }));

describe('the page Protection', () => {
  beforeEach(() => {
    answers = { protection: { problems: [], altered: [] }, rights: HELD, events: { list: lines(9), more: true }, refusals: { list: [{ number: 3, at: THEN, account: 'bo', tried: 'approve', why: 'Not allowed.' }], more: false } };
  });

  it('says what the protection is, and the state of the records', async () => {
    await protection({ rights: [] });
    expect(page()).toContain(PROTECTED);
    expect(page()).toContain('The protection is in place, and every record is as it was recorded.');
    expect(page()).not.toMatch(/tamper|signature/i);
    answers.protection = { problems: ['a trigger is off'], altered: ['commit 4'] };
    await press('Look again');
    expect(page()).toContain('The database is not set up safely, so nothing can be approved or released. Tell the administrator of the database:a trigger is off');
    expect(page()).toContain('Something is not as it was recorded. Tell the project manager and the administrator of the database:commit 4');
    refusal = 'No connection.';
    await press('Look again');
    expect(page()).toContain('The state of the protection could not be found out. No connection.');
  });

  it('says in one line that there is an update, and who runs it', async () => {
    await protection({ rights: [] });
    expect(page()).not.toContain(UPDATE_DUE);
    cleanup();
    await protection({ rights: [], updateDue: true });
    expect(page()).toContain(UPDATE_DUE);
    expect(UPDATE_DUE).toMatch(/administrator of the database.*icd-workbench govern update.*works as before/);
  });

  it('lists who holds what, and is off for who may not manage', async () => {
    await protection({ rights: [], readOnly: 'You can read this project.' });
    const accounts = screen.getByRole('list', { name: 'Accounts' }).textContent!;
    expect(accounts).toContain(`${ME} (you)`);
    expect(accounts).toContain('Approve: Systems. May give one of the approvals.');
    expect(accounts).toContain('This account is gone, or another one has its name now. The right does not count.');
    expect(page()).toContain('The account also needs a role in the database: icd_members to edit');
    expect(page()).toContain('Nobody has the right to approve Safety.');
    for (const name of ['Give a right', 'Take away Approve: Systems from rita', 'Change the rules']) expect([off(name), why(name)]).toEqual([true, 'Only a project manager can change this.']);
    await press('Give a right');
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('is linked from the page of all files, for its audit history', async () => {
    await open(baselines, { param: FILES });
    await settled();
    expect(within(screen.getByRole('listitem', { name: 'Audit history' })).getByRole('link', { name: 'Open Protection' }).getAttribute('href')).toBe(href('baselines', PROTECTION));
  });

  it('exports the audit history, and says why when it cannot', async () => {
    answers.history = '{}\n';
    await protection({ rights: [] });
    refusal = 'No route.';
    await press('Export the audit history');
    expect([disk.size, page().includes('The audit history was not exported. No route.')]).toEqual([0, true]);
    refusal = undefined;
    await press('Export the audit history');
    expect([...disk.entries()]).toEqual([[expect.stringMatching(/-audit\.json$/), '{}\n']]);
    expect(page()).not.toContain('was not exported');
  });

  it('gives a right', async () => {
    await protection();
    await press('Give a right');
    expect(document.activeElement).toBe(screen.getByLabelText('Account, as it signs in'));
    expect(why('Give the right')).toBe('Give the account, exactly as it signs in.');
    type('Account, as it signs in', 'sam');
    expect(why('Give the right')).toBe('Give a reason. It is recorded with your account.');
    type('Right', 'review');
    type('Approval', 'Safety');
    type('Reason', 'new on the team');
    refusal = 'no such account';
    await press('Give the right');
    expect([screen.getByRole('alert').textContent, (screen.getByLabelText('Account, as it signs in') as HTMLInputElement).value]).toEqual(['no such account', 'sam']);
    refusal = undefined;
    const before = asked.filter((q) => q.about === 'rights').length;
    await press('Give the right');
    expect(acts[1]).toEqual({ kind: 'right', account: 'sam', right: 'review', role: 'Safety', give: true, reason: 'new on the team' });
    expect(document.activeElement?.textContent).toBe('Given.');
    expect(asked.filter((q) => q.about === 'rights').length).toBeGreaterThan(before);
    await press('Give a right');
    type('Account, as it signs in', 'sam');
    type('Reason', 'r');
    await press('Give the right');
    expect(acts[2]).toMatchObject({ right: 'read' });
    expect(acts[2]).not.toHaveProperty('role', 'Safety');
  });

  it('shows the right of a checker, and offers it where the protection knows it', async () => {
    answers.rights = [{ account: 'robot', right: 'check', role: '', holds: true }];
    await protection();
    expect(page()).toContain('Check. May record a second check, and do nothing else.');
    await press('Give a right');
    const offered = () => [...(screen.getByLabelText('Right') as HTMLSelectElement).options].map((o) => o.value);
    expect(offered()).toContain('check');
    is.noPolicy = true;
    act(() => tellAccess(access()));
    await settled();
    expect(offered()).toEqual(['read', 'edit', 'review', 'release', 'manage']);
  });

  it('says while the server is away what cannot be done, and asks again once it is back', async () => {
    refusal = 'No route.';
    await protection();
    expect(page()).toContain('The state of the protection could not be found out. No route.');
    goOffline();
    for (const name of ['Give a right', 'Change the rules']) expect(why(name)).toBe('Nothing can be changed here until storage can be reached again. No route.');
    refusal = undefined;
    const before = asked.length;
    act(() => tellFine());
    await settled();
    expect(asked.slice(before).map((q) => q.about).sort()).toEqual(['events', 'protection', 'rights']);
    expect(page()).not.toContain('No route.');
    expect(page()).toContain('The protection is in place');
    expect(why('Take away Approve: Systems from rita')).toBeNull();
    // What was answered is not asked again.
    goOffline();
    expect(why('Take away Approve: Systems from rita')).toContain('Nothing can be changed here until');
    const count = asked.length;
    act(() => tellFine());
    await settled();
    expect(asked).toHaveLength(count);
  });

  it('shows an accepted warning as Checks does, by the names of LRUs and buses', async () => {
    const [w] = runChecks(held.project).findings.filter((f) => f.level === 'Warning');
    held.project = acceptWarning(held.project, w, 'meant', ME, THEN);
    const bus = held.project.buses[0];
    answers.events = { list: [
      { number: 3, at: THEN, account: 'ann', action: 'decide', about: w.id, accepted: true },
      { number: 2, at: THEN, account: 'ann', action: 'decide', about: `lone-device:{${bus.id}}`, accepted: false },
      { number: 1, at: THEN, account: 'ann', action: 'decide', about: 'lone-device:{ICD-BUS-9999}', accepted: true },
    ], more: false };
    await protection();
    const said = screen.getByRole('list', { name: 'Events' }).textContent!;
    expect(said).toContain(`Accepted the warning "${w.item}: ${w.text}".`);
    expect(said).toContain(`Took back that the warning lone-device:${bus.name} is accepted.`);
    expect(said).toContain('Accepted the warning lone-device:ICD-BUS-9999.');
    expect(said).not.toContain('{');
  });

  it('closes a form whose typed values are given up for another', async () => {
    await protection();
    await press('Give a right');
    type('Account, as it signs in', 'sam');
    await press('Take away Approve: Systems from rita');
    // "Discard the edits", in the question that the frame around the screens shows.
    const { answer } = await import('../src/webview/lib/openEdits');
    act(() => answer(true));
    expect(screen.getAllByRole('form').map((f) => f.getAttribute('aria-label'))).toEqual(['Take away Approve: Systems from rita']);
  });

  it('takes one away, saying before what goes with it', async () => {
    await protection();
    await press('Take away Approve: Systems from rita');
    expect(page()).toContain('Approvals this account gave do not count without the right.');
    type('Reason', 'left');
    await press('Take away');
    expect(acts).toEqual([{ kind: 'right', account: 'rita', right: 'review', role: 'Systems', give: false, reason: 'left' }]);
    await press(`Take away Project manager from ${ME}`);
    expect(page()).toContain('You can then no longer change rights or rules.');
  });

  it('changes the rules against those that were seen', async () => {
    await protection();
    expect(page()).toContain('A release needs these approvals: Systems and Safety.');
    expect(page()).toContain('People may approve their own work: no.');
    await press('Change the rules');
    expect(page()).toContain('Changing the rules cancels every approval that was given for the design as it is now.');
    expect(why('Confirm')).toBe('Nothing is changed.');
    await press('Add an approval');
    expect(why('Confirm')).toBe('Give each approval a name.');
    type('Approval 3', 'safety');
    expect(why('Confirm')).toBe('Two approvals have the same name.');
    type('Approval 3', 'Test');
    expect(screen.getByRole('form').textContent).toContain('Nobody has the right to approve Safety and Test.');
    fireEvent.click(screen.getByLabelText('People may approve their own work'));
    type('Reason', 'agreed');
    // Somebody else changes the rules meanwhile: what was seen stays what it was.
    is.rulesNumber = 8;
    await act(async () => tellChange(stored()));
    await press('Confirm');
    expect(acts).toEqual([{ kind: 'rules', seen: 3, required: ['Systems', 'Safety', 'Test'], selfApproval: true, reason: 'agreed' }]);
  });

  it('lists events newest first, earlier ones on asking, and what was refused', async () => {
    await protection();
    const list = () => screen.getByRole('list', { name: 'Events' }).textContent!;
    expect(list()).toMatch(/^9 · .*ann: Committed r9\.Reason: because8 · /);
    answers.events = { list: lines(7), more: false };
    await press('Show earlier');
    expect(asked.at(-1)).toEqual({ about: 'events', before: 8 });
    expect(list()).toContain('Committed r6.');
    expect(screen.queryByRole('button', { name: 'Show earlier' })).toBeNull();
    const count = asked.length;
    put(held.project);
    await act(async () => tellChange(stored()));
    await settled();
    expect(asked.slice(count).filter((q) => q.about === 'events')).toEqual([]);
    await press('Refused');
    expect(page()).toContain('Attempts that were refused. A refusal can be missing here: somebody with SQL can undo it.');
    expect(screen.getByRole('list', { name: 'Refused' }).textContent).toContain('Tried to approve. Not allowed.');
  });

  it('is reached from the menu Release, and each link of the governed pages leads to a page that exists', async () => {
    await open(async () => (await import('../src/webview/App')).Shell);
    const { GROUPS, SCREENS } = await import('../src/webview/lib/screens');
    const { parseHash } = await import('../src/webview/lib/router');
    const heading = () => document.querySelector('.work h1')!.textContent;
    const follow = async (a: HTMLAnchorElement) => { await act(async () => { window.location.hash = a.getAttribute('href')!; window.dispatchEvent(new HashChangeEvent('hashchange')); }); await settled(); };
    const seen = new Set<string>();
    const walk = () => {
      for (const to of [...document.querySelectorAll<HTMLAnchorElement>('.work a[href^="#/"]')].map((a) => a.getAttribute('href')!)) seen.add(to);
    };
    await follow(screen.getAllByRole('link', { name: 'Release' })[0] as HTMLAnchorElement);
    await follow(screen.getAllByRole('link', { name: 'Baselines' })[0] as HTMLAnchorElement);
    expect(screen.getByRole('heading', { name: 'Approvals' })).toBeTruthy();
    walk();
    await follow(screen.getByRole('link', { name: 'Rules for approvals' }) as HTMLAnchorElement);
    expect(heading()).toBe('Protection');
    walk();
    await follow(screen.getByRole('link', { name: 'Back to Baselines' }) as HTMLAnchorElement);
    await press('Prepare a baseline release');
    walk();
    expect(seen.size).toBeGreaterThan(3);
    for (const to of seen) {
      expect(SCREENS.map((x) => x.id), to).toContain(to.slice(2).split(/[/?]/)[0]);
      expect(GROUPS.some((g) => g.screens.some((x) => x.id === parseHash(to).screen)), to).toBe(true);
    }
  });

  it('is linked from the bar, and is no page of an ordinary project', async () => {
    await open(saveBar);
    await press('Details');
    expect(screen.getByRole('link', { name: 'Protection, rights and events' }).getAttribute('href')).toContain('#/baselines/protection');
    cleanup();
    await protection({ governed: false });
    expect(page()).not.toContain(PROTECTED);
    expect(asked).toEqual([]);
  });
});

describe('a press of Commit', () => {
  const setting = async () => {
    await open(changes);
    act(() => void now.update((p) => ({ ...describeSignal('mine')(p), commitDraft: 'why it changed' })));
  };
  const commitButton = () => button(/^Commit \d+ change/);
  const theirs = async () => {
    put({ ...held.project, signals: held.project.signals.map((s, i) => (i === 1 ? { ...s, description: 'theirs' } : s)) });
    await act(async () => tellChange(stored()));
  };
  const typed = () => (screen.getByLabelText(/Change message/) as HTMLTextAreaElement).value;

  it('is not lost when a change comes in between pressing the button and letting it go', async () => {
    await setting();
    const pressed = commitButton();
    fireEvent.pointerDown(pressed);
    await theirs();
    // Nothing moves under the pointer.
    expect([now.notice, now.project.signals[1].description === 'theirs']).toEqual([undefined, false]);
    fireEvent.pointerUp(pressed);
    fireEvent.click(pressed);
    await settled();
    await act(() => new Promise((r) => { setTimeout(r, 20); }));
    expect(now.notice).toMatch(/^Nothing was committed\./);
    expect([now.project.signals[1].description, typed(), held.project.history.length]).toEqual(['theirs', 'why it changed', releasable().history.length]);
    await press(/^Commit \d+ change/);
    expect([held.project.history[0].message, now.dirty]).toEqual(['why it changed', false]);
  });

  it('says so when a change takes away the question what has to go with it', async () => {
    await setting();
    const bus = now.project.buses[0];
    act(() => void now.update((p) => ({ ...p, buses: [...p.buses, { ...bus, id: 'ICD-BUS-7777', name: 'NEW-BUS' }], devices: p.devices.map((d, i) => (i ? d : { ...d, ports: [...d.ports, { name: 'P77', bus: 'NEW-BUS' }] })) } as Project)));
    const box = screen.getAllByRole('checkbox').find((x) => /NEW-BUS/.test(x.getAttribute('aria-label')!) && /^Include/.test(x.getAttribute('aria-label')!))!;
    fireEvent.click(box);
    fireEvent.click(commitButton());
    expect(screen.getByRole('alertdialog', { name: 'Confirm commit' })).toBeTruthy();
    await theirs();
    expect(screen.queryByRole('alertdialog', { name: 'Confirm commit' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('Nothing was committed. The project changed while the question was open. Look at it as it is, and try again.');
    expect(typed()).toBe('why it changed');
    fireEvent.click(commitButton());
    expect(screen.queryByText(/while the question was open/)).toBeNull();
    fireEvent.click(button('Commit together'));
    await settled();
    expect(held.project.history[0].message).toBe('why it changed');
  });
});
