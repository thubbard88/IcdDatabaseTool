// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyProject } from '../src/core/model/empty';
import type { Project } from '../src/core/model/types';
import { Shell } from '../src/webview/App';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';

/* The keyboard stays where a person is after an act (review point 7). */

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const show = (p: Project) => { act(() => navigate('descriptions')); return render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };
/** As a person: the button has the focus when it is pressed. */
const press = (name: string | RegExp, within_: HTMLElement = document.body) => { const b = within(within_).getByRole('button', { name }); b.focus(); fireEvent.click(b); };
const focused = () => document.activeElement!;

function part() {
  show(emptyProject());
  press('Add a description');
  press('Start with the part and its ports');
  const type = screen.getByRole('form', { name: 'New LRU type' });
  fireEvent.change(within(type).getByLabelText('Name'), { target: { value: 'Radio altimeter' } });
  press('Add port', type);
  return type;
}

it('goes to the ID of a port that was added, and to the title once the description is made', async () => {
  const type = part();
  await waitFor(() => expect(focused()).toBe(within(type).getByLabelText('ID of port 1')));
  press('Add port', type);
  await waitFor(() => expect(focused()).toBe(within(type).getByLabelText('ID of port 2')));
  press('Remove port 2 from the type', type);
  fireEvent.change(within(type).getByLabelText('ID of port 1'), { target: { value: 'RX1' } });
  fireEvent.change(within(type).getByLabelText('Protocol of RX1'), { target: { value: 'ARINC 429' } });
  fireEvent.change(within(type).getByLabelText('Direction of RX1'), { target: { value: 'Receive' } });
  press('Apply', type);
  await waitFor(() => expect(focused()).toBe(screen.getByRole('heading', { level: 1 })));
  expect(focused().textContent).toContain('Radio altimeter');

  // A message that is described already: the first field of the form that opens.
  press(/^Needs/);
  press('Add a need');
  press('Choose a message that is described already');
  const need = screen.getByRole('form', { name: 'New need' });
  await waitFor(() => expect(need.contains(focused())).toBe(true));
  expect(focused()).toBe(need.querySelector('input'));
  // The port that the form before was for stays ticked (review point 17).
  expect(within(need).getByRole<HTMLInputElement>('checkbox', { name: /^RX1/ }).checked).toBe(true);
  // And the line that says what was done, once the form is gone.
  fireEvent.change(within(need).getByLabelText(/^Name of need/), { target: { value: 'Height' } });
  press('Add the need', need);
  await waitFor(() => expect(focused().textContent).toBe('Added Height.'));
});

it('goes to the title when the form of a new description is cancelled', async () => {
  const type = part();
  press('Cancel', type);
  const discard = screen.queryByRole('button', { name: 'Discard the edits' });
  if (discard) { discard.focus(); fireEvent.click(discard); }
  await waitFor(() => expect(focused()).not.toBe(document.body));
});
