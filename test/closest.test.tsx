import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { closestTo } from '../src/core/closest';
import { editRecords } from '../src/core/editRecords';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import type { Frame } from '../src/core/model/types';
import { aircraft } from './expectedFixture';

/* A need that no sender fits names the closest one, and what differs (issue 381, A8). */

const frame = (scale: number, signalId = 'S1'): Frame => ({
  id: '', address: '0x100', rateHz: 10, payloadBytes: 8,
  layout: {
    unit: 'bit', total: 64, perRow: 8, major: 8, reversed: true, origin: 0, byteOrder: 'little', bitNumbering: 'lsb0', colLeft: '', colRight: '', tickNote: '',
    fields: [{ tag: 'H', name: 'Height', start: 0, len: 16, color: '', detail: '', signalId, code: { name: 'height', value: 'float', raw: 'u16', scale, offset: 0 } }],
  },
});
const make = (expected: number, signal = 'S1') => {
  const { project, input } = aircraft({ sent: { frames: { CAN: [frame(0.5)] } }, accepts: [{ name: 'Expected', signalIds: [signal], frames: { CAN: [frame(expected, signal)] } }] });
  return { p: editRecords(project, (d) => ({ design: { ...d, subscriptions: [] }, problems: [], notes: [] })).project, input };
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const assign = (p: ReturnType<typeof make>['p'], show: 'receives' | null = 'receives') => {
  act(() => navigate('devices', 'READER', show ? { show } : undefined));
  render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
  press('Assign Need');
};

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Assign, where no LRU fits', () => {
  it('names the closest sender and the kind of difference, and opens the table', () => {
    assign(make(0.125).p);
    expect(screen.getByText(/No LRU sends what Need accepts/)).toBeTruthy();
    expect(screen.getByText(/^SENDER sends Sent on CAN-X: 1 difference \(Scale.*\)\.$/)).toBeTruthy();
    press(/^Show differences: .*Sent$/);
    const table = screen.getByRole('table', { name: /Sent from SENDER for Need: sent and expected/ });
    expect(within(table).getByText('Mismatch')).toBeTruthy();
    expect(table.textContent).toContain('0.125');
    // The check is as strict as it was: nothing to choose.
    expect(screen.queryByRole('combobox', { name: 'Source for Need' })).toBeNull();
    press(/^Hide differences/);
    expect(screen.queryByRole('table', { name: /sent and expected/ })).toBeNull();
  });
  it('has the keyboard on the button of the need again, back from the sender (review 2, point 7)', () => {
    // As when the LRU is opened from the list, where no link asks for a part of the page.
    assign(make(0.125).p, null);
    press(/^Show differences: .*Sent$/);
    const link = screen.getByRole('link', { name: /^Open the sender/ });
    act(() => link.focus());
    fireEvent.click(link);
    press(/^Back to .* › Receives$/);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Assign Need' }));
  });
  it('says so where nobody sends any of its signals', () => {
    const { p, input } = make(0.5, 'S2');
    expect(closestTo(p, 'READER', input)).toEqual([]);
    assign(p);
    expect(screen.getByText('No LRU sends any signal of what it accepts.')).toBeTruthy();
  });
});
