import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { endDraft } from '../src/webview/lib/addSignalSession';
import { editRecords } from '../src/webview/lib/editRecords';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import type { Frame, Project } from '../src/webview/model/types';
import { aircraft } from './expectedFixture';

/* Step 3 of Add signal and its review say the same of who can be a receiver (issue 381, A9). */

const frame = (scale: number): Frame => ({
  id: '', address: '0x100', rateHz: 10, payloadBytes: 8,
  layout: {
    unit: 'bit', total: 64, perRow: 8, major: 8, reversed: true, origin: 0, byteOrder: 'little', bitNumbering: 'lsb0', colLeft: '', colRight: '', tickNote: '',
    fields: [{ tag: 'H', name: 'Height', start: 0, len: 16, color: '', detail: '', signalId: 'S1', code: { name: 'height', value: 'float', raw: 'u16', scale, offset: 0 } }],
  },
});
/** A sender and a reader that has no source yet. */
const project = (expected: number): Project => {
  const { project: p } = aircraft({ sent: { frames: { CAN: [frame(0.5)] } }, accepts: [{ name: 'Expected', frames: { CAN: [frame(expected)] } }] });
  return editRecords(p, (d) => ({ design: { ...d, subscriptions: [] }, problems: [], notes: [] })).project;
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => { endDraft(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); endDraft(); vi.restoreAllMocks(); });

const toStep3 = (p: Project) => {
  act(() => navigate('signals'));
  render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
  press('Add signal');
  type('Name', 'Extra'); type(/^Lowest value/, '0'); type(/^Highest value/, '25'); type(/^Resolution/, '0.1'); type('Required rate, Hz', '10');
  press('Continue');
  press('Use an existing message');
  type('Existing message', p.messages[0].id);
  fireEvent.click(screen.getByRole('checkbox', { name: /^READER/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /I have reviewed/ }));
  press('Continue');

  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Check the physical route');
};

describe('step 3 of Add signal', () => {
  it('says who cannot be a receiver, and why, and no longer that all is well', () => {
    toStep3(project(0.125));
    const route = within(screen.getByRole('region', { name: 'Route to READER' }));
    expect(route.getByText('Cannot be a receiver')).toBeTruthy();
    expect(route.getByText(/READER cannot be a receiver of Sent\. No input of READER accepts/)).toBeTruthy();
    expect(screen.queryByText(/All compatible/)).toBeNull();
  });
  it('says nothing of it where the need takes what is sent', () => {
    toStep3(project(0.5));
    expect(screen.queryByText('Cannot be a receiver')).toBeNull();
  });
});
