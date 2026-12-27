import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { FLIGHT_SOFTWARE } from '../src/webview/lib/bindings/columns';
import { fillPlan, wordToAdd } from '../src/webview/lib/bindings/fillMany';
import { DEFAULT_PATTERN } from '../src/webview/lib/bindings/namePattern';
import { valueRows } from '../src/webview/lib/bindings/rows';
import { ProjectProvider } from '../src/webview/model/store';
import { Software } from '../src/webview/screens/Software';
import { airData } from './bindingsResolverFixture';

afterEach(cleanup);

/* FCC-A reads the same signals from two ADAHRS on one bus, so the usual pattern gives two paths one name (issue 370). */
it('finds the word that tells apart what two LRUs send', () => {
  const p = airData({ sources: 2 });
  const choices = { onlyOpen: true, oneName: false };
  expect(wordToAdd(p, FLIGHT_SOFTWARE, 'FCC-A', DEFAULT_PATTERN, choices)).toBe('{from}');
  expect(wordToAdd(p, FLIGHT_SOFTWARE, 'FCC-A', `${DEFAULT_PATTERN}_{from}`, choices)).toBeUndefined();
  expect(wordToAdd(airData({ sources: 1 }), FLIGHT_SOFTWARE, 'FCC-A', DEFAULT_PATTERN, choices)).toBeUndefined();
});

it('says beside Apply how many are not made, and mends it with one click', () => {
  const p = airData({ sources: 2 });
  const all = fillPlan(p, FLIGHT_SOFTWARE, 'FCC-A', { from: 'pattern', pattern: DEFAULT_PATTERN }, { onlyOpen: true, oneName: false }).rows.length;
  expect(valueRows(p, 'FCC-A').length).toBeGreaterThan(1);
  window.location.hash = '#/software/FCC-A';
  render(<ProjectProvider initial={p}><Software param="FCC-A" /></ProjectProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Fill many...' }));
  expect(screen.getByText(new RegExp(`^\\d+ of ${all} not made$`))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Add {from} to tell them apart' }));
  expect(screen.queryByText(/not made/)).toBeNull();
  expect(screen.getByRole('button', { name: `Apply ${all} variables` })).toBeTruthy();
});
