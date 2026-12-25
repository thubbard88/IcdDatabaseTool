// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addBinding, addConfiguration, addTarget } from '../src/webview/lib/bindings/edit';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { Software } from '../src/webview/screens/Software';
import { named } from '../src/storage/names';
import { valueOf } from '../src/webview/lib/bindings/bound';
import { valueRows } from '../src/webview/lib/bindings/rows';
import { lru, made, seeded } from './integrationFixture';

const n = seeded();
let now: Project;
function Spy() {
  now = useProject().project;
  return null;
}
beforeEach(() => { window.location.hash = ''; });
afterEach(cleanup);

/** The sample with every LRU real hardware and a recorder on, which reads one value inside hardware or from the wire. */
function recording(point: 'variable' | 'wire'): Project {
  const rec = made(addTarget(named(sampleProject()), { key: 'fti', name: 'FTI', kind: 'observer', names: 'target' }, n));
  const row = valueRows(rec.project, 'FCC-A').find((r) => r.signal.name === '[Calibrated Airspeed]')!;
  const bound = made(addBinding(rec.project, { target: rec.id, ...valueOf(rec.project, row), path: 'ADC_CAS', point, sample: 'update' }, n));
  return made(addConfiguration(bound.project, { name: 'Flight', default: 'hardware', lrus: { [lru(bound.project, bound.project.devices.findIndex((d) => d.id === 'EICAS'))]: 'off' }, observers: [rec.id] }, n)).project;
}
const open = (p: Project) => {
  render(<ProjectProvider initial={p}><Spy /><Software param="FCC-A" /></ProjectProvider>);
  fireEvent.change(screen.getByRole('combobox', { name: 'Configuration' }), { target: { value: p.configurations![0].id } });
};
const result = () => screen.getByRole('region', { name: 'Result' }).textContent!;
const cell = () => screen.getByLabelText(/^FTI for \[Calibrated Airspeed\] from ADC-1: /);

describe('a recorder on the page', () => {
  it('is ready and still says what is not recorded', () => {
    open(recording('variable'));
    expect(result()).toContain('Ready.');
    expect(result()).not.toContain('Not ready.');
    expect(result()).toContain('Not recorded: FCC-A, [Calibrated Airspeed] in FTI is read inside FCC-A, which is real hardware');
    expect(cell().getAttribute('aria-label')).toContain('cannot read inside hardware');
    act(() => cell().focus());
    expect(within(screen.getByRole('list', { name: /^What records/ })).getByText('Not recorded')).toBeTruthy();
  });

  it('shows a branch with source, conversion, rate and destination', () => {
    open(recording('wire'));
    act(() => cell().focus());
    const branch = screen.getByRole('list', { name: /^What records/ }).textContent!;
    expect(branch).toMatch(/Records · FTIADC_CASfrom the wire, .+as it is.*at each update/);
    expect(now.configurations![0].observers).toHaveLength(1);
  });
});
