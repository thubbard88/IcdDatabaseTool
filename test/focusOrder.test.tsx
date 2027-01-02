import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { rateGuide } from '../src/webview/lib/changeRateSession';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';

/* Issue #142: what Tab goes through. What is on the page in the order of the page, with a name, and in sight. */

const at = (hash: string) => { act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); }); return render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>); };
const stops = (root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex]')].filter((e) => e.tabIndex >= 0 && !(e as HTMLButtonElement).disabled && !e.closest('[hidden], [inert]'));
const nameOf = (e: HTMLElement) => (e.getAttribute('aria-label') ?? (e.hasAttribute('aria-labelledby') ? document.getElementById(e.getAttribute('aria-labelledby')!)?.textContent : undefined)
  ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.title ?? '').trim() || (e.textContent ?? '').trim() || e.title;

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); rateGuide.end(); vi.restoreAllMocks(); });

const PAGES = ['philosophy', 'signals', 'signals/ICD-SIG-0611', 'signals?signal=ICD-SIG-0611', 'messages/ICD-MSG-0142', 'devices', 'devices/ADC-1', 'devices?device=ADC-1', 'buses/CAN-A', 'discretes', 'connectors', 'topology',
  'routing', 'routing/ICD-MSG-0142?receiver=FCC-A', 'timing/ICD-SIG-0611', 'software', 'requirements', 'blocks', 'code', 'health', 'health/latency?verdict=Failed', 'checks', 'changes', 'baselines'];

describe('Tab', () => {
  it.each(PAGES)('has a named place for every stop, none out of the order of the page and none that cannot be seen: %s', (hash) => {
    at(`#/${hash}`);
    const all = stops();
    expect(all.length).toBeGreaterThan(20);
    expect(all.filter((e) => e.tabIndex > 0)).toEqual([]);
    expect(all.filter((e) => !nameOf(e)).map((e) => e.outerHTML.slice(0, 160))).toEqual([]);
    expect(all.filter((e) => e.closest('.sr-only, [aria-hidden="true"]')).map((e) => e.outerHTML.slice(0, 160))).toEqual([]);
  });

  it('goes through a step of a workflow from its fields to Back, Cancel and Continue, and the next step begins at its heading', async () => {
    at('#/timing/ICD-SIG-0611');
    fireEvent.click(screen.getByRole('button', { name: 'Change rate step by step' }));
    const names = stops(document.querySelector('main')!).map(nameOf);
    expect(names.indexOf('Rate, Hz')).toBeGreaterThan(-1);
    expect(names.slice(-2)).toEqual(['Discard draft', 'Continue']);
    fireEvent.change(screen.getByLabelText('Rate, Hz'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })));
    expect(stops(document.querySelector('main')!).map(nameOf).slice(-3)).toEqual(['Back', 'Discard draft', 'Continue']);
  });
});
