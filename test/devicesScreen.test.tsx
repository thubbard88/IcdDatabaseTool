import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ProjectProvider } from '../src/webview/model/store';
import { Devices } from '../src/webview/screens/Devices';

it('renders FCC-A ports, messages and status', () => {
  const { container } = render(<ProjectProvider><Devices param="FCC-A" /></ProjectProvider>);
  expect(screen.getByText('FCC-A · ports')).toBeTruthy();
  expect(container.textContent).toContain('2 discretes to FCC-B');
});
