import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { EXIT } from '../src/cli/result';
import { run } from '../src/cli/run';
import { COVERAGE_RULES, lostCoverage, type CoverageFinding } from '../src/core/lostCoverage';
import { openedPaths } from '../src/core/bindings/fixPaths';
import { baselineDesign } from '../src/core/baselines';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { acceptWarning } from '../src/core/dispositions';
import type { Project } from '../src/core/model/types';
import { AssessmentStep } from '../src/webview/components/prepareRelease/AssessmentStep';
import { QUIET_MS } from '../src/webview/lib/analyst';
import { confirmRelease, newRelease, releaseStates } from '../src/webview/lib/prepareRelease';
import { ProjectProvider } from '../src/webview/model/store';
import { Baselines } from '../src/webview/screens/Baselines';
import { Changes } from '../src/webview/screens/Changes';
import { folderOf } from './cliFolder';
import { asBaseline, CAS, RX1, TX, signal, storable, twoRoutes } from './lostCoverageFixture';

/* Issue #402: the command line tool and the screen find the same losses since a baseline, by the same IDs. */

const made: string[] = [];
const folder = (p: Project) => { const f = folderOf(p); made.push(f); return f; };
afterAll(() => made.forEach((f) => rmSync(f, { recursive: true, force: true })));

const base = asBaseline(storable(twoRoutes()));
/** No limit any more, and nothing on CAN-B. As at every edit, the names that were for both paths are set aside with it. */
const less: Project = openedPaths({ ...signal(base, { endToEndMs: undefined }), realizations: base.realizations.filter((r) => r.id !== 'R-CAS-B') }, base);
const losses = [`coverage-limit-removed:${CAS}/delay`, `coverage-path-lost:${RX1}/R-CAS-B`, `coverage-binding-lost:${CAS}/${TX}/software`, `coverage-binding-lost:${CAS}/${RX1}/software`];
const validate = (p: Project, ...more: string[]) => run(['validate', folder(p), ...more]);
const json = async (p: Project, ...more: string[]) => JSON.parse((await validate(p, '--json', ...more)).stdout);

describe('validate --since', () => {
  it('lists the losses in JSON and in the text', async () => {
    const { coverage } = await json(less, '--since', '1.0');
    expect(coverage).toMatchObject({ since: { label: '1.0' }, summary: { open: 4, accepted: 0, retired: 0, mended: 0 } });
    expect(coverage.findings.map((f: { key: string }) => f.key)).toEqual(losses);
    expect(coverage.findings[0]).toMatchObject({ rule: 'coverage-limit-removed', status: 'open', before: '100 ms', after: 'no limit', open: { screen: 'signals', param: CAS }, reason: null });
    const text = (await validate(less, '--since', '1.0')).stdout;
    expect(text).toContain('Coverage lost since baseline 1.0');
    expect(text).toContain('The 100 ms limit was removed.');
    expect(text).toContain('RX-1 has no flight software variable any more for GPS velocity. gps_vel is still there, but no path is given for it.');
    expect(text).toContain('Since baseline 1.0: 4 open losses, 0 accepted, 0 taken out, 0 mended.');
  });

  it('fails only when asked to', async () => {
    const f = folder(less);
    const code = async (...more: string[]) => (await run(['validate', f, ...more])).code;
    expect(await code('--since', '1.0')).toBe(await code());
    expect(await code('--since', '1.0', '--fail-on', 'none')).toBe(EXIT.ok);
    for (const x of ['coverage', 'rule:coverage-limit-removed', 'rule:coverage-path-lost']) expect(await code('--since', '1.0', '--fail-on', x)).toBe(EXIT.failing);
    expect(await code('--since', '1.0', '--fail-on', 'rule:coverage-coarser')).toBe(EXIT.ok);
  });

  it('refuses a name that needs a baseline when none is given, and says why', async () => {
    for (const x of ['coverage', 'rule:coverage-coarser']) {
      const r = await validate(less, '--fail-on', x);
      expect(r).toMatchObject({ code: EXIT.usage, stdout: '' });
      expect(r.stderr).toBe(`--fail-on ${x} needs a baseline to compare with. Name it with --since <label>.\n`);
    }
    expect((await validate(less, '--since', '1.0', '--fail-on', 'rule:coverage-corser')).stderr).toContain('did you mean rule:coverage-coarser?');
    expect(await validate(less, '--since', '9.9')).toMatchObject({ code: EXIT.usage, stderr: expect.stringContaining('has no baseline "9.9"') });
    expect((await validate(less, '--since', '1.0', '--baseline', '1.0')).code).toBe(EXIT.usage);
  });

  it('says nothing about it without the option, and names every rule in --help', async () => {
    expect(await json(less)).not.toHaveProperty('coverage');
    const words = (await run(['--help'])).stdout.split(/[\s,]+/);
    expect(COVERAGE_RULES.filter((r) => !words.includes(r))).toEqual([]);
  });

  it('takes a decision of the project, and opens it again on other evidence', async () => {
    const [f] = lostCoverage(baselineDesign(less, '1.0')!, less);
    const accepted = acceptWarning(less, f, 'Shown on the ground only', 'Reviewer', '2026-01-02T00:00:00Z');
    const status = async (p: Project) => (await json(p, '--since', '1.0')).coverage.findings.map((x: { status: string }) => x.status);
    expect(await status(accepted)).toEqual(['accepted', 'open', 'open', 'open']);
    expect(await status(signal(accepted, { latencyMs: 200 }))).toEqual(['reopened', 'open', 'open', 'open']);
  });
});

describe('the screen', () => {
  const lines = async () => (await screen.findAllByRole('list', { name: 'Lost coverage' }))[0];

  it('shows in Baselines and Changes what the tool says', async () => {
    const { coverage } = await json(less, '--since', '1.0');
    for (const [name, page] of [['Baselines', <Baselines key="b" />], ['Changes', <Changes key="c" />]] as const) {
      const { unmount } = render(<ProjectProvider initial={less}>{page}</ProjectProvider>);
      const items = within(await lines()).getAllByRole('listitem');
      expect(items, name).toHaveLength(coverage.findings.length);
      coverage.findings.forEach((f: CoverageFinding, i: number) => expect(items[i].textContent, name).toContain(f.text));
      unmount();
    }
  });

  it('accepts one with a reason, and takes it back', async () => {
    render(<ProjectProvider initial={less}><Baselines /></ProjectProvider>);
    const ask = screen.getByRole('button', { name: 'Accept with a reason: GPS velocity, 100 ms → no limit' });
    ask.focus();
    fireEvent.click(ask);
    // The button goes, and the keyboard is in the first field of the form.
    expect(document.activeElement).toBe(screen.getByLabelText('Reason for accepting GPS velocity'));
    fireEvent.change(screen.getByLabelText('Reason for accepting GPS velocity'), { target: { value: 'Shown on the ground only' } });
    fireEvent.change(screen.getByLabelText('Accepted by'), { target: { value: 'Reviewer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(within(await lines()).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText(/Shown on the ground only/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Withdraw the decision on GPS velocity/ }));
    expect(within(await lines()).getAllByRole('listitem')).toHaveLength(4);
  });

  it('shows nothing in Changes while nothing is lost, and says so in Baselines', () => {
    const more = signal(base, { endToEndMs: 90 });
    const { unmount } = render(<ProjectProvider initial={more}><Changes /></ProjectProvider>);
    expect(screen.queryByRole('heading', { name: 'Lost coverage' })).toBeNull();
    unmount();
    render(<ProjectProvider initial={more}><Baselines /></ProjectProvider>);
    expect(screen.getByText('No limit, receiver, path or variable was lost since baseline 1.0.')).toBeTruthy();
  });

  it('waits in a large project until nothing changes, and keeps the list when one is accepted', () => {
    vi.useFakeTimers();
    try {
      const big = (p: Project): Project => ({ ...p, signals: [...p.signals, ...Array.from({ length: 600 }, (_, i) => ({ ...p.signals[0], id: `ICD-SIG-${2000 + i}`, name: `Spare ${i}`, endToEndMs: undefined }))] });
      const start = asBaseline(storable(big(twoRoutes())));
      render(<ProjectProvider initial={signal(start, { endToEndMs: undefined })}><Baselines /></ProjectProvider>);
      expect(screen.getByText('Comparing with baseline 1.0…')).toBeTruthy();
      act(() => { vi.advanceTimersByTime(QUIET_MS); });
      fireEvent.click(screen.getByRole('button', { name: /^Accept with a reason: GPS velocity/ }));
      fireEvent.change(screen.getByLabelText('Reason for accepting GPS velocity'), { target: { value: 'Known' } });
      fireEvent.change(screen.getByLabelText('Accepted by'), { target: { value: 'Reviewer' } });
      fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
      expect(screen.queryByText(/^Comparing/)).toBeNull();
      expect(screen.getByRole('list', { name: 'Accepted losses' }).textContent).toContain('Known');
    } finally { vi.useRealTimers(); }
  });

  it('is in the assessment before a release, to read only, and a decision asks for another look at that step', () => {
    // Only what is committed can be released, so only that is looked at.
    const gone = commitChanges(less, pendingChanges(less).map(changeId), { message: 'Less', author: 'Reviewer', date: '2026-01-02T00:00:00Z' });
    render(<ProjectProvider initial={gone}><AssessmentStep base={gone} against="1.0" /></ProjectProvider>);
    const list = screen.getByRole('list', { name: 'Lost coverage' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect(within(list).queryByRole('button')).toBeNull();
    const draft = { ...newRelease(gone), against: '1.0' };
    const so = confirmRelease(gone, draft, 2, confirmRelease(gone, draft, 1, {}));
    expect(releaseStates(gone, draft, so, {})[2]).toMatchObject({ changed: [] });
    const accepted = acceptWarning(gone, lostCoverage(baselineDesign(gone, '1.0')!, gone)[0], 'Known', 'Reviewer', '2026-01-02T00:00:00Z');
    expect(releaseStates(accepted, draft, so, {})[2].changed).toEqual(['what was decided about lost coverage']);
  });
});
