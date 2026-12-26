import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { Go, parseHash } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

/** Small points of clarity, issue 372. */

afterEach(() => { cleanup(); window.location.hash = ''; });
/** The sample with each LRU in one of two subsystems, but the last. */
const grouped = (): Project => { const p = sampleProject(); return { ...p, devices: p.devices.map((d, i) => (i === p.devices.length - 1 ? d : { ...d, subsystemId: i % 2 ? 'flight' : 'air' })) }; };
const open = (p: Project) => render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);

describe('a message name', () => {
  it('is not broken at its hyphen, as no other name is', () => {
    const { getByRole } = render(<Go to="messages" param="ICD-MSG-1">FCC-1.FCC_Guidance</Go>);
    expect(getByRole('link').className).toBe('whole');
  });
});

describe('Philosophy', () => {
  it('leads to the overview on Topology', () => {
    open(grouped());
    fireEvent.click(screen.getByRole('link', { name: 'Whole aircraft by subsystem' }));
    expect(parseHash(window.location.hash)).toMatchObject({ screen: 'topology', target: { show: 'overview' } });
  });
  it('has no such link where there is no overview', () => {
    open(sampleProject());
    expect(screen.queryByRole('link', { name: 'Whole aircraft by subsystem' })).toBeNull();
  });
});
