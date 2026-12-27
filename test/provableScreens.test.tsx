import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/core/model/types';
import { withoutOrder } from '../src/core/provable';
import { setReleasePolicy } from '../src/core/releasePolicy';
import { designOf } from '../src/core/stored/migrate';
import { stored } from '../src/core/stored/names';
import { Shell } from '../src/webview/App';
import { AssessmentStep } from '../src/webview/components/prepareRelease/AssessmentStep';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import { fixture, withSignal } from './timingFixture';

/* Issue #403: where the policy blocks an estimate, the screens name what ends it and lead to that very field, or to the policy. */

const project = (protocol = 'CAN 2.0', policy = true): Project => {
  const p = withSignal(fixture(), { endToEndMs: 1000 });
  const q = { ...p, buses: p.buses.map((b) => ({ ...b, protocol: protocol === 'CAN 2.0' ? b.protocol : protocol })) };
  const own = policy ? setReleasePolicy(q, 'controlled') : q;
  return { ...own, committed: designOf(stored(own)) };
};
const page = () => document.body.textContent!;
const link = (name: string | RegExp) => screen.getByRole('link', { name });
const app = (p: Project) => render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); vi.spyOn(document, 'hasFocus').mockReturnValue(true); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a path within its limit by estimate only', () => {
  it('leads from what blocks the release to the frame ID that is missing', async () => {
    const p = project();
    const { unmount } = render(<ProjectProvider initial={p}><AssessmentStep base={p} against="" /></ProjectProvider>);
    const line = document.querySelector<HTMLElement>('[data-reason^="estimated:"]')!;
    expect(line.textContent).toContain('Enter the frame ID of frame R-CAS-F1');
    expect(within(line).queryByRole('link', { name: 'Open the release policy' })).toBeNull();
    const to = within(line).getByRole('link').getAttribute('href')!;
    unmount();
    app(p);
    await act(async () => { window.location.hash = to; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    expect(document.activeElement?.getAttribute('data-box')).toBe('address:R-CAS-F1');
  });
  it('says on Ethernet that nothing can be entered, and leads to the form of the policy, which is open then', async () => {
    const p = project('Ethernet');
    const { unmount } = render(<ProjectProvider initial={p}><AssessmentStep base={p} against="" /></ProjectProvider>);
    const line = document.querySelector<HTMLElement>('[data-reason^="estimated:"]')!;
    expect(line.textContent).toContain('cannot be recorded for Ethernet, so this stays an estimate whatever is entered. What is left is another connection');
    const to = within(line).getByRole('link', { name: 'Open the release policy' }).getAttribute('href')!;
    unmount();
    app(p);
    await act(async () => { window.location.hash = to; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    const form = screen.getByRole('form', { name: 'Choose a release policy' });
    expect(form.contains(document.activeElement)).toBe(true);
  });
  it('says the same on Timing, and names the policy only where that blocks the path', () => {
    const at = () => act(() => navigate('timing', 'ICD-SIG-0611', { tab: 'latency' }));
    at();
    const { unmount } = app(project('Ethernet'));
    expect(page()).toContain('cannot be recorded for Ethernet, so this stays an estimate whatever is entered. What is left is another connection');
    expect(link('Open the release policy').getAttribute('href')).toContain('policy');
    unmount();
    at();
    const none = app(project('Ethernet', false));
    expect(page()).toContain('so this stays an estimate whatever is entered.');
    expect(page()).not.toContain('Own rules');
    none.unmount();
    at();
    app(project());
    expect(page()).toContain('Enter the frame ID of frame R-CAS-F1 of AirData.');
    expect(link('Go to the field').getAttribute('href')).toContain('address');
  });
});

it('says before Controlled is used which buses have nothing to enter', () => {
  act(() => navigate('baselines'));
  app(project('CAN 2.0', false));
  fireEvent.click(screen.getByRole('button', { name: 'Choose a release policy' }));
  const said = screen.getByRole('radio', { name: /^Controlled/ }).closest('label')!.textContent!;
  for (const name of withoutOrder()) expect(said).toContain(name);
  expect(said).toContain('an estimate also when it is accepted');
  expect(said).toContain('Such a path needs another connection, or Own rules.');
});
