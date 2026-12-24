import { fireEvent, screen, within } from '@testing-library/react';
import { ABOUT, GROUPS } from '../src/webview/lib/screens';

const nav = (name: string) => within(screen.getByRole('navigation', { name }));

/** Goes to a screen through the bar: its group first, unless that is open. */
export function openScreen(label: string): void {
  if (label === ABOUT.label) return void fireEvent.click(within(screen.getByRole('banner')).getByRole('link', { name: label }));
  const group = GROUPS.find((g) => g.screens.some((s) => s.label === label))!.label;
  if (nav('Groups of screens').getByRole('link', { name: group }).getAttribute('aria-current') !== 'true') fireEvent.click(nav('Groups of screens').getByRole('link', { name: group }));
  fireEvent.click(nav('Screens').getByRole('link', { name: label }));
}
