import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { planImport, type Choices } from '../src/webview/lib/dbc/import';
import { parseDbc } from '../src/webview/lib/dbc/parse';
import { dbcGuide } from '../src/webview/lib/dbc/session';
import { navigate } from '../src/webview/lib/router';
import { subscribersOf } from '../src/webview/lib/routing';
import { ProjectProvider } from '../src/webview/model/store';
import { canProject, CHOICES, dbcText } from './dbcFixture';

/* Issue 374: the receivers that a DBC file names are shown, confirmed, and explained where they cannot be made. */

const text = dbcText('classic.dbc');
const plan = (choices: Partial<Choices> = {}) => planImport(canProject(), 'BUS', parseDbc(text), { ...CHOICES, ...choices, answers: { ...choices.answers } });
const answers = (by: string) => Object.fromEntries(plan().conflicts.map((c) => [c.key, by]));
beforeEach(() => { dbcGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); dbcGuide.end(); vi.restoreAllMocks(); });

describe('the receivers of a DBC file', () => {
  const got = plan({ answers: answers('apart') });
  const made = got.receivers.filter((r) => r.state === 'add');

  it('are listed, and those that cannot be made say why', () => {
    expect(made.length).toBeGreaterThan(1);
    const no = got.receivers.filter((r) => r.state === 'no');
    expect(no.length).toBeGreaterThan(0);
    for (const r of no) expect(r.why).toBeTruthy();
    for (const r of made) expect(subscribersOf(got.project, got.project.messages.find((m) => m.name === r.message)!)).toContain(r.lru);
    // A cycle time is what is sent, and no requirement.
    expect(got.project.signals.filter((s) => s.rateHz !== undefined)).toEqual([]);
  });

  it('are left out where the person says so', () => {
    const one = made[0];
    const without = plan({ answers: answers('apart'), without: [one.key] });
    expect(without.receivers.find((r) => r.key === one.key)!.state).toBe('off');
    expect(subscribersOf(without.project, without.project.messages.find((m) => m.name === one.message)!)).not.toContain(one.lru);
  });

  it('are confirmed in the comparison', async () => {
    act(() => navigate('buses'));
    render(<ProjectProvider initial={canProject()}><Shell /></ProjectProvider>);
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    press('Import DBC');
    const bytes = new TextEncoder().encode(text);
    fireEvent.change(screen.getByLabelText('DBC file to import'), { target: { files: [Object.assign(new File([bytes], 'engine.dbc'), { arrayBuffer: () => Promise.resolve(bytes.buffer) })] } });
    await screen.findByText('engine.dbc');
    press('Continue');
    for (const select of screen.queryAllByRole('combobox', { name: /different named values/ })) fireEvent.change(select, { target: { value: 'apart' } });
    const table = () => screen.getByRole('table', { name: 'Receivers named by the file' });
    const box = within(table()).getAllByRole('checkbox')[0] as HTMLInputElement;
    expect(box.checked).toBe(true);
    const name = box.getAttribute('aria-label')!;
    fireEvent.click(box);
    expect((within(table()).getByRole('checkbox', { name }) as HTMLInputElement).checked).toBe(false);
    expect(within(table()).getByRole('checkbox', { name }).closest('tr')!.textContent).toContain('Not made a receiver');
    expect(within(table()).getAllByText('Cannot be a receiver').length).toBeGreaterThan(0);
  });
});
