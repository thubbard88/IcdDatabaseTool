import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { href, navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';

/** One error must not take the whole workbench away. */

const proto = Element.prototype as { scrollIntoView?: unknown };
const had = proto.scrollIntoView;
beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); proto.scrollIntoView = had; });

let now: ReturnType<typeof useProject>;
function Probe() { now = useProject(); return null; }
function open(hash: string) {
  window.location.hash = hash;
  render(<ProjectProvider initial={sampleProject()}><Shell /><Probe /></ProjectProvider>);
}
const title = () => screen.getByRole('heading', { level: 1 }).textContent;

describe('accepting a warning in a browser where scrollIntoView returns a Promise (#272)', () => {
  beforeEach(() => { proto.scrollIntoView = () => Promise.resolve(); });
  const form = () => {
    open(href('checks'));
    fireEvent.click(screen.getByRole('button', { name: /^Warnings \d+/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept warning for RS422-M1' }));
  };
  it('leaves Checks in place after Cancel', () => {
    form();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(title()).toBe('Checks');
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('leaves Checks in place after Accept, and accepts it', () => {
    form();
    fireEvent.change(screen.getByLabelText('Reason for accepting RS422-M1'), { target: { value: 'Later' } });
    fireEvent.change(screen.getByLabelText('Accepted by'), { target: { value: 'me' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(title()).toBe('Checks');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(JSON.stringify(now.project)).toContain('"Later"');
  });
});

describe('a screen that fails', () => {
  it('says so, and leaves Save, the edits and the other screens', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    open(href('checks'));
    act(() => now.update((p) => ({ ...p, baselineLabel: 'edited' })));
    // Accepted warnings that cannot be read.
    let broken = true;
    const { dispositions } = now.project;
    act(() => now.update((p) => Object.defineProperty({ ...p }, 'dispositions', { configurable: true, enumerable: true, get() { if (broken) throw new Error('broken here'); return dispositions; } })));
    expect(screen.getByRole('alert').textContent).toMatch(/^This screen stopped.*broken here/);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(false);
    broken = false;
    act(() => navigate('signals'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(title()).toMatch(/Signal/);
    expect(now.project.baselineLabel).toBe('edited');
  });

  it('leaves the header and the save bar on Messages when the changes cannot be worked out', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    open(href('messages'));
    let broken = true;
    const { committed } = now.project;
    act(() => now.update((p) => Object.defineProperty({ ...p }, 'committed', { configurable: true, enumerable: true, get() { if (broken) throw new Error('broken here'); return committed; } })));
    expect(screen.getByRole('link', { name: 'Review changes' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Details/ }));
    expect(screen.getByText(/What is not committed could not be counted/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(false);
    broken = false;
  });
});
