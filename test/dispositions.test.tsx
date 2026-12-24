import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named, stored } from '../src/storage/names';
import { shapeProblems } from '../src/storage/validate';
import { candidateOf, release, releaseBlockers } from '../src/webview/lib/baselines';
import { runChecks, type CheckReport } from '../src/webview/lib/checks';
import { acceptWarning, reportCsv, sortFindings, tally, withdrawDecision } from '../src/webview/lib/dispositions';
import { merge } from '../src/webview/lib/diff';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { designOf } from '../src/storage/migrate';

const NOW = '2026-05-06T07:08:09Z';
const sorted = (p: Project) => sortFindings(runChecks(p), p.dispositions);
const by = (p: Project, id: string) => runChecks(p).findings.find((f) => f.id === id)!;
const accept = (p: Project, id: string, reason = 'Known') => acceptWarning(p, by(p, id), reason, 'someone', NOW);
const LONE = 'lone-device:RS422-M1';

/** The sample with its three errors mended and everything committed. */
function releasable(): Project {
  const p = sampleProject();
  delete p.roles['ICD-MSG-0150'].EICAS;
  p.signals.forEach((s) => delete s.latencyMs);
  return { ...p, committed: designOf(stored(p)) };
}

/** Two frames that do not say what they carry: the same warning, word for word, on each. */
function twoSimilar(): Project {
  const p = sampleProject();
  const r = p.realizations.find((x) => x.id === 'ICD-PHY-0301')!;
  r.frames = [1, 2].map((n) => ({ id: `ICD-PHY-0301-F${n}`, rateHz: 50, payloadBytes: 8 }));
  return p;
}

describe('sorting findings by decision', () => {
  it('keeps two similar warnings on different frames apart', () => {
    const p = twoSimilar();
    const ids = runChecks(p).findings.filter((f) => f.rule === 'membership').map((f) => f.id);
    expect(ids).toEqual(['membership:ICD-PHY-0301-F1', 'membership:ICD-PHY-0301-F2']);
    const s = sorted(accept(p, ids[0]));
    expect(s.accepted.map((a) => a.finding.id)).toEqual([ids[0]]);
    expect(s.open.map((f) => f.id)).toContain(ids[1]);
  });

  it('keeps a decision through unrelated edits and a change of order', () => {
    const p = accept(accept(sampleProject(), LONE), 'ports-without-pins:all');
    const q = { ...p, devices: [...p.devices].reverse(), signals: p.signals.map((s) => ({ ...s, description: 'reworded' })) };
    expect(sorted(q).accepted.map((a) => a.finding.id).sort()).toEqual([LONE, 'ports-without-pins:all']);
    expect(sorted(q).stale).toEqual([]);
  });

  it('reopens a warning when its evidence changes, with the earlier reason, and holds again when it changes back', () => {
    const p = accept(sampleProject(), 'unmapped:FCC-A', 'Second build maps the rest');
    const mapped = { ...p, mappings: p.mappings.slice(1) };
    const s = sorted(mapped);
    expect(s.accepted).toEqual([]);
    expect(s.stale[0].decision.reason).toBe('Second build maps the rest');
    expect(s.open.map((f) => f.id)).toContain('unmapped:FCC-A');
    expect(tally(s)).toMatchObject({ warnings: 11, reopened: 1, accepted: 0 });
    expect(sorted({ ...mapped, mappings: p.mappings }).accepted).toHaveLength(1);
  });

  it('reopens a warning when the threshold it was judged against changes', () => {
    const at = (limit: string): Pick<CheckReport, 'findings'> => ({ findings: [{ ...by(sampleProject(), LONE), id: 'near-limit:CAN-A', evidence: `Load is 48% | 48% | ${limit}` }] });
    const p = acceptWarning(sampleProject(), at('50% or less').findings[0], 'Fine for now', 'someone', NOW);
    expect(sortFindings(at('50% or less'), p.dispositions).accepted).toHaveLength(1);
    expect(sortFindings(at('45% or less'), p.dispositions)).toMatchObject({ accepted: [], stale: [{ decision: { reason: 'Fine for now' } }] });
  });

  it('never accepts an error, not even from a record written into the file by hand', () => {
    const p = sampleProject();
    const error = runChecks(p).findings[0];
    expect(error.level).toBe('Error');
    expect(acceptWarning(p, error, 'Please', 'someone', NOW)).toBe(p);
    const forged = named(fromFiles(toFiles({ ...p, dispositions: runChecks(p).findings.filter((f) => f.level === 'Error').map((f) => ({ finding: f.id, item: f.item, text: f.text, evidence: f.evidence, reason: 'Please', reviewer: 'x', date: NOW })) })));
    expect(tally(sorted(forged))).toMatchObject({ errors: 3, accepted: 0 });
    expect(releaseBlockers(forged)).toContain('3 errors');
  });

  it('lists a decision as resolved once the warning is gone, and withdraws one', () => {
    const p = accept(sampleProject(), LONE);
    const fixed = { ...p, buses: p.buses.filter((b) => b.name !== 'RS422-M1') };
    expect(sorted(fixed).resolved.map((d) => d.finding)).toEqual([LONE]);
    expect(sorted(withdrawDecision(p, LONE)).open.map((f) => f.id)).toContain(LONE);
  });
});

describe('storage', () => {
  it('survives save and reload, and an older project starts with none', () => {
    const p = accept(sampleProject(), LONE);
    const back = named(fromFiles(toFiles(p)));
    expect(back.dispositions).toEqual(p.dispositions);
    expect(sorted(back).accepted).toHaveLength(1);
    const old = toFiles(sampleProject());
    expect(old['project.json']).not.toContain('dispositions');
    expect(sorted(named(fromFiles(old)))).toMatchObject({ accepted: [], stale: [], resolved: [] });
  });

  it('combines decisions two people made at the same time', () => {
    const base = accept(sampleProject(), LONE);
    const { merged, conflicts } = merge(base, accept(base, 'unmapped:FCC-A'), accept(base, 'ports-without-pins:all'));
    expect(conflicts).toEqual([]);
    expect(merged.dispositions!.map((d) => d.finding).sort()).toEqual([LONE, 'ports-without-pins:all', 'unmapped:FCC-A']);
  });
});

describe('baseline readiness', () => {
  it('records open and accepted warnings apart, with the reasons, and the record passes the shape check', () => {
    const decided = accept(accept(releasable(), LONE, 'One end for now'), 'unmapped:FCC-A');
    const mapped = { ...decided, mappings: decided.mappings.slice(1) };
    const p = { ...mapped, committed: designOf(stored(mapped)) };
    const { project, error } = release(p, candidateOf(p), '2.4', 'someone', NOW);
    expect(error).toBeUndefined();
    const total = runChecks(p).findings.filter((f) => f.level === 'Warning').length;
    expect(project.baselines[0].validation).toMatchObject({ errors: 0, warnings: total - 1, accepted: 1, reopened: 1, decisions: [{ finding: LONE, reason: 'One end for now' }] });
    expect(shapeProblems('baselines', project.baselines)).toEqual([]);
    expect(shapeProblems('baselines', [{ ...project.baselines[0], validation: { errors: 0, warnings: 0, accepted: 'all' } }])).toHaveLength(1);
    expect(withdrawDecision(project, LONE).baselines[0].validation!.decisions).toHaveLength(1);
  });
});

describe('report', () => {
  it('tells open, reopened, accepted and resolved apart', () => {
    let p = accept(accept(accept(sampleProject(), LONE, 'gone'), 'unmapped:FCC-A', 'changed'), 'ports-without-pins:all', 'holds, "for now"');
    p = { ...p, mappings: p.mappings.slice(1), dispositions: p.dispositions!.map((d) => (d.finding === LONE ? { ...d, finding: 'lone-device:OLD' } : d)) };
    const lines = reportCsv(runChecks(p), sorted(p)).split('\r\n');
    const line = (id: string) => lines.find((l) => l.endsWith(`"${id}"`))!;
    expect(line('unmapped:FCC-A')).toMatch(/^"Reopened".*"changed","2026-05-06","someone"/);
    expect(line('ports-without-pins:all')).toMatch(/^"Accepted".*"holds, ""for now"""/);
    expect(line('lone-device:OLD')).toMatch(/^"Resolved".*"gone"/);
    expect(line(LONE)).toMatch(/^"Open"/);
  });
});

describe('on screen', () => {
  afterEach(() => vi.unstubAllGlobals());
  const go = (name: string) => fireEvent.click(within(screen.getByRole('navigation', { name: 'Screens' })).getByRole('link', { name }));
  const acceptLone = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Accept warning for RS422-M1' }));
    fireEvent.change(screen.getByLabelText('Reason for accepting RS422-M1'), { target: { value: 'Second device later' } });
    fireEvent.change(screen.getByLabelText('Accepted by'), { target: { value: 'someone' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
  };
  const acceptedHere = () => screen.queryByRole('list', { name: 'Accepted warnings' })?.textContent ?? '';

  it('is an unsaved edit that survives navigation and can be undone or cancelled', () => {
    window.location.hash = '#/checks';
    render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>);
    acceptLone();
    expect(screen.getByText(/Unsaved changes · 1 edit/)).toBeTruthy();
    go('Messages');
    go('Checks');
    expect(acceptedHere()).toMatch(/Second device later \(someone, /);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(acceptedHere()).toBe('');
    acceptLone();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    fireEvent.click(screen.getByRole('button', { name: /^Discard \d+ unsaved edit/ }));
    expect(acceptedHere()).toBe('');
    expect(screen.getByRole('button', { name: 'Warnings 11' })).toBeTruthy();
  });

  it('offers no way to accept an error, and withdraws an accepted warning', () => {
    window.location.hash = '#/checks';
    render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Errors 3' }));
    expect(screen.queryByRole('button', { name: /Accept warning/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'All 15' }));
    acceptLone();
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw the decision on RS422-M1' }));
    expect(screen.getByRole('button', { name: 'Warnings 11' })).toBeTruthy();
  });

  it('shows the earlier reason on a reopened warning', () => {
    window.location.hash = '#/checks';
    let edit: (f: (p: Project) => Project) => void = () => {};
    const Grab = () => { edit = useProject().update; return null; };
    render(<ProjectProvider initial={accept(sampleProject(), 'unmapped:FCC-A', 'Second build')}><Grab /><Shell /></ProjectProvider>);
    expect(screen.getByRole('button', { name: 'Warnings 10' })).toBeTruthy();
    act(() => edit((p) => ({ ...p, mappings: p.mappings.slice(1) })));
    const row = screen.getByRole('button', { name: 'Accept warning for FCC-A' }).closest('tr')!;
    expect(row.textContent).toMatch(/Reopened.*Second build \(someone, 2026-05-06\)/);
  });
});

