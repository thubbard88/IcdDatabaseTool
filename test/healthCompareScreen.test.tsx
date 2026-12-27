import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { navigate, travel } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { acceptedOne, CAS, change, corrected, limitRemoved, released } from './healthCompareFixture';
import { rename } from '../src/core/rename';

/* Issue 410: the comparison on Health, in the five cases of the issue. */

let now: ReturnType<typeof useProject>;
function Spy() { now = useProject(); return null; }
const show = (p: Project) => render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
beforeEach(() => act(() => navigate('health')));
afterEach(cleanup);

const choose = (name: string, value: string) => fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } });
const compare = (p: Project) => { show(p); choose('Compare baseline', '1.0'); };
const table = () => screen.getByRole('table', { name: 'Comparison of 1.0 with Working copy' });
const rowOf = (label: string) => within(table()).getByRole('rowheader', { name: new RegExp(`^${label}`) }).closest('tr')!;
const open = (label: string) => { fireEvent.click(within(rowOf(label)).getByRole('button', { name: new RegExp(`^${label}: `) })); return screen.getByRole('table', { name: `${label}, records` }); };

describe('comparing on Health', () => {
  it('starts without a comparison, and offers none where there is no baseline', () => {
    const p = released();
    show(p);
    expect((screen.getByRole('combobox', { name: 'Compare baseline' }) as HTMLSelectElement).value).toBe('');
    expect(screen.queryByRole('table', { name: /^Comparison/ })).toBeNull();
    cleanup();
    show({ ...p, baselines: [] });
    expect(screen.queryByRole('combobox', { name: 'Compare baseline' })).toBeNull();
  });

  it('no change', () => {
    compare(released());
    expect(rowOf('Verified timing').textContent).toContain('50%1 of 250%1 of 2No change');
    expect(within(table()).queryAllByRole('button', { name: /: [1-9]\d* changed/ })).toEqual([]);
    expect(within(table()).queryByText(/removed or made easier/)).toBeNull();
  });

  it('a rename is no change', () => {
    compare(change(rename(released(), 'devices', 'RX-1', 'Display'), CAS, { name: 'Indicated airspeed' }));
    expect(within(table()).queryAllByRole('button', { name: /: [1-9]\d* changed/ })).toEqual([]);
  });

  it('a corrected timing failure, with the records of both sides and a link, and Back returns to the list', () => {
    compare(corrected(released()));
    expect(rowOf('Verified timing').textContent).toContain('+50 points (+1)');
    const list = open('Verified timing');
    const row = within(list).getByRole('rowheader', { name: /Airspeed/ }).closest('tr')!;
    expect(row.textContent).toMatch(/Mended.*Failed.*Verified/);
    const before = now.project;
    fireEvent.click(within(row).getByRole('link', { name: /^Open: Airspeed/ }));
    expect(screen.queryByRole('table', { name: 'Verified timing, records' })).toBeNull();
    act(() => travel(0));
    expect(screen.getByRole('table', { name: 'Verified timing, records' })).toBeTruthy();
    expect(now.project).toBe(before);
    expect(now.dirty).toBe(false);
  });

  it('an accepted warning', () => {
    compare(acceptedOne(released()));
    expect(rowOf('Accepted warnings').textContent).toContain('(+1)');
    expect(open('Accepted warnings').textContent).toContain('Accepted');
  });

  it('a removed timing limit: the figure is better and says why', () => {
    compare(limitRemoved(released()));
    expect(rowOf('Verified timing').textContent).toContain('it would be 50% (1 of 2), not 100% (1 of 1)');
    expect(open('Verified timing').textContent).toContain('The 100 ms limit was removed.');
  });

  it('a record only in the baseline is shown from it, with no link', () => {
    const p = released();
    compare({ ...p, signals: p.signals.filter((s) => s.id !== CAS), messages: p.messages.map((m) => ({ ...m, signalIds: m.signalIds.filter((x) => x !== CAS) })) });
    const row = within(open('Signals')).getByRole('rowheader', { name: /Airspeed/ }).closest('tr')!;
    expect(row.textContent).toContain('In use');
    expect(row.textContent).toContain('Not in Working copy');
    expect(row.textContent).toContain('Only in 1.0');
    expect(within(row).queryByRole('link')).toBeNull();
    expect(now.dirty).toBe(false);
  });

  it('a baseline that did not keep its content says so, without numbers', () => {
    const p = released();
    compare({ ...p, baselines: p.baselines.map((b) => ({ ...b, snapshot: undefined })) });
    expect(screen.getByText('1.0 was recorded before baselines kept their content, so it cannot be compared.')).toBeTruthy();
    expect(screen.queryByRole('table', { name: /^Comparison/ })).toBeNull();
  });
});
