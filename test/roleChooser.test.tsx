import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';

/* Issue #273. That nothing is cut off was measured in a browser, as there is no layout here. */
afterEach(() => { delete (Element.prototype as Partial<Element>).scrollIntoView; });

it('brings the whole cell into view when its roles are offered', () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const seen: [Element, unknown][] = [];
  Element.prototype.scrollIntoView = function (how) { seen.push([this, how]); };
  navigate('routing');
  render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  seen.length = 0;
  const cell = screen.getByRole('button', { name: /^FCC-A no role Crew_Alerts/ }).closest('td')!;
  fireEvent.click(cell);
  expect(screen.getByRole('group', { name: 'Role of FCC-A in Crew_Alerts' })).toBeTruthy();
  expect(seen.filter(([el]) => el === cell).at(-1)?.[1]).toEqual({ block: 'nearest', inline: 'nearest' });
});
