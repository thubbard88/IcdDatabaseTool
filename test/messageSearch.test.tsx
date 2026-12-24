import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { findMessages } from '../src/webview/lib/messageSearch';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

const p = sampleProject();
const names = (text: string, q: Project = p) => findMessages(q, text).map((m) => m.name);

describe('finding messages', () => {
  it.each([
    ['name', 'surfacepos', ['SurfacePos_Left', 'SurfacePos_Right']],
    ['ID', 'icd-msg-0150', ['FCC_ModeCmd']],
    ['bus', 'A429-TX3', ['AirData_Status']],
    ['publisher', 'DCU', ['SurfacePos_Left', 'SurfacePos_Right', 'SurfaceSense_Left']],
    ['subscriber', 'FCC-A', ['AirData_Status', 'AirData_Rates', 'FCC_ModeCmd', 'SurfacePos_Left', 'SurfacePos_Right', 'PitchTrim_Cmd']],
    ['signal name', '[Mach]', ['AirData_Status']],
    ['several words', 'eicas mode', ['FCC_ModeCmd']],
    ['nothing', 'flap', []],
  ])('by %s', (_, text, found) => expect(names(text)).toEqual(found));

  it('leaves out example realizations and gives everything for blank text', () => {
    expect(names('ETH-AV1')).toEqual(['Crew_Alerts']);
    expect(names('  ')).toEqual(p.messages.map((m) => m.name));
  });
});

describe('the search box on Messages', () => {
  let edits = 0;
  const Spy = () => { edits = useProject().edits; return null; };
  const open = (project = p) => {
    window.location.hash = '#/messages/ICD-MSG-0142';
    render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
  };
  const box = () => screen.getByRole('searchbox', { name: 'Search messages' }) as HTMLInputElement;
  const type = (value: string) => fireEvent.change(box(), { target: { value } });
  const listed = () => [...screen.getByRole('navigation', { name: 'Project tree' }).querySelectorAll('.msg-tree.leaf')].map((x) => x.textContent);

  it('narrows the list, keeps the open message, and opens one that was found', () => {
    open();
    const all = listed();
    type('dcu');
    expect(listed()).toEqual(['SurfacePos_Left', 'SurfacePos_Right', 'SurfaceSense_Left']);
    expect(screen.getByText('3 of 8 messages found')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AirData_Status');
    fireEvent.click(screen.getByRole('button', { name: 'SurfacePos_Right' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('SurfacePos_Right');
    expect(box().value).toBe('dcu');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(listed()).toEqual(all);
    expect(document.activeElement).toBe(box());
    expect(edits).toBe(0);
  });

  it('says when nothing matches, and offers the whole list', () => {
    open();
    const all = listed();
    type('flap');
    expect(listed()).toEqual([]);
    expect(screen.getByText('No message matches “flap”.').getAttribute('aria-live')).toBe('polite');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AirData_Status');
    fireEvent.click(screen.getByRole('button', { name: 'Show all messages' }));
    expect(listed()).toEqual(all);
    expect(box().value).toBe('');
  });

  it('shows a message found in a folded group', () => {
    open({ ...p, subsystems: p.subsystems.map((s) => ({ ...s, collapsed: true })) });
    expect(listed()).toEqual([]);
    type('mode');
    expect(listed()).toEqual(['FCC_ModeCmd']);
  });
});
