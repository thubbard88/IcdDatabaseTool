import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Vitest runs without globals here, so Testing Library does not unmount on its own.
afterEach(() => {
  cleanup();
  if (typeof window !== 'undefined') window.location.hash = '';
});
