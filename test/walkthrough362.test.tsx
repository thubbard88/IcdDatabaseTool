// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { designOfStored, kept, withDesign } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { PathMaker } from '../src/webview/components/bindings/PathMaker';
import type { PathRow } from '../src/webview/lib/bindings/rows';
import { nameWhere } from '../src/webview/lib/bindings/pathText';
import { wire } from '../src/webview/lib/instances/installations';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { navigate } from '../src/webview/lib/router';
import { crumbsOf } from '../src/webview/lib/selection';
import { unsentOf } from '../src/webview/lib/unsent';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { done } from './instances/fixtures';
import { ADAHRS, described, installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* The small points that the walkthrough of issue 307 found (issue 362). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const saved = (p: Project) => named(fromFiles(toFiles(p)));
const design = (p = store.project) => designOfStored(kept(p));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('adding a description', () => {
  it('keeps the form that is open when its own way is pressed again, with the focus in it', () => {
    show(saved(sampleProject()), 'descriptions', undefined, { show: 'describe' });
    const way = screen.getByRole('button', { name: 'Start with the part and its ports' });
    fireEvent.click(way);
    expect(way.getAttribute('aria-expanded')).toBe('true');
    expect(['INPUT', 'SELECT']).toContain(document.activeElement?.tagName);
  });
});

describe('saving an incomplete word', () => {
  it('says at the button what is missing, with the way to each box', () => {
    show(saved(described()), 'descriptions', undefined, { type: ADAHRS, tab: 'sends' });
    fireEvent.click(screen.getAllByRole('button', { name: /^Add word/ })[0]);
    const form = within(screen.getByRole('form', { name: /^Add a word on/ }));
    fireEvent.click(form.getByRole('button', { name: 'Save word' }));
    const line = form.getByText(/^Not saved\./);
    expect(line.textContent).toContain('Label, octal');
    expect(document.activeElement).toBe(form.getByLabelText('Label, octal'));
    fireEvent.click(within(line).getByRole('button', { name: 'First data bit' }));
    expect(document.activeElement).toBe(form.getByLabelText('First data bit'));
    fireEvent.change(form.getByLabelText('Label, octal'), { target: { value: '201' } });
    expect(form.getByText(/^Not saved\./).textContent).not.toContain('Label, octal');
  });

  // Not in rounds: a person would mend some boxes, press again and find more.
  it.each([
    ['word', /^Add word/, /^Add a word on/, ['Label, octal', 'Rate (Hz)', 'First data bit', 'Scale, per count', 'Name of the new signal', 'Minimum']],
    ['frame', /^Add frame/, /^Add a frame on/, ['Frame ID', 'Rate (Hz)', 'Start bit, from 0', 'Length in bits', 'Scale, per count', 'Name of the new signal', 'Minimum']],
  ])('names every empty box of a %s at once', (what, add, name, boxes) => {
    show(saved(described()), 'descriptions', undefined, { type: ADAHRS, tab: 'sends' });
    fireEvent.click(screen.getAllByRole('button', { name: add })[0]);
    const form = within(screen.getByRole('form', { name }));
    fireEvent.click(form.getByRole('button', { name: `Save ${what}` }));
    const line = form.getByText(/^Not saved\./).textContent;
    for (const box of boxes) expect(line).toContain(box);
  });
});

/** ADAHRS-L with its first bus port wired and nothing sent on it. */
function silent() {
  const p = installed();
  const d = design(p);
  const x = d.devices.find((y) => y.name === 'ADAHRS-L')!;
  const sent = d.realizations.find((r) => d.messages.some((m) => m.id === r.messageId && m.publisher === x.id))!;
  const next: InstanceDesign = { ...d, realizations: d.realizations.filter((r) => r.id !== sent.id) };
  return { p: saved(withDesign(p, next)), lru: x.id, bus: sent.bus, port: sent.port! };
}

describe('wiring alone', () => {
  it('sends nothing, which the LRU says, and one press puts the message on the bus', () => {
    const { p, lru } = silent();
    expect(unsentOf(p, design(p), lru).map((x) => x.port)).toEqual(['A429-TX1']);
    show(p, 'devices', 'ADAHRS-L');
    const told = screen.getByRole('group', { name: 'Nothing is sent by ADAHRS-L A429-TX1' });
    expect(told.textContent).toContain('Wiring alone sends nothing.');
    // Nothing is put there by itself.
    expect(unsentOf(store.project, design(), lru)).toHaveLength(1);
    fireEvent.click(within(told).getByRole('button', { name: 'Put AirData on A429-TX3' }));
    expect(unsentOf(store.project, design(), lru)).toEqual([]);
  });

  it('says nothing of a port that is not wired, or that already carries a message', () => {
    const p = installed();
    const d = design(p);
    const x = d.devices.find((y) => y.name === 'ADAHRS-L')!;
    expect(unsentOf(p, d, x.id)).toEqual([]);
    const { p: q, lru, port } = silent();
    expect(unsentOf(q, done(wire(design(q), lru, port, '')), lru)).toEqual([]);
  });

  it('says it after a connection was added', () => {
    const { p, lru, port } = silent();
    const free = saved(withDesign(p, done(wire(design(p), lru, port, ''))));
    show(free, 'buses', 'A429-TX3', { show: 'connect', device: 'ADAHRS-L', port: 'A429-TX1' });
    // The link came with the bus and the port.
    expect((screen.getByLabelText('From LRU') as HTMLSelectElement).value).toBe('ADAHRS-L');
    expect((screen.getByLabelText('From port') as HTMLInputElement).value).toBe('A429-TX1');
    // The message goes on with the port unless it is unticked.
    const send = screen.getByRole('checkbox', { name: /^ADAHRS-L A429-TX1 is described with .* of AirData\. Put them on this bus$/ }) as HTMLInputElement;
    expect(send.checked).toBe(true);
    fireEvent.click(send);
    fireEvent.click(screen.getAllByRole('button', { name: 'Add connection' }).find((b) => b.getAttribute('type') === 'submit')!);
    expect(screen.getByRole('group', { name: 'Nothing is sent by ADAHRS-L A429-TX1' })).toBeTruthy();
  });
  it('puts the described message on the bus with the connection, in one edit', () => {
    const { p, lru, port } = silent();
    const free = saved(withDesign(p, done(wire(design(p), lru, port, ''))));
    show(free, 'buses', 'A429-TX3', { show: 'connect', device: 'ADAHRS-L', port: 'A429-TX1' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add connection' }).find((b) => b.getAttribute('type') === 'submit')!);
    expect(unsentOf(store.project, design(), lru)).toEqual([]);
    expect(store.edits).toBe(1);
  });
});

describe('a signal that nothing carries', () => {
  const made = (p: Project, role: 'Sends' | 'Receives') => {
    const message = p.messages.find((m) => p.realizations.some((r) => r.messageId === m.id))!;
    return { role, device: 'FCC-A', messages: [message], noPath: { missing: [] } } as unknown as PathRow;
  };
  it('leads to where a path of it can be made', () => {
    const p = installed();
    const row = made(p, 'Receives');
    render(<ProjectProvider initial={{ ...p, realizations: [] }}><PathMaker row={row} /></ProjectProvider>);
    expect(screen.getByRole('link', { name: 'Put it on a bus' }).getAttribute('href')).toBe(`#/messages/${row.messages[0].id}`);
  });
});

describe('a need that accepts no message', () => {
  it('says so at Assign, and leads to where the message is chosen', () => {
    const p = installed();
    const d = design(p);
    const fcc = d.devices.find((x) => x.name === 'FCC-A')!;
    const [, reads] = d.interfaces;
    const none = withDesign(p, {
      ...d, subscriptions: d.subscriptions.filter((x) => x.device !== fcc.id),
      interfaces: d.interfaces.map((x) => (x === reads ? { ...x, revisions: x.revisions.map((r) => ({ ...r, inputs: r.inputs.map((i) => ({ ...i, accepts: [] })) })) } : x)),
    });
    show(saved(none), 'devices', 'FCC-A');
    press('Assign Air data L');
    expect(screen.getByText('Air data L accepts no message yet, so it has no source to choose.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Choose the message it accepts' }).getAttribute('href')).toContain('tab=needs');
  });
});

describe('what Receives counts', () => {
  it('says messages and paths apart, as they are not the same', () => {
    const p = installed();
    show(saved(p), 'devices', 'FCC-A');
    expect(screen.getByText('messages subscribed, on 3 paths')).toBeTruthy();
  });
});

describe('the line about a row that was mended', () => {
  it('goes once the reader changes a subscription', () => {
    show(saved(installed()), 'devices', 'FCC-A');
    const row = document.querySelector<HTMLElement>('tr[data-place^="ICD-MSG"]')!.dataset.place!;
    press(/^Unavailable ·/);
    act(() => navigate('philosophy', undefined, undefined, true, { label: 'FCC-A', row }));
    press('Back to FCC-A');
    expect(screen.getByText(/is now Subscribed, and the list shows Unavailable\./)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /^Take .* off$/ })[1]);
    expect(screen.queryByText(/and the list shows Unavailable/)).toBeNull();
  });
});

describe('before something is opened or entered', () => {
  it('releases a message from its own page as well', () => {
    const p = installed();
    show(saved(p), 'messages', undefined, { definition: design(p).definitions[0].id });
    press('First release 1.0');
    expect(screen.getByRole('form', { name: 'Release AirData 1.0' })).toBeTruthy();
  });

  it('opens Add connection with the bus and the missing port chosen', () => {
    show(saved(installed()), 'buses', 'A429-TX3', { show: 'connect', device: 'FCC-A', port: 'RX1' });
    expect((screen.getByLabelText('From LRU') as HTMLSelectElement).value).toBe('FCC-A');
    expect((screen.getByLabelText('From port') as HTMLInputElement).value).toBe('RX1');
    expect((screen.getByLabelText('Connect to') as HTMLSelectElement).value).toBe('A429-TX3');
  });

  it('says at the button that a working revision is not released, with Release there', () => {
    show(saved(installed()), 'descriptions', undefined, { type: ADAHRS, tab: 'revisions' });
    press('First release 1.0');
    expect(screen.getByRole('form', { name: 'Release ADAHRS interface 1.0' })).toBeTruthy();
  });

  it('marks the boxes of the install step that must be filled', () => {
    show(saved(described()), 'descriptions', undefined, { type: ADAHRS });
    press('Install it');
    for (const label of ['Name', 'What it is']) {
      const box = screen.getByLabelText(label);
      expect(document.getElementById(box.getAttribute('aria-describedby')!)!.textContent).toMatch(/^Required/);
    }
  });
});

describe('the place of a page', () => {
  it('does not name its LRU a second time', () => {
    const p = sampleProject();
    const at = crumbsOf(p, { screen: 'devices', param: 'EICAS', target: { receiver: 'EICAS' } }).map((c) => c.label);
    expect(at).not.toContain('to EICAS');
  });
});

describe('a name whose frame is gone', () => {
  it('is called by what the frame was at the last commit, with its ID', () => {
    const p = sampleProject();
    const r = p.realizations.find((x) => x.frames.length && !x.example)!;
    const name = { device: p.devices[0].uid ?? p.devices[0].id, signalId: p.signals[0].id, frameId: r.frames[0].id };
    const without = { ...p, realizations: p.realizations.filter((x) => x.id !== r.id) };
    expect(nameWhere(without, name)).toContain(`${r.bus} · `);
    expect(nameWhere(without, name)).toContain(`(${r.frames[0].id}), as last committed and not in the design now`);
  });
});
