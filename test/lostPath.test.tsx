// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { choosePaths, receiverPaths } from '../src/webview/lib/bindings/choosePaths';
import { variablesAside } from '../src/webview/lib/bindings/follow';
import { pathRows, withMapping } from '../src/webview/lib/bindings/rows';
import { acceptWarning, sortFindings } from '../src/webview/lib/dispositions';
import { editRecords } from '../src/webview/lib/editRecords';
import { comparedOf } from '../src/webview/lib/endToEndCompare';
import { choicesOf, targetOf, valueRowsOf, verdictOf } from '../src/webview/lib/endToEndPath';
import { wire } from '../src/webview/lib/instances/installations';
import { lostPathsOf } from '../src/webview/lib/lostPaths';
import { receiveRows } from '../src/webview/lib/receives';
import { rename } from '../src/webview/lib/rename';
import { href } from '../src/webview/lib/router';
import { checksOf, healthNow, pathsOf } from '../src/webview/lib/shared';
import { mappingFor } from '../src/webview/lib/sources';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { CAS, installed, twoPaths } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* A path that is lost while another one still brings the message (issue 360). FCC-A gets AirData of ADAHRS-L by A429-TX3 at RX1 and by CAN-A at CAN1. */

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.location.hash = ''; window.localStorage.clear(); });

const opened = (p: Project) => named(fromFiles(toFiles(p)));
const wired = (p: Project, lru: string, port: string, bus: string): Project => {
  const d = p.devices.find((x) => x.id === lru)!;
  const { project, result } = editRecords(p, (design) => wire(design, d.uid!, d.ports.find((x) => x.name === port)!.id!, p.buses.find((b) => b.name === bus)?.id ?? ''));
  expect(result.problems).toEqual([]);
  return opened(project);
};
const withNames = (base = twoPaths()): Project => opened([['A429-TX3', 'a429.cas'], ['CAN-A', 'can.cas']].reduce<Project>(
  (p, [bus, name]) => withMapping(p, pathRows(p, 'FCC-A').find((r) => r.signal.id === CAS && r.path?.bus === bus)!, 'variable', name), opened(base)));
const lose = (p: Project) => wired(p, 'FCC-A', 'RX1', '');
const lost = (p: Project) => checksOf(p).findings.filter((f) => f.rule === 'path-lost');
const signalOf = (p: Project) => p.signals.find((s) => s.id === CAS)!;
const left = (p: Project, lru = 'FCC-A') => choicesOf(p, lru, CAS).filter((c) => c.sender === 'ADAHRS-L' && c.receiver === 'FCC-A');
const messageOf = (p: Project) => left(p)[0].message.id;
const open = (hash: string, p: Project) => { window.location.hash = hash; return render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };
const NAMED = 'FCC-A was to receive it on A429-TX3 at RX1 too, as the name a429.cas says, and does not.';

describe('a path that has a name', () => {
  it('stays in End to end beside the one that works, with the reason that Receives gives', () => {
    const p = lose(withNames());
    const [works, gone, ...more] = left(p);
    expect(more).toEqual([]);
    expect([works.route?.bus.name, works.lost]).toEqual(['CAN-A', undefined]);
    expect([gone.route, gone.lost?.realization.bus, gone.state, verdictOf(gone, valueRowsOf(p, gone), false)]).toEqual([undefined, 'A429-TX3', 'disconnected', 'Failed']);
    const row = receiveRows(p, 'FCC-A').find((r) => r.from.includes('ADAHRS-L') && r.bus === 'A429-TX3')!;
    expect(row.reasons.length).toBeGreaterThan(0);
    expect(gone.lost!.reasons).toEqual(row.reasons);
    // The sender sees it too, and not as a path without a receiver.
    expect(left(p, 'ADAHRS-L').map((c) => !!c.lost)).toEqual([false, true]);
    // A signal of the same message that has no name was on the same wire.
    const other = works.message.signalIds.find((id) => id !== CAS)!;
    expect(choicesOf(p, 'FCC-A', other).filter((c) => c.sender === 'ADAHRS-L').map((c) => !!c.lost)).toContain(true);
  });

  it('leaves the path that works, every delay and Health as they are without the name', () => {
    const [p, bare] = [lose(withNames()), lose(opened(twoPaths()))];
    const of = (x: Project) => { const { choice, ...row } = comparedOf(x, 'FCC-A', signalOf(x)).find((r) => r.choice.route?.bus.name === 'CAN-A')!; return [row, choice.state, choice.route!.result!.worstMs, choice.route!.result!.marginMs]; };
    expect(of(p)).toEqual(of(bare));
    expect(pathsOf(p).map((x) => x.results.map((r) => [r.receiver, r.worstMs, r.marginMs]))).toEqual(pathsOf(bare).map((x) => x.results.map((r) => [r.receiver, r.worstMs, r.marginMs])));
    expect(healthNow(p).rows.map((r) => r.counts)).toEqual(healthNow(bare).rows.map((r) => r.counts));
  });

  it('is one warning of Checks, which can be accepted and stays the same', () => {
    const p = lose(withNames());
    const [f, ...more] = lost(p);
    expect(more).toEqual([]);
    expect([f.level, f.devices, f.where]).toEqual(['Warning', ['FCC-A'], 'buses']);
    expect(f.text).toContain(NAMED);
    expect(f.text).toContain('It still arrives on CAN-A.');
    expect(f.targets[0]).toMatchObject({ screen: 'buses', param: 'A429-TX3' });
    const accepted = opened(acceptWarning(p, f, 'One bus is enough here', 'Reviewer', '2026-12-25T00:00:00.000Z'));
    const of = (x: Project) => sortFindings(checksOf(x), x.dispositions).accepted.map((a) => a.finding.id);
    expect(of(accepted)).toContain(f.id);
    const renamed = opened(rename(rename(accepted, 'devices', 'FCC-A', 'FCC-1'), 'buses', 'A429-TX3', 'A429-9'));
    expect(lost(renamed)[0].text).toContain('FCC-1 was to receive it on A429-9');
    expect(of(renamed)).toContain(f.id);
  });

  it('is gone after the repair, and the name is at its path again', () => {
    const p = lose(withNames());
    expect(variablesAside(p)).toHaveLength(1);
    const q = wired(p, 'FCC-A', 'RX1', 'A429-TX3');
    expect([lost(q), lostPathsOf(q), left(q).filter((c) => c.lost), variablesAside(q)]).toEqual([[], [], [], []]);
    expect(left(q).map((c) => mappingFor(q, c.rx!)?.variable)).toEqual(['a429.cas', 'can.cas']);
    expect(checksOf(q).findings.map((f) => f.id)).toEqual(checksOf(withNames()).findings.map((f) => f.id));
  });

  it('is gone as well when the name is taken off', () => {
    const p = lose(withNames());
    expect(lostPathsOf({ ...p, mappings: p.mappings.filter((m) => m.variable !== 'a429.cas') })).toEqual([]);
  });

  it('is not said beside the finding that nothing arrives', () => {
    const p = wired(lose(withNames()), 'FCC-A', 'CAN1', '');
    expect(lost(p)).toEqual([]);
    expect(checksOf(p).findings.some((f) => f.rule === 'routing-undelivered' && f.devices.includes('FCC-A'))).toBe(true);
  });

  it('is found when the sender loses its wire', () => {
    const p = wired(withNames(), 'ADAHRS-L', 'A429-TX1', '');
    expect(lost(p).map((f) => f.text)).toEqual([expect.stringContaining(NAMED)]);
  });
});

describe('what does not arrive is never met', () => {
  const table = (name: string) => within(screen.getByRole('heading', { name }).closest('section')!);
  const result = (name: string) => table('Required, specified, calculated').getByRole('row', { name: new RegExp(`^${name}`) }).querySelectorAll('td');
  const noTick = () => {
    for (const name of ['Rate', 'Range', 'Resolution']) {
      expect([result(name)[2].textContent, result(name)[3].textContent]).toEqual(['Not known', '? Not delivered']);
    }
    expect(table('Required, specified, calculated').queryByText('✓')).toBeNull();
  };
  const rowOf = (from: RegExp) => screen.getByRole('link', { name: from }).closest('tr')!;

  it('on a lost path, where the figure of the sender stays under Specified', () => {
    const p = lose(withNames());
    open(href('endtoend', 'FCC-A', targetOf(left(p)[1])), p);
    noTick();
    expect(result('Rate')[1].textContent).toMatch(/50 Hz.*Specified/);
    const row = rowOf(/^Open the path from ADAHRS-L on A429-TX3 at RX1/);
    expect(['Rate', 'Resolution'].map((x) => row.querySelector(`[data-label=${x}]`)!.textContent)).toEqual(['Not known', 'Not known']);
    expect(rowOf(/^Open the path from ADAHRS-L on CAN-A/).querySelector('[data-label=Rate]')!.textContent).toMatch(/^✓ 50 Hz/);
  });

  it('where no path brings the message', () => {
    const p = wired(opened(installed()), 'FCC-A', 'RX2', '');
    const c = choicesOf(p, 'FCC-A', CAS).find((x) => x.sender === 'ADAHRS-C')!;
    expect([c.route, c.lost]).toEqual([undefined, undefined]);
    open(href('endtoend', 'FCC-A', targetOf(c)), p);
    noTick();
    expect(rowOf(/^Open the path from ADAHRS-C/).textContent).not.toContain('✓');
  });

  it('and where no LRU receives it, though what fails still does', () => {
    const p = opened(installed());
    const nobody = { ...p, roles: Object.fromEntries(Object.entries(p.roles).map(([id, r]) => [id, Object.fromEntries(Object.entries(r).filter(([, x]) => x === 'P'))])) } as Project;
    const at = (q: Project) => { const c = choicesOf(q, 'ADAHRS-L', CAS)[0]; return { c, rows: valueRowsOf(q, c) }; };
    expect([at(nobody).c.receiver, at(nobody).rows.some((r) => r.verdict === 'meets')]).toEqual([undefined, false]);
    const fast = { ...nobody, signals: nobody.signals.map((s) => (s.id === CAS ? { ...s, rateHz: 200 } : s)) };
    expect(at(fast).rows.map((r) => [r.key, r.verdict])).toContainEqual(['rate', 'fails']);
  });
});

describe('the reason says which end is off the bus', () => {
  it('when the sender is, when both are, and as before where nothing arrives', () => {
    const said = (p: Project) => receiveRows(p, 'FCC-A').find((r) => r.from.includes('ADAHRS-L') && r.bus === 'A429-TX3')!.reasons.map((r) => r.text);
    const sender = wired(withNames(), 'ADAHRS-L', 'A429-TX1', '');
    expect(said(sender)).toEqual(['ADAHRS-L is not connected to A429-TX3, so AirData does not reach FCC-A there.']);
    expect(said(lose(sender))).toEqual(['FCC-A is not connected to A429-TX3, and ADAHRS-L cannot send AirData there.']);
    expect(said(wired(lose(withNames()), 'FCC-A', 'CAN1', ''))).toEqual(['FCC-A is not connected to ADAHRS-L on a bus that carries AirData: it is sent on A429-TX3.']);
  });
});

describe('what no record says is not claimed', () => {
  it('an LRU that takes the message on one bus has no finding for the other, though its need lists a port for it', () => {
    const p = opened(twoPaths());
    // FCC-B to FCC-D have CAN1 in the need too, nothing on it, and AirData is sent on CAN-A.
    expect(receiveRows(p, 'FCC-B').some((r) => r.subscribed && r.bus === 'CAN-A' && r.reasons.length)).toBe(true);
    expect([lostPathsOf(p), lost(p)]).toEqual([[], []]);
  });

  it('a wire that is taken off leaves nothing behind where there was no name and no choice', () => {
    const p = lose(opened(twoPaths()));
    expect([lostPathsOf(p), lost(p), left(p).length]).toEqual([[], [], 1]);
  });
});

describe('paths that are chosen', () => {
  const chosen = (p: Project, buses: string[]) => {
    const { project, refused } = choosePaths(p, messageOf(p), 'FCC-A', receiverPaths(p, messageOf(p), 'FCC-A')!.paths.filter((x) => buses.includes(x.bus)));
    expect(refused).toBeUndefined();
    return opened(project);
  };
  it('are lost without a name, and Checks says it once', () => {
    const p = lose(chosen(opened(twoPaths()), ['A429-TX3', 'CAN-A']));
    expect(lostPathsOf(p).map((x) => [x.known, x.realization.bus])).toEqual([['chosen', 'A429-TX3']]);
    expect(left(p).map((c) => !!c.lost)).toEqual([false, true]);
    // The rule for chosen paths has it already.
    expect(checksOf(p).findings.filter((f) => f.rule === 'instance-input' && f.id.includes(lostPathsOf(p)[0].realization.id))).toHaveLength(1);
    expect(lost(p)).toEqual([]);
    const q = wired(chosen(opened(twoPaths()), ['A429-TX3', 'CAN-A']), 'ADAHRS-L', 'A429-TX1', '');
    expect(lost(q).map((f) => f.text)).toEqual([expect.stringContaining('as the paths chosen for it say')]);
  });
  it('decide alone: a name on a path that is not chosen makes it none that is lost', () => {
    const p = lose(chosen(withNames(), ['CAN-A']));
    expect(variablesAside(p)).toHaveLength(1);
    expect(lostPathsOf(p)).toEqual([]);
  });
});

describe('a receiver that listens where the sender has no wire', () => {
  it('has the path in End to end, and Checks has the one finding for the transmission', () => {
    const p = wired(opened(twoPaths()), 'ADAHRS-L', 'A429-TX1', '');
    expect(lostPathsOf(p).map((x) => [x.receiver, x.known, x.ports.map((y) => y.name)])).toEqual([['FCC-A', 'wired', ['RX1']]]);
    expect(left(p).map((c) => !!c.lost)).toEqual([false, true]);
    expect(lost(p)).toEqual([]);
    expect(checksOf(p).findings.filter((f) => f.rule === 'routing-no-sender')).toHaveLength(1);
  });
});

describe('a bus that is not in the project', () => {
  it('gives no lost path: Checks names the reference already', () => {
    const p = withNames();
    const q = { ...p, buses: p.buses.filter((b) => b.name !== 'A429-TX3') };
    expect(lostPathsOf(q)).toEqual([]);
    expect(checksOf(q).findings.some((f) => f.rule === 'reference' && f.text.includes('A429-TX3'))).toBe(true);
  });
});

describe('on the screens', () => {
  it('End to end opens on the path that works, lists the lost one, and an address of before leads to it', () => {
    const before = withNames();
    const old = targetOf(left(before).find((c) => c.route?.bus.name === 'A429-TX3')!);
    const p = lose(before);
    open(`#/endtoend/FCC-A?signal=${CAS}`, p);
    const picker = () => screen.getByLabelText('Receiver and path') as HTMLSelectElement;
    expect(picker().selectedOptions[0].textContent).toMatch(/CAN-A/);
    const row = within(screen.getByRole('table', { name: 'Paths of [Calibrated Airspeed] to FCC-A' })).getByRole('link', { name: 'Open the path from ADAHRS-L on A429-TX3 at RX1' }).closest('tbody')!;
    expect(row.textContent).toMatch(/Not delivered.*Missing.*Failed/);
    expect(row.querySelector('.e2e-cmp-why')!.textContent).toContain('FCC-A is not connected to A429-TX3, where ADAHRS-L sends AirData too.');
    expect(within(row).getByRole('link', { name: /^Connect ports/ }).getAttribute('href')).toContain('A429-TX3');
    act(() => { window.location.hash = href('endtoend', 'FCC-A', old); window.dispatchEvent(new HashChangeEvent('hashchange')); });
    expect(screen.queryByText(/path of this link is no longer there/)).toBeNull();
    expect(picker().selectedOptions[0].textContent).toMatch(/A429-TX3.* at RX1, not delivered/);
    const result = within(screen.getByRole('heading', { name: 'Result' }).closest('section')!);
    expect(result.getByText(/Not delivered on this path\. AirData.* still arrives on CAN-A\./)).toBeTruthy();
    // It names the port that is to be wired again, as Receives does.
    expect(result.getByRole('link', { name: /^Connect ports/ }).getAttribute('href')).toBe('#/buses/A429-TX3?device=FCC-A&port=RX1&show=connect');
    // The variable of the other path is not shown as that of this one.
    expect(within(screen.getByRole('heading', { name: 'The path' }).closest('section')!).queryByText('can.cas')).toBeNull();
  });

  it('Compare paths is there for one source with a lost path, and not without one', () => {
    // Only the message of ADAHRS-L is left to FCC-A.
    const alone = (p: Project) => ({ ...p, roles: Object.fromEntries(Object.entries(p.roles).map(([id, r]) => [id, id === messageOf(p) ? r : Object.fromEntries(Object.entries(r).filter(([d]) => d !== 'FCC-A'))])) });
    expect(comparedOf(alone(lose(withNames())), 'FCC-A', signalOf(installed()))).toHaveLength(2);
    expect(comparedOf(alone(withNames()), 'FCC-A', signalOf(installed()))).toEqual([]);
  });
});
