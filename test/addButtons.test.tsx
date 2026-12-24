import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { ask } from '../src/webview/lib/askedActions';
import type { ScreenId } from '../src/webview/lib/checks';
import { currentRoute, navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';

/* Issue #260: the same two buttons on every catalogue, and the labels say how they differ. */

const QUICK = 'Quick add: basics only';
const main = () => within(screen.getByRole('main'));
const open = (at: ScreenId) => { act(() => navigate(at)); render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>); };
beforeEach(() => { localStorage.clear(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { if (screen.queryByRole('button', { name: 'Cancel draft' })) fireEvent.click(screen.getByRole('button', { name: 'Cancel draft' })); vi.restoreAllMocks(); });

describe.each<[ScreenId, string, string]>([['signals', 'Add signal', 'Add a signal'], ['messages', 'Add message', 'Add a message'], ['devices', 'Add LRU', 'Add an LRU'], ['buses', 'Add bus', 'Add a bus or link']])('%s', (at, full, short) => {
  it('has one main button to add, and the short form beside it', () => {
    open(at);
    const adds = main().getAllByRole('button').filter((b) => /^(Add|New|Create|Quick add|Definition)\b/.test(b.textContent!) && b.closest('.page-head, .edit-bar-head'));
    expect(adds.map((b) => b.textContent)).toEqual([full, QUICK]);
    expect(adds.map((b) => b.classList.contains('primary'))).toEqual([true, false]);
    expect(adds.every((b) => b.title)).toBe(true);
  });
  it('opens the guided steps with one, and a form named as the button with the other', () => {
    open(at);
    fireEvent.click(main().getByRole('button', { name: QUICK }));
    expect(main().getByRole('button', { name: QUICK }).getAttribute('aria-expanded')).toBe('true');
    expect(main().getByRole('heading', { name: `${short}: basics only` })).toBeTruthy();
    expect(currentRoute().param).toBeUndefined();
    fireEvent.click(main().getByRole('button', { name: full }));
    expect(currentRoute().param).toMatch(/^add\b/);
  });
});

it.each([['signal', 'signals'], ['message', 'messages'], ['device', 'devices'], ['bus', 'buses']] as const)('Add %s in the side bar opens the guided steps, and Quick add the short form', async (kind, at) => {
  open('philosophy');
  const asked = async (action: 'add' | 'quick') => { act(() => ask({ action, kind }, sampleProject(), () => undefined)); await act(async () => { await new Promise((r) => setTimeout(r, 120)); }); };
  await asked('quick');
  expect(currentRoute()).toMatchObject({ screen: at, param: undefined });
  expect(main().getByRole('button', { name: QUICK }).getAttribute('aria-expanded')).toBe('true');
  await asked('add');
  expect(currentRoute().param).toMatch(/^add\b/);
});

it('keeps the lists of interfaces and LRU types apart from the add buttons, and shows whether they are open', () => {
  open('devices');
  const row = within(main().getByRole('group', { name: 'LRUs of one kind' }));
  expect(row.getAllByRole('button').map((b) => b.textContent)).toEqual(['Interfaces', 'LRU types', 'Combine LRUs']);
  for (const name of ['Interfaces', 'LRU types']) {
    const button = row.getByRole('button', { name });
    fireEvent.click(button);
    expect([button.className, button.getAttribute('aria-expanded')]).toEqual(['btn fold', 'true']);
  }
});
