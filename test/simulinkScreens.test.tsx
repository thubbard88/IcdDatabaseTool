import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ProjectProvider } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { Code } from '../src/webview/screens/Code';
import { complete, released } from './simulinkFixture';

const open = (p: Project) => { render(<ProjectProvider initial={p}><Code /></ProjectProvider>); fireEvent.click(screen.getByRole('button', { name: 'Show MATLAB files' })); };
const text = () => screen.getByLabelText('MATLAB file').textContent!;

it('Code shows the file of a bus or LRU, from the working copy or a baseline', () => {
  const { project, baseline } = released(complete());
  open(project);
  expect(text()).toContain('% WORKING COPY. This is not a release.');
  expect(screen.getByRole('button', { name: 'Save MATLAB file' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Made from'), { target: { value: baseline.label } });
  fireEvent.change(screen.getByLabelText('Bus or LRU'), { target: { value: 'simulink-lru:FCC-A' } });
  expect(screen.getByText('icd_lru_FCC_A.m')).toBeTruthy();
  expect(text()).toContain(baseline.checksum!);
  expect(text()).not.toContain('WORKING COPY');
});

it('says what is left out, and saves it as a draft only', async () => {
  open(sampleProject());
  const reasons = screen.getByText(/The file says so at the top/).closest('div')!;
  expect(within(reasons).getByRole('link', { name: 'AirData_Rates' })).toBeTruthy();
  expect(reasons.textContent).toContain('No field layout yet.');
  const made = vi.fn(() => 'blob:x');
  Object.assign(URL, { createObjectURL: made, revokeObjectURL: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  fireEvent.click(screen.getByRole('button', { name: 'Save incomplete draft' }));
  expect(await screen.findByText('icd_bus_CAN_A.m handed to the browser.')).toBeTruthy();
  expect(made).toHaveBeenCalledOnce();
  click.mockRestore();
});

it('makes nothing from a baseline that was altered', () => {
  const { project, baseline } = released(complete());
  open({ ...project, baselines: [{ ...baseline, snapshot: { ...baseline.snapshot!, mappings: [] } }] });
  fireEvent.change(screen.getByLabelText('Made from'), { target: { value: baseline.label } });
  expect(screen.getByText(/altered since release/)).toBeTruthy();
  expect(screen.queryByLabelText('MATLAB file')).toBeNull();
});
