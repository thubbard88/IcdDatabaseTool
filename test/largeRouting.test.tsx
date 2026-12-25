import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { deviceById, devicesWith, messageById, realizationsOf } from '../src/webview/lib/lookup';
import { setPanel } from '../src/webview/lib/panel';
import { navigate, type Target } from '../src/webview/lib/router';
import { roleOf } from '../src/webview/lib/routing';
import { arrangeMessages, isLarge, matrixRows, pieces, recordAt } from '../src/webview/lib/routingMatrix';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { stated } from './sentFixture';
import { manyDevices } from './largeProject';

const big = manyDevices();
let store: ReturnType<typeof useProject>;
const Peek = () => { store = useProject(); return null; };
const open = (p: Project, param?: string, target?: Target) => {
  act(() => navigate('routing', param, target));
  return render(<ProjectProvider initial={p}><Peek /><Shell /></ProjectProvider>);
};
const grid = () => screen.getByRole('grid', { name: 'Who sends and who receives' });
const button = (name: string | RegExp) => within(grid()).getByRole('button', { name });
const key = (k: string, more = {}) => fireEvent.keyDown(document.activeElement!, { key: k, ...more });
const focused = () => document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.textContent;
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => { window.scrollTo = () => {}; setPanel({ collapsed: false }); });
afterEach(cleanup);

describe('lookups', () => {
  const p = sampleProject();
  it('give what a search through the lists gives, in project order', () => {
    for (const m of p.messages) {
      expect(messageById(p, m.id)).toBe(m);
      expect(realizationsOf(p, m.id, true)).toEqual(p.realizations.filter((r) => r.messageId === m.id));
      expect(realizationsOf(p, m.id)).toEqual(p.realizations.filter((r) => r.messageId === m.id && !r.example));
      for (const role of ['P', 'S'] as const) expect(devicesWith(p, m.id, role)).toEqual(p.devices.filter((d) => roleOf(p, m.id, d.id) === role));
    }
    expect(deviceById(p, 'NOBODY')).toBeUndefined();
  });
  it('take the first of two records with one ID, and list an LRU that is there twice twice', () => {
    const [adc] = p.devices;
    const twice = { ...p, devices: [...p.devices, { ...adc, title: 'Again' }] };
    expect(deviceById(twice, adc.id)).toBe(adc);
    expect(devicesWith(twice, 'ICD-MSG-0142', 'P').map((d) => d.title)).toEqual([adc.title, 'Again']);
  });
  it('follow an edit', () => {
    expect(realizationsOf({ ...p, realizations: [] }, 'ICD-MSG-0142')).toEqual([]);
    expect(devicesWith({ ...p, roles: {} }, 'ICD-MSG-0142', 'P')).toEqual([]);
  });
});

describe('the part that is drawn', () => {
  it('leaves gaps for the rest and keeps the record in use', () => {
    expect(pieces(10, 3, 4, 3)).toEqual([{ from: 0, to: 3 }, { at: 3 }, { at: 4 }, { from: 5, to: 10 }]);
    expect(pieces(10, -2, 1, 8)).toEqual([{ at: 0 }, { at: 1 }, { from: 2, to: 8 }, { at: 8 }, { from: 9, to: 10 }]);
    expect(pieces(10, 5, 20, 0)).toEqual([{ at: 0 }, { from: 1, to: 5 }, ...[5, 6, 7, 8, 9].map((at) => ({ at }))]);
    expect(pieces(0, 0, 5, -1)).toEqual([]);
  });
  it('is found from the distance scrolled', () => {
    const starts = [0, 34, 134, 234];
    expect([0, 33, 34, 133, 134, 999].map((x) => recordAt(starts, x))).toEqual([0, 0, 1, 1, 2, 2]);
    expect(recordAt([0], 50)).toBe(0);
  });
  it('is everything in a small project', () => {
    const p = sampleProject();
    expect(isLarge(p)).toBe(false);
    open(p);
    expect(within(grid()).getAllByRole('button')).toHaveLength(p.messages.length * p.devices.length);
  });
});

describe('the matrix of a large project', () => {
  it('draws a small part and says how large the whole is', () => {
    open(big);
    expect(within(grid()).getAllByRole('button').length).toBeLessThan(400);
    expect(grid().getAttribute('aria-rowcount')).toBe('1501');
    expect(grid().getAttribute('aria-colcount')).toBe('401');
    const cell = button('ADC-1 publishes Message_1 on CAN-1').closest('td')!;
    expect([cell.getAttribute('aria-colindex'), cell.parentElement!.getAttribute('aria-rowindex')]).toEqual(['2', '2']);
    expect(within(grid()).getAllByRole('button').filter((b) => b.tabIndex === 0).map((b) => b.getAttribute('aria-label'))).toEqual(['ADC-1 publishes Message_1 on CAN-1']);
  });

  it('moves with the keys, also to cells that were not drawn', () => {
    open(big);
    act(() => button(/^ADC-1 publishes Message_1 /).focus());
    key('ArrowRight'); key('ArrowDown');
    expect(focused()).toMatch(/^FCC-1 publishes Message_2 /);
    key('End', { ctrlKey: true });
    expect(focused()).toBe('PDU-80 no role Message_1500');
    key('Home');
    expect(focused()).toBe('Message_1500');
    key('Home', { ctrlKey: true });
    key('ArrowUp'); key('ArrowRight');
    expect(focused()).toBe('ADC-1');
    expect(document.activeElement!.closest('[aria-rowindex]')!.getAttribute('aria-rowindex')).toBe('1');
    key('PageDown');
    expect(focused()).toMatch(/ADC-1 no role Message_(1[0-9]|2[0-9])$/);
  });

  it('keeps the focus on a cell that is scrolled out of view', () => {
    open(big);
    const cell = button(/^ADC-1 publishes Message_1 /);
    act(() => cell.focus());
    const box = grid().parentElement!;
    box.scrollTop = 900 * 36;
    fireEvent.scroll(box);
    expect(button(/^ADC-1 no role Message_901$/)).toBeTruthy();
    expect(document.activeElement).toBe(cell);
    expect(document.contains(cell)).toBe(true);
  });

  it('changes a role and keeps the focus there', () => {
    // ACE-1 is wired to the bus of the message too, as a receiver is made only where it arrives (#311).
    const q = stated(big, 'ICD-MSG-0001');
    open({ ...q, devices: q.devices.map((d) => (d.id === 'ACE-1' ? { ...d, ports: [...d.ports, { name: 'EXTRA', bus: 'CAN-1' }] } : d)) });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(button('ACE-1 no role Message_1'));
    fireEvent.click(button('Receive'));
    expect(store.project.roles['ICD-MSG-0001']['ACE-1']).toBe('S');
    expect(focused()).toMatch(/^ACE-1 receives Message_1 on CAN-1/);
  });

  it('opens a link on the cell, whatever is filtered', () => {
    const [receiver] = devicesWith(big, 'ICD-MSG-0903', 'S').map((d) => d.id);
    open(big);
    type('Search messages', 'message_12');
    type('Search LRUs', 'zzz');
    act(() => navigate('routing', 'ICD-MSG-0903', { receiver }));
    expect(screen.getByRole('region', { name: `Message_903 at ${receiver}` })).toBeTruthy();
    expect(focused()).toMatch(new RegExp(`^${receiver} receives Message_903 on `));
    fireEvent.click(screen.getByRole('button', { name: 'Collapse properties' }));
    expect(focused()).toMatch(new RegExp(`^${receiver} receives Message_903 on `));
  });

  it('brings the row of a linked message into view without taking the focus', () => {
    open(big, 'ICD-MSG-0903');
    expect(within(grid()).getByRole('link', { name: 'Message_903' }).closest('tr')!.className).toBe('selected');
    expect(grid().parentElement!.scrollTop).toBeGreaterThan(900 * 36);
    expect(document.activeElement).toBe(document.body);
  });

  it('narrows both sides and counts what is left', async () => {
    open(big);
    type('Search messages', 'message_1499');
    expect(await screen.findByText('1 of 1500 messages, 400 LRUs.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Only LRUs with a role in these messages'));
    const used = Object.values(big.roles['ICD-MSG-1499']).length;
    expect(await screen.findByText(`1 of 1500 messages, ${used} of 400 LRUs.`)).toBeTruthy();
    expect([grid().getAttribute('aria-rowcount'), grid().getAttribute('aria-colcount')]).toEqual(['2', String(used + 1)]);
    type('Search LRUs', 'zzz');
    await waitFor(() => expect(grid().getAttribute('aria-colcount')).toBe('1'));
    type('Search messages', 'zzz');
    expect(await screen.findByText('No messages match the filter.')).toBeTruthy();
  });

  it('groups by subsystem, counts the headings as rows and passes over them with the keys', () => {
    const groups = arrangeMessages(matrixRows(big), '', 'subsystem');
    expect(groups.flatMap((g) => g.rows)).toHaveLength(1500);
    open(big);
    fireEvent.change(screen.getByLabelText('Group by'), { target: { value: 'subsystem' } });
    expect(grid().getAttribute('aria-rowcount')).toBe(String(1501 + groups.length));
    expect(screen.getByText(`${groups[0].title} · ${groups[0].rows.length}`)).toBeTruthy();
    act(() => within(grid()).getByRole('link', { name: groups[0].rows[0].name }).focus());
    key('ArrowUp');
    expect(focused()).toBe('Logical message');
    key('ArrowDown');
    expect(focused()).toBe(groups[0].rows[0].name);
  });
});
