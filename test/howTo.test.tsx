import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageHead } from '../src/webview/components/ui';
import { navigate } from '../src/webview/lib/router';
import { endVisit } from '../src/webview/lib/intros';

/** The link to a how-to page, where there is an extension host. Without one there is none: see intros.test.tsx. */

const post = vi.hoisted(() => {
  const post = vi.fn();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: post }));
  return post;
});
afterEach(() => { cleanup(); endVisit(); localStorage.clear(); post.mockClear(); });

describe('More about this screen', () => {
  it('ends with a link that asks for the page of the screen', () => {
    navigate('descriptions');
    render(<PageHead title="One" lede="What it is for. How it is used." />);
    fireEvent.click(screen.getByRole('button', { name: 'How to describe an LRU, step by step' }));
    expect(post).toHaveBeenCalledWith({ type: 'help', page: 'describe-an-lru.md' });
  });

  it('is there for an introduction of one sentence too, and beside one that is never folded', () => {
    navigate('checks');
    render(<PageHead title="Two" lede="One sentence." />);
    expect(screen.getByRole('button', { name: 'More about this screen' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'How to check timing and errors, step by step' })).toBeTruthy();
    cleanup();
    render(<PageHead title="Three" lede="Shown whole. Always." whole />);
    expect(screen.queryByRole('button', { name: 'More about this screen' })).toBeNull();
    expect(screen.getByRole('button', { name: 'How to check timing and errors, step by step' })).toBeTruthy();
  });
});
