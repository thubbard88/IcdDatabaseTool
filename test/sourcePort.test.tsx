import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { puffin, withSecondAhrs } from './puffin';

/* Issue 385: what arrives at another port than the need names is said to do so, where it is chosen. */

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const change = (p: Project) => {
  act(() => navigate('devices', 'PFD-1', { show: 'receives' }));
  render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Change source of Attitude' }));
};

describe('Change source, with a sender at another port', () => {
  it('names the port in the list, and refuses it as Assign does', async () => {
    change(await withSecondAhrs());
    const option = [...(screen.getByRole('combobox', { name: 'Source for Attitude' }) as HTMLSelectElement).options].find((o) => o.textContent!.startsWith('AHRS-2'))!;
    expect(option.disabled).toBe(true);
    expect(option.textContent).toMatch(/would arrive at port A429-RX2, and port A429-RX3 of PFD-1 is wired to A429-AHRS-1$/);
  });

  it('names the port beside the closest sender as well', async () => {
    change(await withSecondAhrs(true));
    expect(screen.getByText(/^AHRS-2 sends AH4_ATTITUDE on A429-AHRS-2: .*difference/).textContent).toMatch(/It would arrive at port A429-RX2, and Attitude takes it at A429-RX3 only\.$/);
  });

  it('says nothing of a port where nothing is wrong with it', async () => {
    const p = await puffin();
    change(p);
    expect(screen.queryByText(/would arrive at/)).toBeNull();
  });
});
