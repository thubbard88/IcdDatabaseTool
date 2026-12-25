import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { copyOfFrame, copyOfWord } from '../src/webview/lib/descriptions/duplicate';
import { blocksOf, countOf, EVERYTHING, look, rowsOf, type Looking } from '../src/webview/lib/descriptions/find';
import { sentBy } from '../src/webview/lib/descriptions/packings';
import { releaseTogether } from '../src/webview/lib/instances/interfaceEdit';
import { editRecords } from '../src/webview/lib/editRecords';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { large, LARGE } from './largeDescriptionFixture';
import { ADAHRS, described } from './lruFirstFixture';

/* A description with hundreds of words: searched, filtered, folded, and a word or frame duplicated (#324). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const design = (p = store.project) => designOfStored(kept(p));
const show = (p: Project, type: string) => { act(() => navigate('descriptions', undefined, { type, tab: 'sends' })); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const form = () => screen.getByRole('form', { name: /^Add a (word|frame) on/ });
const box = (label: string | RegExp) => within(form()).getByLabelText(label) as HTMLInputElement;
const set = (label: string | RegExp, value: string) => fireEvent.change(box(label), { target: { value } });
const save = () => fireEvent.click(within(form()).getByRole('button', { name: /^Save (word|frame)$/ }));
const alerts = () => within(form()).queryAllByRole('alert').map((x) => x.textContent);
const search = () => screen.getByRole('searchbox', { name: 'Search' }) as HTMLInputElement;
const find = (text: string) => fireEvent.change(search(), { target: { value: text } });
const rows = () => document.querySelectorAll('tr[data-row]').length;
const said = () => screen.getByText(/^(Showing \d+ of )?\d+ (words|frames|words and frames)\./).textContent;
const port = (id: string) => within(screen.getByRole('region', { name: `Port ${id}` }));

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const blocks = (p: Project) => {
  const d = design(p);
  const type = d.deviceTypes!.find((t) => t.id === LARGE)!;
  return blocksOf(p, type.ports, sentBy(p, d, d.interfaces[0].revisions[0], type));
};
const looking = (x: Partial<Looking>): Looking => ({ ...EVERYTHING, ...x });

describe('finding one word among 300', () => {
  const p = large();

  it('answers by label, frame ID, signal and signal ID, and by each filter', () => {
    const all = blocks(p);
    const n = (x: Partial<Looking>) => countOf(look(all, looking(x)));
    expect(countOf(all)).toBe(302);
    expect(n({ search: 'label 001' })).toBe(2);
    expect(n({ search: '0x181' })).toBe(1);
    expect(n({ search: '0001' })).toBe(2);
    expect(n({ search: 'sensor 7 of group 12' })).toBe(1);
    expect(n({ search: 'ICD-SIG-0038' })).toBe(1);
    expect(n({ incomplete: true })).toBe(2);
    expect(rowsOf(look(all, looking({ incomplete: true }))).map((r) => r.signalIds[0]).sort()).toEqual(['ICD-SIG-0038', 'ICD-SIG-0202']);
    expect(n({ protocol: 'CAN' })).toBe(2);
    expect(n({ protocol: 'ARINC 429' })).toBe(300);
    expect(n({ direction: 'Bidirectional' })).toBe(2);
    expect(n({ direction: 'Transmit', incomplete: true, search: 'group 3' })).toBe(1);
  });

  // The limit that `scripts/benchmark.limits.json` gives the quickest thing it times on a whole project of this kind.
  it('answers without a pause that the benchmark would flag', () => {
    const t0 = performance.now();
    const all = blocks(p);
    for (const search of ['s', 'se', 'sensor 7', 'sensor 7 of group 12', '']) look(all, looking({ search, incomplete: !search }));
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it('says how much is shown, and keeps the focus, the place on the page and an open form', () => {
    show(p, LARGE);
    expect(said()).toBe('302 words and frames.');
    press('Add word on A429-TX1');
    set('Label, octal', '377');
    search().focus();
    vi.mocked(window.scrollTo).mockClear();
    find('group 12');
    expect(said()).toBe('Showing 10 of 302 words and frames. The search and filters hide the others.');
    expect(rows()).toBe(10);
    expect(screen.queryByRole('region', { name: 'Port A429-TX2' })).toBeNull();
    expect(screen.getByText(/Showing 10 of 302 signals/)).toBeTruthy();
    expect(document.activeElement).toBe(search());
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(box('Label, octal').value).toBe('377');
    press('Show all');
    expect(rows()).toBe(302);
  });

  it('folds by port and by word, and keeps both and the search in the view', () => {
    const before = JSON.stringify(p);
    const first = show(p, LARGE);
    press('Contents of port A429-TX1');
    expect(port('A429-TX1').getByText(/150 words folded/)).toBeTruthy();
    expect(rows()).toBe(152);
    fireEvent.click(port('A429-TX2').getByRole('button', { name: 'Details of label 001' }));
    expect(port('A429-TX2').getByRole('button', { name: 'Details of label 001' }).getAttribute('aria-expanded')).toBe('false');
    find('group 1');
    act(() => navigate('signals'));
    first.rerender(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
    act(() => navigate('descriptions', undefined, { type: LARGE, tab: 'sends' }));
    expect(search().value).toBe('group 1');
    expect(port('A429-TX1').getByRole('button', { name: 'Contents of port A429-TX1' }).getAttribute('aria-expanded')).toBe('false');
    press('Expand all');
    expect(screen.queryByText('Folded')).toBeNull();
    expect(JSON.stringify(store.project)).toBe(before);
  });

  it('says that a word which was added is hidden by the search, and shows it', async () => {
    show(p, LARGE);
    find('group 12');
    press('Show all');
    find('label 001');
    press('Add word on A429-TX1');
    set('Label, octal', '377'); set('Rate (Hz)', '10'); set('Name of the new signal', 'Spare'); set('Minimum', '0'); set('Maximum', '1'); set('First data bit', '11'); set('Scale, per count', '0.5');
    set('Message it belongs to', within(form()).getByRole('option', { name: 'Group_0' }).getAttribute('value')!);
    save();
    expect(screen.getByText('Label 377 is not shown: the search or a filter hides it.')).toBeTruthy();
    vi.useFakeTimers();
    press('Show the word');
    act(() => vi.runAllTimers());
    vi.useRealTimers();
    expect((document.activeElement as HTMLElement).textContent).toContain('[Spare]');
    expect(screen.queryByText(/is not shown/)).toBeNull();
  });
});

/** Every ID of a design, to see that none is taken twice or again. */
const ids = (d: ReturnType<typeof design>) => [
  ...d.signals.map((s) => s.id),
  ...d.definitions.flatMap((x) => x.revisions.flatMap((r) => r.encodings.flatMap((e) => [e.id, ...e.frames.map((f) => f.id)]))),
];

describe('duplicating', () => {
  it('opens the form of a word without its label or a name, refuses both as they are taken, and one Undo takes the copy back', () => {
    show(large(2), LARGE);
    const before = design();
    fireEvent.click(port('A429-TX1').getByRole('button', { name: 'Duplicate label 001' }));
    expect(screen.getByText(/A copy of label 001\. Give it its own label\./)).toBeTruthy();
    expect([box('Label, octal').value, box('Name of the new signal').value]).toEqual(['', '']);
    expect([box('Rate (Hz)').value, box('First data bit').value, box('Scale, per count').value, box('Minimum').value, box('Maximum').value]).toEqual(['20', '11', '0.5', '0', '500']);
    save();
    expect(alerts().join(' ')).toMatch(/label/i);
    set('Label, octal', '001'); set('Name of the new signal', 'Sensor 0 of group 0');
    save();
    expect(alerts().join(' ')).toContain('already exists');
    set('Name of the new signal', 'Spare');
    save();
    expect(alerts().join(' ')).toContain('word of its own');
    expect(design()).toEqual(before);
    set('Label, octal', '013');
    save();
    const after = design();
    expect(ids(after)).toHaveLength(new Set(ids(after)).size);
    expect(ids(after).length).toBe(ids(before).length + 2);
    expect(after.signals.filter((s) => s.name === '[Spare]')).toHaveLength(1);
    const labels = rowsOf(blocks(store.project)).filter((r) => r.port === 'A429-TX1').map((r) => r.frame.label);
    expect(labels).toHaveLength(new Set(labels).size);
    act(() => store.undo());
    expect(design()).toEqual(before);
  });

  it('opens the form of a CAN frame with its signals, each to be named or an existing one chosen', () => {
    show(described(), ADAHRS);
    const before = design();
    fireEvent.click(port('CAN1').getAllByRole('button', { name: /^Duplicate (0x|Frame|frame)/i })[0]);
    expect(box('Frame ID').value).toBe('');
    const names = within(form()).getAllByLabelText('Name of the new signal') as HTMLInputElement[];
    expect(names.map((x) => x.value)).toEqual(names.map(() => ''));
    expect(names.length).toBeGreaterThan(1);
    save();
    expect(design()).toEqual(before);
    expect(alerts().join(' ')).toContain('No frame ID has been chosen.');
    expect(alerts().join(' ')).not.toContain('in this frame already');
  });

  it('duplicates one signal of a word that several share, and says why the word cannot be duplicated as a whole', () => {
    show(described(), ADAHRS);
    const tx = port('A429-TX1');
    const whole = tx.getByRole('button', { name: 'Duplicate label 270' }) as HTMLButtonElement;
    expect(whole.disabled).toBe(true);
    expect(document.getElementById(whole.getAttribute('aria-describedby')!)!.textContent).toBe('It has 2 signals, and a word is entered with one. Duplicate each signal.');
    fireEvent.click(tx.getByRole('button', { name: 'Duplicate [Air Data Valid] of label 270' }));
    expect([box('Label, octal').value, box('Name of the new signal').value, box(/^SDI/).value]).toEqual(['', '', '']);
    expect(box('Type').value).toBe('bool');
    set('Label, octal', '277'); set('Name of the new signal', 'Spare flag');
    save();
    // Saved: the form is gone, and the flag has its own signal in its own word.
    expect(screen.queryByRole('form', { name: /^Add a word/ })).toBeNull();
    expect(design().signals.filter((x) => x.name === '[Spare flag]')).toHaveLength(1);
    expect(ids(design())).toHaveLength(new Set(ids(design())).size);
  });

  it('says why a word with an offset cannot be copied', () => {
    show(described(), ADAHRS);
    press('Duplicate label 203');
    expect(screen.getByRole('alert').textContent).toBe('label 203 cannot be duplicated. Its value has an offset, which the form of a word has no box for.');
    expect(screen.queryByRole('form', { name: /^Add a word/ })).toBeNull();
  });

  it('carries no ID, label or name in what it copies from any word or frame', () => {
    const p = described();
    const d = design(p);
    const type = d.deviceTypes!.find((t) => t.id === ADAHRS)!;
    for (const b of blocksOf(p, type.ports, sentBy(p, d, d.interfaces[0].revisions[0], type))) {
      for (const r of b.packings.flatMap((x) => x.rows)) {
        const made = b.port!.protocol === 'CAN' ? copyOfFrame(p, b.port!, r.frame, r.signalIds) : copyOfWord(p, b.port!, r.frame, r.signalIds[0], true);
        if ('why' in made) continue;
        const text = JSON.stringify(made.draft);
        expect(text).not.toMatch(/ICD-|"label"|"address"/);
        for (const s of p.signals) expect(text).not.toContain(s.name.slice(1, -1));
      }
    }
  });

  it('is not offered for a released revision, with the reason', () => {
    const made = editRecords(described(), (d) => releaseTogether(d, d.interfaces[0].revisions[0].id, 'A. Person', '2026-01-01'));
    expect(made.result.problems).toEqual([]);
    show(made.project, ADAHRS);
    for (const b of screen.getAllByRole('button', { name: /^Duplicate / }) as HTMLButtonElement[]) {
      expect(b.disabled).toBe(true);
      expect(document.getElementById(b.getAttribute('aria-describedby')!)!.textContent).toContain('is released and cannot be changed');
    }
  });
});
