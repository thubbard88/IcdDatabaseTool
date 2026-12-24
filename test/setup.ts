import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Vitest runs without globals here, so Testing Library does not unmount on its own.
afterEach(() => {
  cleanup();
  if (typeof window !== 'undefined') window.location.hash = '';
});

// Numbers that are drawn at random count up from 100000 here, so that a test can name the one it gets.
vi.mock('../src/webview/lib/newNumbers', async (original) => {
  const m = await original<typeof import('../src/webview/lib/newNumbers')>();
  return { ...m, NUMBERS: m.numbers(() => 0) };
});
