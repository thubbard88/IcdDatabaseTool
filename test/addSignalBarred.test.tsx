import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { checkMessage, newMessage } from '../src/webview/lib/addMessage';
import { newDraft } from '../src/webview/lib/addSignalReview';
import { checkRoutes } from '../src/webview/lib/addSignalRoutes';
import { endDraft } from '../src/webview/lib/addSignalSession';
import { editRecords } from '../src/core/editRecords';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import type { Frame, Project } from '../src/core/model/types';
import { aircraft, HEIGHT } from './expectedFixture';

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
  type('Name', 'Extra'); press('Float'); type(/^Lowest value/, '0'); type(/^Highest value/, '25'); type(/^Resolution/, '0.1'); type('Required rate, Hz', '10');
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
    expect(route.getByText(/READER cannot be a receiver of Sent\. No need of READER accepts/)).toBeTruthy();
    expect(screen.queryByText(/All compatible/)).toBeNull();
  });
  it('says nothing of it where the need takes what is sent', () => {
    toStep3(project(0.5));
    expect(screen.queryByText('Cannot be a receiver')).toBeNull();
  });
});

describe('who cannot be a receiver', () => {
  const two = (ids: string[], scale = 0.5): Frame => ({ ...frame(scale), signalIds: ids, layout: { ...frame(scale).layout!, fields: ids.map((signalId, i) => ({ ...frame(i ? 0.5 : scale).layout!.fields[0], tag: `H${i}`, start: 16 * i, signalId })) } });
  /** The reader expects a second number, which the sender does not send yet. */
  const lacking = (scale = 0.5) => {
    const { project: p } = aircraft({ sent: { frames: { CAN: [two(['S1'])] } }, accepts: [{ name: 'Expected', signalIds: ['S1', 'S3'], frames: { CAN: [{ ...two(['S1', 'S3'], scale), rateHz: 20 }] } }] });
    return editRecords(p, (d) => ({ design: { ...d, signals: [...d.signals, { ...HEIGHT, id: 'S3', name: '[Speed]' }], subscriptions: [] }, problems: [], notes: [] })).project;
  };
  const barredIn = (p: Project) => {
    const d = newDraft(p, p.messages[0].id);
    return checkRoutes(p, { ...d, signal: { ...d.signal, reuse: 'S3' }, message: { ...d.message, receivers: ['READER'] } }).routes.map((r) => r.barred);
  };
  it('is not told of one that lacks only the signal that is being added, and a rate that its frame can get', () => {
    expect(barredIn(lacking())).toEqual([undefined]);
  });
  it('is told where another signal of the message differs, which the new one does not mend', () => {
    expect(barredIn(lacking(0.125))).toEqual([expect.stringContaining('READER cannot be a receiver of Sent')]);
  });
  it('is told in Add message too', () => {
    const p = project(0.5);
    const draft = { ...newMessage(p, { publisher: 'SENDER' }), name: 'Other', subsystem: 'x', receivers: ['READER'] };
    expect(checkMessage(p, { ...draft, signals: ['S2'] }).routes.map((r) => r.barred)).toEqual([expect.stringContaining('READER cannot be a receiver of Other')]);
    expect(checkMessage(p, { ...draft, signals: ['S1'] }).routes.map((r) => r.barred)).toEqual([undefined]);
  });
});
