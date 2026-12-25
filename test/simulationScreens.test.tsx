import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { simulationFiles } from '../src/webview/lib/simulation/files';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Code } from '../src/webview/screens/Code';
import { complete, released } from './simulinkFixture';

let blobs: Blob[] = [];
beforeEach(() => {
  blobs = [];
  Object.assign(URL, { createObjectURL: (b: Blob) => { blobs.push(b); return 'blob:x'; }, revokeObjectURL: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
const open = (p: Project) => render(<ProjectProvider initial={p}><Code /></ProjectProvider>);
const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save simulation file' }));
const read = (b: Blob) => new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(b); });

it('Code saves the file for simulation of the working copy, a baseline, and one LRU', async () => {
  const { project, baseline } = released(complete());
  open(project);
  save();
  expect(await screen.findByText('icd-simulation.json handed to the browser.')).toBeTruthy();
  expect(await read(blobs[0])).toBe(simulationFiles(project)[0].make());
  choose('Simulation file from', baseline.label);
  choose('Simulation file for', 'FCC-A');
  save();
  expect(await screen.findByText('icd-simulation-lru-FCC-A.json handed to the browser.')).toBeTruthy();
  expect(JSON.parse(await read(blobs[1]))).toMatchObject({ source: { kind: 'baseline', checksum: baseline.checksum }, scope: { kind: 'lru' } });
});

it('makes nothing for simulation from a baseline that was altered', () => {
  const { project, baseline } = released(complete());
  open({ ...project, baselines: [{ ...baseline, snapshot: { ...baseline.snapshot!, mappings: [] } }] });
  choose('Simulation file from', baseline.label);
  expect(screen.getAllByText(/altered since release/).length).toBeGreaterThan(0);
  expect((screen.getByRole('button', { name: 'Save simulation file' }) as HTMLButtonElement).disabled).toBe(true);
});
