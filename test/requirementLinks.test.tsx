import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { named, stored } from '../src/storage/names';
import { designOf } from '../src/storage/migrate';
import { pendingItems } from '../src/webview/lib/changes';
import { addLink, linkProblems, removeLink, webAddress } from '../src/webview/lib/requirementLinks';
import { signalRequirements } from '../src/webview/lib/requirements';
import { sampleProject } from '../src/webview/model/sample';
import { AskLeave } from '../src/webview/components/Unapplied';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Changes } from '../src/webview/screens/Changes';
import { Messages } from '../src/webview/screens/Messages';
import { fromFiles, toFiles } from './present';

const RATES = 'ICD-MSG-0143';
const SIGNAL = 'ICD-SIG-0621';
const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)) }; };
const reopen = (p: Project) => named(fromFiles(toFiles(p)));
const links = (p: Project, id = RATES) => p.messages.find((m) => m.id === id)!.requirements;
const form = { id: 'SYS-REQ-3001', title: 'Air data rates', url: 'https://reqs.example/3001' };

let store: ReturnType<typeof useProject>;
function Probe() { store = useProject(); return null; }
const show = (p = clean(), param = RATES) => render(<ProjectProvider initial={p}><Probe /><Messages param={param} /><AskLeave /></ProjectProvider>);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.click(button('Add link'));
function link(id: string, title: string, url = '') {
  fireEvent.click(button('Link a requirement'));
  type('Requirement ID', id);
  type('Title', title);
  if (url) type('Web address (optional)', url);
  submit();
}

describe('a requirement link on a message', () => {
  it('is added on Messages, appears in Changes, survives save and reload, and is traced by the generated requirements', () => {
    expect(signalRequirements(clean(), SIGNAL).filter((r) => r.level === 'HLR').every((r) => r.traces.length === 0)).toBe(true);
    const { unmount } = show();
    expect(screen.getByText('No system requirement linked')).toBeTruthy();
    link(form.id, form.title, form.url);
    expect(screen.queryByText('No system requirement linked')).toBeNull();
    expect(screen.getByRole('link', { name: form.id }).getAttribute('href')).toBe(form.url);
    unmount();

    const p = reopen(store.project);
    expect(links(p)).toEqual([form]);
    expect(pendingItems(p).map((i) => [i.collection, i.id, i.rows.map((r) => r.path.slice(2).join('/'))])).toEqual([['messages', RATES, [`requirements/${form.id}`]]]);
    render(<ProjectProvider initial={p}><Changes /></ProjectProvider>);
    expect(document.body.textContent).toContain('AirData_Rates');
    expect(document.body.textContent).toContain(form.id);

    const hlr = signalRequirements(p, SIGNAL).filter((r) => r.level === 'HLR');
    expect(hlr.length).toBeGreaterThan(5);
    expect(hlr.every((r) => r.traces.includes(form.id))).toBe(true);
  });

  it('is one Undo step each, also for links added one after the other', () => {
    show();
    link('SYS-1', 'One');
    link('SYS-2', 'Two');
    fireEvent.click(button('Remove the link to SYS-1'));
    expect([links(store.project).map((r) => r.id), store.edits]).toEqual([['SYS-2'], 3]);
    expect(screen.getByText('Removed the link to SYS-1. Undo brings it back.')).toBeTruthy();
    act(() => store.undo());
    expect(links(store.project).map((r) => r.id)).toEqual(['SYS-1', 'SYS-2']);
    expect(screen.queryByText(/Undo brings it back/)).toBeNull();
    act(() => store.undo());
    act(() => store.undo());
    expect([links(store.project), store.dirty]).toEqual([[], false]);
  });

  it('is not made while something is wrong, and says what', () => {
    show(clean(), 'ICD-MSG-0142');
    fireEvent.click(button('Link a requirement'));
    expect(document.activeElement).toBe(screen.getByLabelText('Requirement ID'));
    submit();
    expect(screen.getByText('Enter the requirement ID.')).toBeTruthy();
    expect(screen.getByText('Enter the requirement title.')).toBeTruthy();
    type('Requirement ID', ' sys-req-2210 ');
    type('Title', 'Again');
    type('Web address (optional)', 'javascript:alert(1)');
    expect(screen.getByText('sys-req-2210 is already linked to AirData_Status.')).toBeTruthy();
    type('Requirement ID', 'SYS-REQ-9');
    submit();
    const url = screen.getByLabelText('Web address (optional)');
    expect(document.activeElement).toBe(url);
    expect(document.getElementById(url.getAttribute('aria-describedby')!)!.textContent).toMatch(/starts with https:\/\/ or http:\/\//);
    expect([store.edits, store.dirty]).toEqual([0, false]);
  });

  it('closes on Escape, gives the focus back, and does not carry what was typed to another message', () => {
    show();
    const open = button('Link a requirement');
    fireEvent.click(open);
    type('Requirement ID', 'SYS-1');
    fireEvent.keyDown(screen.getByLabelText('Requirement ID'), { key: 'Escape' });
    expect(screen.queryByLabelText('Requirement ID')).toBeNull();
    expect(document.activeElement).toBe(open);
    fireEvent.click(open);
    type('Requirement ID', 'SYS-1');
    fireEvent.click(button('FCC_ModeCmd'));
    fireEvent.click(button('Discard the edits'));
    expect(screen.queryByLabelText('Requirement ID')).toBeNull();
    expect(store.edits).toBe(0);
  });
});

describe('the address of a link', () => {
  it('is opened only when it is a web page', () => {
    expect(webAddress(' https://reqs.example/a b ')).toBe('https://reqs.example/a%20b');
    expect(webAddress('http://reqs.example')).toBe('http://reqs.example/');
    for (const bad of ['javascript:alert(1)', 'java\nscript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'vscode://file/x', 'command:workbench.action.quit', 'mailto:a@b.example', '//reqs.example', 'reqs.example', '', undefined]) {
      expect(webAddress(bad), String(bad)).toBeUndefined();
    }
  });

  it('that is already in shared files and is something else is loaded and shown, but is not a link', () => {
    const p = clean();
    const stored = reopen({ ...p, messages: p.messages.map((m) => (m.id === RATES ? { ...m, requirements: [{ id: 'SYS-1', title: 'One', url: 'vscode://file/x' }] } : m)) });
    show(stored);
    expect(within(screen.getByRole('list', { name: 'Linked system requirements' })).queryByRole('link')).toBeNull();
    expect(screen.getByText(/cannot be opened/)).toBeTruthy();
  });

  it('must be text in the stored files', () => {
    const files = toFiles(clean());
    const name = Object.keys(files).find((n) => n.startsWith('definitions/'))!;
    const bad = JSON.parse(files[name]) as { revision: Project['messages'][number] };
    bad.revision.requirements = [{ id: 'SYS-1', title: 'One', url: 5 as unknown as string }];
    expect(() => fromFiles({ ...files, [name]: JSON.stringify(bad) })).toThrow(/requirements\[0\]\.url: expected text/);
  });
});

describe('adding and removing', () => {
  it('leaves the project alone when there is nothing to do', () => {
    const p = clean();
    expect(addLink(p, 'ICD-MSG-9999', form)).toBe(p);
    expect(addLink(p, RATES, { ...form, title: ' ' })).toBe(p);
    expect(removeLink(p, RATES, 'SYS-1')).toBe(p);
    expect(linkProblems(p.messages[0], { ...form, id: 'A; B' }).id).toMatch(/semicolon/);
  });

  it('stores no address when none was given, and tidies the spacing', () => {
    expect(links(addLink(clean(), RATES, { id: ' SYS-1 ', title: ' One  two ', url: ' ' }))).toEqual([{ id: 'SYS-1', title: 'One two' }]);
  });
});
