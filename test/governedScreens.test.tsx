import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement, type ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionHost } from '../src/extension/session';
import type { Answers, GivenApproval, Governed, GovernedAct, Question } from '../src/model/governed';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { UnreachableError, ConflictError, type Access, type ProjectRepository, type Stored } from '../src/storage/repository';
import { candidateOf } from '../src/webview/lib/baselines';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { acceptWarning } from '../src/webview/lib/dispositions';
import { runChecks } from '../src/webview/lib/checks';
import { changeId } from '../src/webview/lib/diff';
import { ACCOUNT, BEFORE, RECORDED } from '../src/webview/lib/governed';
import type { Project } from '../src/webview/model/types';
import { releasable } from './releaseFixture';

/** The screens of a governed project against a made-up server. See governedPage.test.tsx for the store and the host. */

const THEN = '2030-01-01T10:00:00.000Z';
const ME = 'ann_account';

let held: { project: Project; number: number };
let is: { governed: boolean; rights: Governed['rights']; required: string[]; selfApproval: boolean; commits: number; releases: number; approvals: GivenApproval[]; readOnly?: string; rulesNumber: number };
let answers: Partial<Answers>;
let acts: GovernedAct[];
let asked: Question[];
let refusal: string | undefined;
let gate: Promise<void> | undefined;
let tellChange: (s: Stored) => void;
let tellError: (e: Error) => void;
let running: Promise<unknown>[];
let here: boolean;
let now: ReturnType<typeof import('../src/webview/model/store').useProject>;

const governed = (): Governed => ({
  account: ME, rights: is.rights, rules: { number: is.rulesNumber, required: is.required, selfApproval: is.selfApproval },
  commits: is.commits, releases: is.releases, approvals: is.approvals,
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
        put({ ...p, baseline: a.release.label, nextRelease: a.next!, baselines: [{ ...a.release, state: 'Released', date: THEN, actor: ME, id: `${a.release.label}-x`, ...c, approvals: { given: [], missing: [] }, snapshot: p.committed }, ...p.baselines] });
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
    watch: (onChange, onError) => { [tellChange, tellError] = [onChange, onError]; return { dispose: () => {} }; },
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
  [answers, acts, asked, refusal, gate, running, here] = [{}, [], [], undefined, undefined, [], true];
  const host = new SessionHost(server, {
    post: (m: ToWebview) => { if (here) act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) }))); },
    ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {},
  }, { known: 'Typed Name', need: async () => 'Typed Name' }, undefined, { hold: () => {}, any: async () => false, find: async () => [], adopt: async () => true, drop: async () => {} });
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => {
    running.push(m.type === 'ready' ? host.start({ kind: 'folder', path: '/a' }) : host.receive(structuredClone(m)));
  } }));
});
afterEach(() => { here = false; cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const saveBar = async () => (await import('../src/webview/components/SaveBar')).SaveBar;
const changes = async () => (await import('../src/webview/screens/Changes')).Changes;
const baselines = async () => (await import('../src/webview/screens/Baselines')).Baselines;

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
    const { markChanges, withMarks } = await import('../src/webview/lib/people');
    const before = releasable();
    held.project = withMarks(held.project, markChanges(before as never, held.project as never, 'Bo', THEN).lastChanged);
    await open(changes);
    expect(page()).toContain(`Last saved by Bo, `);
    expect(page()).toContain(RECORDED);
    expect(screen.queryByLabelText('Author, required')).toBeNull();
    expect(page()).toContain(`It is recorded with the account ${ME}.`);
    expect(page()).not.toContain('Names are recorded as given');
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
