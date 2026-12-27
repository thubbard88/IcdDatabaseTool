import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { stored } from '../src/core/stored/names';
import { repeated } from '../src/core/stored/validate';
import { Shell } from '../src/webview/App';
import { candidateOf, release } from '../src/core/baselines';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { runChecks, type Finding } from '../src/core/checks';
import { coverage, deviceMessages } from '../src/core/coverage';
import { mappingOf, messagesAt, messagesWith } from '../src/core/lookup';
import { navigate } from '../src/webview/lib/router';
import { roleOf } from '../src/core/routing';
import { fillMappings, suggestFor } from '../src/core/suggestMappings';
import * as link from '../src/webview/model/host';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { largeProject, manyDevices } from './largeProject';
import { wholeOf } from './handedOver';

/* Issue #122: what an edit sets off is quick in a large project, and what leaves the screen never comes from older results. */

/** With what only a damaged project has: IDs twice, signals twice in a message, and references to nothing. */
function damaged(): Project {
  const p = sampleProject();
  const [a, b] = p.messages;
  return {
    ...p, signals: [...p.signals, { ...p.signals[0], name: 'Again' }], messages: [...p.messages, { ...b, name: 'Again' }, { ...a, id: 'ICD-MSG-9999', signalIds: [...a.signalIds, a.signalIds[0], 'NONE'] }],
    mappings: [...p.mappings, { ...p.mappings[0], variable: 'second' }], roles: { ...p.roles, 'ICD-MSG-9999': { ...p.roles[a.id], GONE: 'P' }, NOWHERE: { [p.devices[0].id]: 'S' } },
  };
}

describe.each([['the sample', sampleProject], ['a damaged project', damaged], ['copies', () => largeProject(4)], ['many LRUs', () => manyDevices(60, 12, 200)]])('looking up by key in %s', (_, make) => {
  const p = make();
  it('finds what a search of the lists finds, in the same order', () => {
    for (const id of [...p.signals.map((s) => s.id), 'NONE', 'NOT THERE']) expect(messagesWith(p, id)).toEqual(p.messages.filter((m) => m.signalIds.includes(id)));
    for (const d of [...p.devices.map((x) => x.id), 'GONE', 'NOT THERE']) {
      expect(messagesAt(p, d)).toEqual(p.messages.filter((m) => roleOf(p, m.id, d) !== ''));
      for (const s of p.signals) expect(mappingOf(p, d, s.id)).toBe(p.mappings.find((m) => m.device === d && m.signalId === s.id));
      const all = deviceMessages(p, d);
      expect(coverage(p, d)).toEqual({ mapped: all.reduce((n, m) => n + m.mapped, 0), total: all.reduce((n, m) => n + m.signals.length, 0) });
    }
  });
  it('fills in the names that filling one signal after the other gives', () => {
    let mappings = p.mappings;
    for (const { id } of p.signals) for (const s of suggestFor({ ...p, mappings }, id)) {
      const cur = mappings.find((m) => m.device === s.device && m.signalId === id);
      if ((!cur && !s.variable && !s.simulation) || (cur?.variable === s.variable && cur.type === s.type && (cur.simulation ?? '') === s.simulation)) continue;
      const next = { device: s.device, signalId: id, variable: s.variable, type: s.type, requirement: cur?.requirement ?? '', ...(s.simulation ? { simulation: s.simulation } : {}) };
      mappings = cur ? mappings.map((m) => (m === cur ? next : m)) : [...mappings, next];
    }
    expect(fillMappings(p).mappings).toEqual(mappings);
  });
});

it('gives an LRU only the messages the routing gives it, whatever its name is', () => {
  const p = sampleProject();
  const [first] = p.devices;
  const q: Project = { ...p, devices: [...p.devices, { ...first, id: 'constructor', uid: 'ICD-DEV-9999' }] };
  expect(roleOf(q, q.messages[0].id, 'constructor')).toBe('');
  expect(deviceMessages(q, 'constructor')).toEqual([]);
});

it('names repeated values once each, in the order they come up again', () => {
  const xs = ['c', 'a', 'b', 'a', 'c', 'a', 'd'];
  expect(repeated(xs)).toEqual([...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))]);
});

describe('while results are being worked out', () => {
  let store: ReturnType<typeof useProject>;
  const posted: ToHost[] = [];
  const Peek = () => { store = useProject(); return null; };
  const show = () => render(<ProjectProvider initial={ready()}><Peek /><Shell /></ProjectProvider>);
  /** Large, committed and without errors. */
  function ready(): Project {
    const q = manyDevices(60, 12, 400);
    return commitChanges(q, pendingChanges(q).map(changeId), { message: 'All', author: 'someone', date: '2026-05-06T07:08:09Z' });
  }
  const bad = 'ICD-SIG-9999';
  /** An edit that brings an error, on a record the screens did not have before. */
  const breakIt = () => act(() => store.update((p) => ({ ...p, signals: [...p.signals, { id: bad, name: 'Upside down', type: 'float', min: 5, max: 1 }] })));
  const settle = () => act(() => { vi.runAllTimers(); });

  beforeEach(() => { vi.useFakeTimers(); posted.length = 0; });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); act(() => navigate('messages')); });

  it('Checks says so, and the exported report is of the project as it is', async () => {
    let file: Blob | undefined;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { file = b; return 'blob:x'; }, revokeObjectURL: () => {} }));
    act(() => navigate('checks'));
    show();
    breakIt();
    expect(screen.getByText(/Checking…/)).toBeTruthy();
    expect(screen.queryByText(/The minimum, 5/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Export report' }));
    vi.useRealTimers();
    expect(await file!.text()).toContain('The minimum, 5');
  });

  it('Checks shows the new findings once they are there', () => {
    act(() => navigate('checks'));
    show();
    breakIt();
    settle();
    expect(screen.queryByText(/Checking…/)).toBeNull();
    expect(screen.getAllByText(/The minimum, 5/).length).toBeGreaterThan(0);
  });

  it('a link to a finding is not answered before the project as it is has been checked', () => {
    act(() => navigate('devices'));
    show();
    breakIt();
    act(() => navigate('checks', undefined, { finding: `range:${bad}` }));
    expect(screen.getByText(/Checking…/)).toBeTruthy();
    expect(screen.queryByText(/is not open now/)).toBeNull();
    settle();
    expect(screen.queryByText(/is not open now/)).toBeNull();
    expect(document.activeElement?.getAttribute('data-review')).toBe(`row:range:${bad}`);
  });

  it('a release is judged on the project as it is', () => {
    act(() => navigate('baselines'));
    show();
    const button = () => screen.getByRole('button', { name: /^Release / }) as HTMLButtonElement;
    expect(document.getElementById('release-reason')!.textContent).toBe('Ready to release');
    breakIt();
    expect(button().disabled).toBe(true);
    expect(document.getElementById('release-reason')!.textContent).toMatch(/1 error/);
    expect(release(store.project, candidateOf(store.project), '9.9', 'someone', '2026-05-06T07:08:09Z').error).toMatch(/1 error/);
  });

  it('a commit takes in the last key pressed', () => {
    show();
    breakIt();
    act(() => store.update((p) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'Now', author: 'someone', date: '2026-05-06T07:08:09Z' })));
    expect(store.project.committed.signals.some((s) => s.id === bad)).toBe(true);
    expect(pendingChanges(store.project)).toEqual([]);
  });

  it('the host gets every edit at once, and a save sends the last one', () => {
    vi.spyOn(link, 'host').mockReturnValue({ postMessage: (m: ToHost) => void posted.push(m) });
    render(<ProjectProvider><Peek /></ProjectProvider>);
    const load: ToWebview = { type: 'project', project: stored(ready()), folder: '/data', session: 1, revision: 'a', reason: 'load' };
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: load })); });
    breakIt();
    const holds = (m: ToHost | undefined) => !!m && (m.type === 'draft' || m.type === 'save') && wholeOf(m, stored(ready())).signals.some((s) => s.id === bad);
    expect(holds(posted.filter((m) => m.type === 'draft').at(-1))).toBe(true);
    act(() => store.save());
    expect(holds(posted.find((m) => m.type === 'save'))).toBe(true);
  });

  it('a warning is not accepted on evidence that has changed', () => {
    act(() => navigate('checks'));
    show();
    const f = runChecks(store.project).findings.find((x): x is Finding => x.rule === 'unmapped')!;
    const row = document.querySelector<HTMLElement>(`[data-review="accept:${f.id}"]`)!;
    fireEvent.click(row);
    fireEvent.change(screen.getByLabelText(`Reason for accepting ${f.item}`), { target: { value: 'Later' } });
    fireEvent.change(screen.getByLabelText('Accepted by'), { target: { value: 'someone' } });
    // Another signal loses its software before the checks have run again.
    act(() => store.update((p) => ({ ...p, mappings: p.mappings.filter((m) => m !== p.mappings.find((x) => x.device === f.item)) })));
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(store.project.dispositions ?? []).toEqual([]);
    expect(screen.getByText(/Not accepted: .* changed since/)).toBeTruthy();
  });
});
