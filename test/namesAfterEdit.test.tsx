import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { named } from '../src/core/stored/names';
import { Shell } from '../src/webview/App';
import { setPanel } from '../src/webview/lib/panel';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';

/** An edit that counts at once, with no preview, says afterwards how many names it set aside (#276). */

type Screen = Parameters<typeof navigate>[0];
let store: ReturnType<typeof useProject>;
function Peek() { store = useProject(); return null; }
const open = (p: Project, screenId: Screen, param: string) => {
  act(() => navigate(screenId, param));
  return render(<ProjectProvider initial={p}><Peek /><Shell /></ProjectProvider>);
};
beforeEach(() => { location.hash = ''; window.scrollTo = () => {}; setPanel({ collapsed: false }); });
afterEach(cleanup);

/** FCC-A with a name for one value that it receives on CAN-A. */
const AIR = 'ICD-MSG-0142';
function withName(): Project {
  const p = sampleProject();
  const signalId = named(p).messages.find((m) => m.id === AIR)!.signalIds[0];
  return { ...p, mappings: [{ device: 'FCC-A', signalId, variable: 'air.value', type: 'float32', requirement: '' }] };
}
const said = () => screen.queryByText(/set aside: /)?.textContent;

describe.each<[string, () => void, Screen, string]>([
  ['another bus for a port', () => fireEvent.change(screen.getByLabelText('Bus for CAN1'), { target: { value: '' } }), 'devices', 'FCC-A'],
  ['an LRU detached from a bus', () => fireEvent.click(screen.getByRole('button', { name: 'Detach FCC-A from CAN-A' })), 'buses', 'CAN-A'],
])('%s', (_, edit, screenId, param) => {
  it('says how many names were set aside, links to Set aside, and is quiet again after Undo', () => {
    open(withName(), screenId, param);
    expect(said()).toBeUndefined();
    edit();
    expect(said()).toBe('1 software variable was set aside: air.value of FCC-A. It is kept.');
    expect(screen.getByRole('link', { name: 'Set aside' }).getAttribute('href')).toContain('aside');
    act(() => store.undo());
    expect(said()).toBeUndefined();
  });
});

describe('an edit that leaves the names alone', () => {
  it('says nothing', () => {
    open({ ...sampleProject(), mappings: [] }, 'devices', 'FCC-A');
    fireEvent.change(screen.getByLabelText('Bus for CAN1'), { target: { value: '' } });
    expect(store.edits).toBe(1);
    expect(said()).toBeUndefined();
  });
});
