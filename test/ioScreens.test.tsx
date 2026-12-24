import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

afterEach(cleanup);
let project: Project;
let edits = 0;
function Watch() { const s = useProject(); project = s.project; edits = s.edits; return null; }
const open = (hash: string, p = sampleProject()) => { window.location.hash = hash; return render(<ProjectProvider initial={p}><Watch /><Shell /></ProjectProvider>); };
const tabs = () => within(screen.getByRole('navigation', { name: 'Discretes and analog' }));
const button = (name: string) => screen.getByRole('button', { name });

describe('Discretes and Analog I/O', () => {
  it('lead to each other, each with how much it holds', () => {
    open('#/discretes');
    expect(tabs().getByRole('link', { name: 'Discretes (2)' }).getAttribute('aria-current')).toBe('page');
    // The old Analog section is gone: analog signals are added in one place.
    expect(screen.queryByRole('button', { name: /analog/i })).toBeNull();
    fireEvent.click(tabs().getByRole('link', { name: 'Analog I/O (2)' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Analog I/O' })).toBeTruthy();
    expect(button('Add analog link')).toBeTruthy();
    fireEvent.click(tabs().getByRole('link', { name: 'Discretes (2)' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Discretes' })).toBeTruthy();
  });

  it('both lead to Topology and to the devices at the ends', () => {
    open('#/discretes/DISC-J4');
    expect(screen.getByRole('link', { name: 'Show DISC-J4 on Topology' }).getAttribute('href')).toBe('#/topology/DISC-J4');
    expect(within(screen.getByRole('heading', { name: 'Source · FCC-A' })).getByRole('link').getAttribute('href')).toBe('#/devices/FCC-A');
    cleanup();
    open('#/analog/ANA-SPL');
    expect(screen.getByRole('link', { name: 'Show ANA-SPL on Topology' }).getAttribute('href')).toBe('#/topology/ANA-SPL');
  });

  it('both say that what a link names is not there, and open nothing in its place', () => {
    open('#/discretes/ICD-DSC-0999');
    expect(screen.getByRole('alert').textContent).toMatch(/^ICD-DSC-0999 is not a discrete/);
    expect(screen.queryByRole('heading', { name: /what the receiver reads/ })).toBeNull();
    fireEvent.click(button('[Channel A Healthy]'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { name: /what the receiver reads/ })).toBeTruthy();
    cleanup();
    open('#/analog/ICD-PHY-0999-A1');
    expect(screen.getByRole('alert').textContent).toMatch(/Nothing was opened in its place/);
  });

  it('both ask before deleting, in one edit that Undo takes back', () => {
    const p = sampleProject();
    open('#/analog/ANA-SPL', p);
    fireEvent.click(button('Delete link ANA-SPL'));
    const ask = screen.getByRole('group', { name: 'Delete ANA-SPL' });
    expect(ask.textContent).toContain('1 channel');
    fireEvent.keyDown(ask, { key: 'Escape' });
    expect(edits).toBe(0);
    expect(document.activeElement).toBe(button('Delete link ANA-SPL'));
    fireEvent.click(button('Delete link ANA-SPL'));
    fireEvent.click(button('Delete'));
    expect(edits).toBe(1);
    expect(project.buses.some((b) => b.name === 'ANA-SPL')).toBe(false);
    expect(project.realizations.some((r) => r.bus === 'ANA-SPL')).toBe(false);
    expect(project.devices.flatMap((d) => d.ports).some((x) => x.bus === 'ANA-SPL')).toBe(false);
    expect(project.messages).toEqual(p.messages);
    expect(project.roles).toEqual(p.roles);
    expect(screen.getByText('Deleted ANA-SPL. Undo brings it back.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Undo/ }));
    expect(project).toBe(p);
  });
});
