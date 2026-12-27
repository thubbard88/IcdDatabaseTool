import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { stored } from '../src/core/stored/names';
import { Shell } from '../src/webview/App';
import { approve } from '../src/core/approvals';
import { candidateOf, release } from '../src/core/baselines';
import { acceptWarning } from '../src/core/dispositions';
import { PRESETS, setReleasePolicy } from '../src/core/releasePolicy';
import { checksOf } from '../src/core/shared';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { PREPARE_RELEASE, releaseGuide } from '../src/webview/lib/prepareReleaseSession';
import { navigate, parseHash } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { threeAdcs } from './instances/fixtures';
import { projectOf } from './instances/project';
import { releasable } from './releaseFixture';
import { complete } from './simulinkFixture';

/* Issue #141 through the whole app. */

const NOW = '2026-05-06T07:08:09Z';
/** The real link is looked up once and kept, and each test here has a host of its own. */
let link: { postMessage: (m: ToHost) => void } | undefined;
vi.mock('../src/webview/model/host', async (real) => ({ ...(await real<object>()), host: () => link }));
let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const page = () => document.body.textContent!;
/** What is said above the step. */
const notices = () => [...document.querySelectorAll('main .as > .callout')].map((x) => x.textContent);
const edited = (p: Project): Project => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description: 'later' })) });
const committed = (p: Project): Project => commitChanges(p, pendingChanges(p).map(changeId), { message: 'More', author: 'someone', date: NOW });

/** A host that stores what it is sent, and puts files in a folder. */
function hosted(p: Project, { fails = [] as string[], refuse = [] as (string | undefined)[] } = {}) {
  const sent: ToHost[] = [];
  const disk = new Map<string, string>();
  const say = (m: ToWebview) => window.dispatchEvent(new MessageEvent('message', { data: JSON.parse(JSON.stringify(m)) }));
  let revision = 1;
  link = {
    postMessage: (m: ToHost) => {
      sent.push(m);
      queueMicrotask(() => act(() => {
        if (m.type === 'ready') say({ type: 'project', reason: 'load', session: 1, revision: 'v1', project: stored(p), folder: '/data/icd', user: 'someone' });
        if (m.type === 'save') { const no = refuse.shift(); say(no ? { type: 'saveFailed', session: 1, version: m.version, message: no } : { type: 'saved', session: 1, version: m.version, revision: `v${++revision}` }); }
        if (m.type === 'exportFolder') say({ type: 'exportFolder', id: m.id, path: '/out' });
        if (m.type === 'exportBytes') {
          const at = fails.findIndex((x) => m.name.endsWith(x));
          if (at >= 0) { fails.splice(at, 1); say({ type: 'exported', id: m.id, outcome: 'failed', message: 'The disk is full.' }); return; }
          disk.set(m.name, m.base64);
          say({ type: 'exported', id: m.id, outcome: 'saved' });
        }
      }));
    },
  };
  return { sent, disk, say };
}
const open = async (p?: Project) => {
  act(() => navigate('baselines'));
  render(<ProjectProvider {...(p ? { initial: p } : {})}><Grab /><Shell /></ProjectProvider>);
  await screen.findByRole('button', { name: 'Prepare a baseline release' });
  press('Prepare a baseline release');
};
const toReview = () => { press('Continue'); press('Continue'); press('Continue to review'); };

beforeEach(() => { link = undefined; releaseGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); releaseGuide.end(); vi.restoreAllMocks(); });

describe('a release, step by step', () => {
  it('releases, stores, and only then writes every file from what was stored', async () => {
    const { sent, disk } = hosted(releasable());
    await open();
    expect(title()).toBe('Choose what to release');
    expect(page()).toContain('r118');
    press('Continue');
    expect(title()).toBe('Look at the assessment');
    expect(screen.getByRole('table', { name: 'Health' })).toBeTruthy();
    press('Continue');
    expect(within(screen.getByRole('table', { name: 'Approvals' })).getAllByText('Missing, does not block').length).toBe(now.project.approvals.length);
    press('Continue to review');
    expect(screen.getByRole('table', { name: 'Files to make' })).toBeTruthy();
    for (const box of within(screen.getByRole('table', { name: 'Files to make' })).getAllByRole('checkbox')) if (/Will be skipped/.test(box.closest('tr')!.textContent!)) fireEvent.click(box);
    press('Choose a folder');
    await screen.findByText('/out/icd-release-2.4-r118/');
    expect(sent.some((m) => m.type === 'save' || m.type === 'exportBytes')).toBe(false);
    press('Release baseline 2.4 and save');
    await screen.findByText(/The package is complete/);
    expect(title()).toBe('2.4 is released');
    const order = sent.filter((m) => m.type === 'save' || m.type === 'exportBytes').map((m) => m.type);
    expect(order[0]).toBe('save');
    expect(order.filter((x) => x === 'save')).toHaveLength(1);
    expect([...disk.keys()].every((k) => k.startsWith('icd-release-2.4-r118/'))).toBe(true);
    expect([...disk.keys()].at(-1)).toBe('icd-release-2.4-r118/release-manifest.csv');
    expect(now.saved.baselines[0]).toMatchObject({ label: '2.4', revision: 'r118' });
    expect(now.dirty).toBe(false);
    press('Close');
    expect(title()).toBe('Baselines');
  });

  // Issue #181.
  it('is not released at the last step while storage cannot be reached', async () => {
    const { say } = hosted(releasable());
    await open();
    toReview();
    act(() => say({ type: 'storage', session: 1, trouble: { offline: true, message: 'The server did not answer in time.' } }));
    const go = button('Release baseline 2.4 and save');
    expect(go.disabled).toBe(true);
    expect(go.title).toContain('did not answer in time');
    expect(page()).toContain('Nothing can be approved or released until');
  });

  // Issue #181.
  it('releases no working revision while storage cannot be reached', async () => {
    const { say } = hosted(projectOf(threeAdcs({ released: false }).d));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    act(() => say({ type: 'storage', session: 1, trouble: { offline: true, message: 'The server did not answer in time.' } }));
    expect(button(/^Release \d+ revisions?$/).disabled).toBe(true);
    expect(page()).toContain('Nothing can be approved or released until');
  });

  it('makes MATLAB files for Simulink when that is asked for', async () => {
    const { disk } = hosted(complete());
    await open();
    toReview();
    expect(page()).not.toContain('icd_bus_CAN_A.m');
    fireEvent.click(screen.getByRole('checkbox', { name: /MATLAB files for Simulink/ }));
    expect(page()).toContain('simulink/icd_bus_CAN_A.m');
    press('Choose a folder');
    await screen.findByText(/^\/out/);
    press('Release baseline 2.4 and save');
    await screen.findByText(/The package is complete/);
    const text = atob(disk.get('icd-release-2.4-r118/simulink/icd_lru_FCC_A.m')!);
    expect(text).toContain(now.saved.baselines[0].checksum);
    expect(atob(disk.get('icd-release-2.4-r118/release-manifest.csv')!)).toContain('simulink/icd_lru_FCC_A.m,included,');
  });

  it('makes files for simulation when that is asked for', async () => {
    const { disk } = hosted(complete());
    await open();
    toReview();
    expect(page()).not.toContain('icd-simulation.json');
    fireEvent.click(screen.getByRole('checkbox', { name: /Files for simulation/ }));
    expect(page()).toContain('simulation/icd-simulation-lru-FCC-A.json');
    press('Choose a folder');
    await screen.findByText(/^\/out/);
    press('Release baseline 2.4 and save');
    await screen.findByText(/The package is complete/);
    expect(JSON.parse(atob(disk.get('icd-release-2.4-r118/simulation/icd-simulation.json')!)).source).toMatchObject({ kind: 'baseline', label: '2.4', checksum: now.saved.baselines[0].checksum });
    expect(atob(disk.get('icd-release-2.4-r118/release-manifest.csv')!)).toContain('simulation/icd-simulation-lru-FCC-A.json,included,');
    expect(screen.getByRole('table', { name: 'Results' }).textContent).toContain('simulation/icd-simulation-lru-FCC-A.jsonWritten');
  });

  it('is not released, and writes no file, while it cannot be stored', async () => {
    const { disk } = hosted(releasable(), { refuse: ['The folder is read-only.'] });
    await open();
    toReview();
    press('Choose a folder');
    await screen.findByText(/^\/out/);
    press('Release baseline 2.4 and save');
    await screen.findByText('Nothing was released. The folder is read-only.', { selector: '.callout' });
    expect(title()).toBe('Review and release');
    expect(now.project.baselines.map((b) => b.label)).not.toContain('2.4');
    expect([now.dirty, disk.size]).toEqual([false, 0]);
    press('Release baseline 2.4 and save');
    await waitFor(() => expect(title()).toBe('2.4 is released'));
    await waitFor(() => expect(disk.size).toBeGreaterThan(3));
  });

  it.each([['leaves the choice of files', false], ['asks for a file by its policy', true]])('does not wait for a folder where it %s, and offers one after it', async (_, asks) => {
    const p = complete();
    const { disk } = hosted(asks ? setReleasePolicy(p, { rules: PRESETS.development.rules, files: ['pins'] }) : p);
    await open();
    toReview();
    expect(document.getElementById('release-folder')!.textContent).toBe('You can also choose it after the release');
    press('Release baseline 2.4 and save');
    await waitFor(() => expect(title()).toBe('2.4 is released'));
    expect(page()).toContain('You can also write them any time later from the baseline');
    expect(disk.size).toBe(0);
    press('Choose a folder');
    await screen.findByText(/The package is complete/);
    expect([...disk.keys()].at(-1)).toBe('icd-release-2.4-r118/release-manifest.csv');
  });

  it('names after the release what the policy asks for and was not written', async () => {
    hosted(setReleasePolicy(complete(), { rules: PRESETS.development.rules, files: ['pins', 'simulink'] }));
    await open();
    toReview();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Pin lists/ }));
    press('Choose a folder');
    await screen.findByText(/^\/out/);
    press('Release baseline 2.4 and save');
    // As `icd-workbench release verify` says of such a package.
    await screen.findByText(/The package is not complete: \d+ written\./);
    expect(page()).toContain('Not written, although the release policy asks for it: Pin lists. You can write it any time later');
  });

  it('goes when its label is released by the short button, by somebody else, or while the workbench is closed', async () => {
    const draftOf = (label = '2.4') => { type('Label of the release', label); press('Continue'); };
    const region = () => screen.queryByRole('region', { name: 'Release draft' });
    await open(releasable());
    type('Released by', 'someone');
    draftOf();
    act(() => navigate('baselines'));
    expect(region()).toBeTruthy();
    press('Release baseline 2.4');
    fireEvent.change(screen.getByLabelText('Released by'), { target: { value: 'someone' } });
    press('Confirm release');
    expect(now.project.baselines[0].label).toBe('2.4');
    expect([region(), releaseGuide.current()]).toEqual([null, undefined]);

    // Of another label it stays, and one that is typed and in use is only a mistake.
    press('Prepare a baseline release');
    type('Released by', 'someone');
    type('Label of the release', '2.4');
    act(() => navigate('baselines'));
    expect(region()).toBeTruthy();
    press('Back to the draft');
    act(() => now.update((p) => committed(edited(p))));
    press('Review r119');
    draftOf('3.0');
    act(() => navigate('checks'));
    const kept = JSON.parse(JSON.stringify(releaseGuide.kept(releaseGuide.current()!)));
    act(() => now.update((p) => release(p, candidateOf(p), '2.5', 'other', NOW).project));
    expect(region()).toBeTruthy();
    // While it is open it says so, and goes when it is left.
    press('Back to the draft');
    act(() => now.update((p) => release(committed({ ...p, signals: p.signals.map((s, i) => (i === 1 ? { ...s, description: 'more' } : s)) }), candidateOf(committed({ ...p, signals: p.signals.map((s, i) => (i === 1 ? { ...s, description: 'more' } : s)) })), '3.0', 'other', NOW).project));
    expect(now.project.baselines[0].label).toBe('3.0');
    expect(releaseGuide.current()).toBeTruthy();
    act(() => navigate('checks'));
    expect([region(), releaseGuide.current()]).toEqual([null, undefined]);
    expect(releaseGuide.restore(kept, now.project, { opening: now.opening, folder: undefined })).toBe(true);
    expect(releaseGuide.current()).toBeUndefined();
  });

  it('says what failed, and tries that again from the same baseline although the project has moved on', async () => {
    const { disk } = hosted(releasable(), { fails: ['icd-pins-2.4.csv'] });
    await open();
    toReview();
    press('Choose a folder');
    await screen.findByText(/^\/out/);
    press('Release baseline 2.4 and save');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/not complete: .*1 failed/);
    expect(page()).toContain('The disk is full.');
    expect([...disk.keys()].some((k) => k.endsWith('release-manifest.csv'))).toBe(false);
    act(() => now.update((p) => committed(edited({ ...p, connectors: [] }))));
    press('Try the failed files again');
    await waitFor(() => expect([...disk.keys()].some((k) => k.endsWith('release-manifest.csv'))).toBe(true));
    const pins = atob(disk.get('icd-release-2.4-r118/icd-pins-2.4.csv')!);
    expect(pins).toContain('# Revision,r118');
    expect(pins.split('\n').length).toBeGreaterThan(8);
  });

  it('is held at the review by a missing approval only where the project blocks on it, and takes it up once given', async () => {
    const strict: Project = { ...releasable(), missingApprovals: 'block' };
    hosted(strict);
    await open();
    toReview();
    expect(button('Release baseline 2.4 and save').disabled).toBe(true);
    press('Go to step 3');
    expect(screen.getAllByText('Missing, blocks the release').length).toBeGreaterThan(0);
    fireEvent.click(within(screen.getByRole('main')).getAllByRole('link', { name: /Approvals on Baselines/ })[0]);
    expect(title()).toBe('Baselines');
    act(() => now.update((p) => p.approvals.reduce((q, role) => approve(q, candidateOf(q), role, 'someone', NOW).project, p)));
    press('Back to the draft');
    expect(title()).toBe('Check the approvals');
    expect(within(screen.getByRole('table', { name: 'Approvals' })).getAllByText(/by someone \(recorded name, not verified\)/)).toHaveLength(now.project.approvals.length);
    expect(page()).not.toContain('Missing, blocks');
    expect(page()).toContain('Nothing blocks it.');
    press('Continue to review');
    expect(button('Release baseline 2.4 and save').disabled).toBe(false);
  });

  it('says when a missing approval would block and none is asked for, and leads to where one is', async () => {
    await open(setReleasePolicy({ ...releasable(), approvals: [] }, { rules: { ...PRESETS.development.rules, approvals: 'block' }, files: [] }));
    type('Released by', 'someone');
    press('Continue');
    press('Continue');
    expect(title()).toBe('Check the approvals');
    expect(page()).toContain('The release policy blocks a release while an approval is missing, but no approval is asked for.');
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    fireEvent.click(screen.getByRole('link', { name: 'Ask for an approval' }));
    expect(title()).toBe('Baselines');
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Ask for another approval' }));
  });

  it('stops when the design changes during the review, and reviews another revision only when told to', async () => {
    await open({ ...releasable() });
    type('Released by', 'someone');
    type('Label of the release', '3.0');
    toReview();
    act(() => now.update((p) => committed(edited(p))));
    expect(button('Release baseline 3.0 and save').disabled).toBe(true);
    expect(notices()).toEqual(['This review is of r118, and the committed design is now r119.Review r119']);
    press('Review r119');
    // At the step that was open, with what was entered. What was looked at before is looked at again.
    expect(title()).toBe('Review and release');
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    expect(button('Release baseline 3.0 and save').disabled).toBe(true);
    expect(notices()).toEqual(['Confirm step 2 again before you apply. Go to step 2']);
    press('Go to step 2');
    press('Continue'); press('Continue to review');
    expect(button('Release baseline 3.0 and save').disabled).toBe(false);
    expect(now.project.baselines.some((b) => b.label === '3.0')).toBe(false);
  });

  it('says in one notice what is not committed, and goes on with the new commit by one button, at the same step', async () => {
    await open({ ...releasable() });
    type('Released by', 'someone');
    type('Label of the release', '3.0');
    press('Continue');
    const lines = () => document.querySelector('.as-main')!.textContent;
    const before = lines();
    act(() => now.update((p) => ({ ...edited(p), signals: edited(p).signals.map((s, i) => (i === 1 ? { ...s, rateHz: undefined, endToEndMs: -5 } : s)) })));
    // What the step shows is still the committed design, and its steps are finished still.
    expect(notices()).toEqual(['3 changes are not committed yet, so they are not in this review. Commit or discard on Changes']);
    expect(lines()).toBe(before);
    expect(screen.getByRole('button', { name: /Candidate/ }).textContent).toContain('Blocks the release');
    press('Continue');
    expect(title()).toBe('Check the approvals');
    expect(notices()).toHaveLength(1);
    fireEvent.click(within(screen.getByRole('main')).getAllByRole('link', { name: 'Commit or discard on Changes' })[0]);
    expect(parseHash(window.location.hash).screen).toBe('changes');
    const bar = () => screen.getByRole('region', { name: 'Release draft' });
    expect(within(bar()).getByRole('button').textContent).toBe('Back to the draft');
    act(() => now.update((p) => committed(p)));
    expect(bar().textContent).toContain('This review is of r118, and the committed design is now r119.');
    fireEvent.click(within(bar()).getByRole('button', { name: 'Review r119' }));
    expect(title()).toBe('Check the approvals');
    expect(releaseGuide.current()!.draft).toMatchObject({ label: '3.0', by: 'someone', candidate: candidateOf(now.project) });
    expect(screen.getByRole('button', { name: /Candidate/ }).textContent).toContain('Done');
    expect(page()).not.toContain('This review is of');
  });

  it('will not start with uncommitted changes, and leads to them', async () => {
    await open(edited(releasable()));
    type('Released by', 'someone');
    press('Continue');
    expect(title()).toBe('Choose what to release');
    expect(page()).toMatch(/There is 1 uncommitted change/);
    fireEvent.click(screen.getByRole('link', { name: 'Commit or discard on Changes' }));
    expect(parseHash(window.location.hash).screen).toBe('changes');
  });

  it('lists what is not saved and what someone else saved differently, and waits until that is settled', async () => {
    const p = releasable();
    const { say, disk } = hosted(p);
    await open();
    act(() => now.update((x) => committed(edited(x))));
    press('Review r119');
    expect(page()).toMatch(/Signal modified: .*commits/);
    const theirs = stored({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description: 'theirs' })) });
    act(() => say({ type: 'project', reason: 'external', session: 1, revision: 'v9', project: theirs, folder: '/data/icd' }));
    expect(now.blocked).toBe(true);
    press('Continue');
    expect(title()).toBe('Choose what to release');
    expect(page()).toMatch(/Settle that in the bar at the top first/);
    expect(disk.size).toBe(0);
  });

  it('says first and last that the design is the one of the last baseline, when only a warning was accepted', async () => {
    const p = releasable();
    const once = release(p, candidateOf(p), '2.4', 'someone', NOW).project;
    const [warning] = checksOf(once).findings.filter((f) => f.level === 'Warning' && !once.dispositions?.some((d) => d.finding === f.id));
    await open(acceptWarning(once, warning, 'known', 'someone', NOW));
    const said = 'The committed design is the same as in baseline 2.4. Only the accepted warnings differ.';
    expect(page()).toContain(said);
    type('Released by', 'someone');
    toReview();
    expect(page()).toContain(said);
    expect(button('Release baseline 2.5 and save').disabled).toBe(false);
  });

  it('comes back from a finding to the step it was left at', async () => {
    await open(releasable());
    type('Released by', 'someone');
    press('Continue');
    fireEvent.click(screen.getAllByRole('link', { name: /^Open in Checks/ })[0]);
    expect(parseHash(window.location.hash).screen).toBe('checks');
    expect(screen.getByRole('region', { name: 'Release draft' }).textContent).toMatch(/Preparing a release: 2\.4.*step 2 of 4/);
    press('Back to the draft');
    expect(title()).toBe('Look at the assessment');
  });

  it('leaves the project as it was when it is cancelled', async () => {
    const p = releasable();
    await open(p);
    type('Released by', 'someone');
    toReview();
    press('Discard draft');
    press('Discard draft');
    expect([now.project === p, now.edits, releaseGuide.current()]).toEqual([true, 0, undefined]);
    expect(title()).toBe('Baselines');
  });

  it('opens by its address, as from the Command Palette', async () => {
    act(() => navigate('baselines', PREPARE_RELEASE, { show: 'new' }));
    render(<ProjectProvider initial={releasable()}><Shell /></ProjectProvider>);
    expect(title()).toBe('Choose what to release');
  });
});
