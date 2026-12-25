import { fireEvent, screen, within } from '@testing-library/react';
import { ABOUT, GROUPS } from '../src/webview/lib/screens';

const nav = (name: string) => within(screen.getByRole('navigation', { name }));

/** Goes to a screen through the bar: its group first, unless that is open. No further when a question about a form comes up. */
export function openScreen(label: string): void {
  if (label === ABOUT.label) return void fireEvent.click(within(screen.getByRole('banner')).getByRole('link', { name: label }));
  const group = GROUPS.find((g) => [...g.screens, ...(g.parts ?? [])].some((s) => s.label === label))!.label;
  const groups = nav('Groups of screens');
  if (groups.getByRole('link', { name: group }).getAttribute('aria-current') !== 'true') {
    fireEvent.click(groups.getByRole('link', { name: group }));
    // The group opens the screen that was last open in it.
    if (screen.queryByRole('alertdialog') || nav('Screens').queryByRole('link', { name: label, current: 'page' })) return;
  }
  fireEvent.click(nav('Screens').getByRole('link', { name: label }));
}
