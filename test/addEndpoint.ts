import { fireEvent, screen } from '@testing-library/react';
import type { How } from '../src/webview/lib/bindings/endpoints';

/** Adds one endpoint of a name of one's own through the form "Add software endpoints", as a person does. */
export function addEndpoint(name: string, key: string, how: How = 'lru'): void {
  if (!screen.queryByRole('region', { name: 'Add software endpoints' })) fireEvent.click(screen.getByRole('button', { name: '+ Add endpoint…' }));
  fireEvent.change(screen.getByLabelText('Or a name of your own'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Put on the list' }));
  fireEvent.change(screen.getByLabelText('Key of new endpoint 1'), { target: { value: key } });
  fireEvent.change(screen.getByLabelText('How new endpoint 1 runs'), { target: { value: how } });
  fireEvent.click(screen.getByRole('button', { name: /^Add 1 endpoint/ }));
}
