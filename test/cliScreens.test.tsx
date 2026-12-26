import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { run } from '../src/cli/run';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import { Changes } from '../src/webview/screens/Changes';
import { Code } from '../src/webview/screens/Code';
import { folderOf, scratch } from './cliFolder';

/* Issue #183: what the tool writes is what is on the screen, letter for letter. */

it('makes the headers that Code shows, drafts too', async () => {
  const out = scratch();
  await run(['generate', folderOf(sampleProject()), '--drafts', '--out', out]);
  render(<ProjectProvider initial={sampleProject()}><Code /></ProjectProvider>);
  for (const [bus, name] of [['CAN-A', 'icd_can_a'], ['A429-TX3', 'icd_a429_tx3'], ['ANA-SPL', 'icd_ana_spl']]) for (const [lang, end] of [['C', '.h'], ['C++', '.hpp']]) {
    fireEvent.click(screen.getByRole('button', { name: bus }));
    fireEvent.click(screen.getByRole('button', { name: lang }));
    expect(readFileSync(join(out, name + end), 'utf8'), name + end).toBe(screen.getByLabelText('Generated header').textContent);
  }
});

it('finds the changes that Changes shows', async () => {
  const { items } = JSON.parse((await run(['diff', folderOf(sampleProject()), '--json'])).stdout);
  render(<ProjectProvider initial={sampleProject()}><Changes /></ProjectProvider>);
  // The tool lists what is stored. The screen shows a retired signal and the one in its place as one item (#258).
  const retired = items.filter((i: { changes: { path: string[] }[] }) => i.changes.some((c) => c.path[0] === 'signals' && c.path[2] === 'retiredBy'));
  expect(retired).toHaveLength(1);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(new RegExp(`^Review ${items.length - retired.length} changed items, with \\d+ changes$`));
  for (const i of items) expect(screen.getAllByText(i.name).length).toBeGreaterThan(0);
});
