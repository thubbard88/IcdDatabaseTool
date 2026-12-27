import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { SCREENS } from '../src/webview/lib/screens';
import type { Route } from '../src/webview/lib/router';
import type { Target } from '../src/core/places';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { SECTIONS } from '../src/webview/components/descriptions/DescriptionPage';
import { addBus } from '../src/core/busEdit';
import { addDevice } from '../src/core/deviceEdit';
import { editRecords } from '../src/core/editRecords';
import { releaseTogether } from '../src/core/instances/interfaceEdit';
import { reviseFrom } from '../src/core/instances/revisions';
import type { Edited, InstanceDesign, NewId } from '../src/core/instances/types';
import { FILES } from '../src/webview/lib/files';
import { twoPaths } from './lruFirstFixture';
import { wholeOf } from './handedOver';

/** The screens of a project that can be read and not edited, and of one whose right comes and goes. */

const WHY = 'You can read this project. Editing needs the right to edit.';
const project = sampleProject();

let posted: ToHost[];
let now: { project: Project; dirty: boolean; edits: number; notice?: string; update: (change: (p: Project) => Project) => boolean; undo: () => void; save: () => void; settle: (s: { act: 'commit' | 'release' | 'revision'; seen: Project; change: (p: Project) => Project; done: (how: { ok: boolean; why?: string }) => void }) => void };
let go: (screen: Route['screen'], param?: string, target?: Target) => void;
let draw: () => void;

const post = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: m })));
const rights = (readOnly?: string) => post({ type: 'access', session: 1, ...(readOnly ? { readOnly } : {}) });

async function mount(readOnly?: string, shown: Project = project) {
  posted = [];
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void posted.push(m) }));
  vi.resetModules();
  const store = await import('../src/webview/model/store');
  const { Shell } = await import('../src/webview/App');
  const router = await import('../src/webview/lib/router');
  const Spy = () => { now = store.useProject(); return null; };
  draw = () => {
    cleanup();
    render(<store.ProjectProvider><Spy /><Shell /></store.ProjectProvider>);
    post({ type: 'project', reason: 'load', session: 1, revision: 'r1', project: shown, folder: '/work/icd', name: 'icd', kind: 'folder', user: 'Ann', ...(readOnly ? { readOnly } : {}) } as ToWebview);
  };
  go = (to, param, target) => { draw(); act(() => router.navigate(to, param, target)); };
  draw();
}

beforeEach(() => vi.spyOn(window, 'scrollTo').mockImplementation(() => {}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** What can be pressed or typed in, on the screen and beside it. */
const open = () => [...document.querySelectorAll<HTMLElement>('.work button, .work input, .work select, .work textarea, .place button')]
  .filter((e) => !e.matches(':disabled, [readonly], [aria-disabled="true"]'));
const nameOf = (e: Element) => `${e.tagName.toLowerCase()} ${(e.getAttribute('aria-label') ?? (e.textContent || e.closest('label')?.textContent) ?? '').slice(0, 45)}`;
const refused = () => screen.queryAllByRole('alert').some((a) => a.textContent === WHY);

/** Presses it, or puts something else in it. */
function use(e: HTMLElement) {
  if (e instanceof HTMLSelectElement) {
    const other = [...e.options].find((o) => o.value !== e.value);
    if (other) fireEvent.change(e, { target: { value: other.value } });
  } else if (e instanceof HTMLTextAreaElement || (e instanceof HTMLInputElement && ['text', 'number', 'search'].includes(e.type))) {
    fireEvent.change(e, { target: { value: e.type === 'number' ? '7' : 'zz' } });
    fireEvent.blur(e);
  } else fireEvent.click(e);
}

const dev = project.devices[0];
const ROUTES: [Route['screen'], string?, Target?][] = [
  ...SCREENS.map((s): [Route['screen']] => [s.id]),
  ['signals', project.signals[0].id], ['signals', project.signals[3].id], ['messages', project.messages[1].id], ['routing', project.messages[1].id, { receiver: 'FCC-A' }],
  ['devices', dev.uid], ['devices', undefined, { show: 'interfaces' }], ['devices', undefined, { show: 'types' }], ['buses', 'A429-TX3'], ['connectors', 'FCC-A'],
  ['software', 'ADC-1'], ['software', `FCC-A~${project.signals[0].id}`], ['baselines', 'import:export'], ['timing', undefined, { tab: 'sampling' }],
];

/**
 * A project of the LRU-first workflow (issue #307) with something of each kind that its screens show: descriptions with a
 * released and a working revision, installed LRUs with and without one, two physical paths, a need without a source.
 */
const wide: Project = (() => {
  const edit = (p: Project, change: (d: InstanceDesign, newId: NewId) => Edited): Project => {
    const { project: next, result } = editRecords(p, change);
    if (result.problems.length) throw new Error(result.problems.join(' '));
    return next;
  };
  let p = twoPaths();
  const [sends, reads] = p.records!.interfaces.map((x) => x.revisions[0].id);
  p = edit(p, (d) => releaseTogether(d, sends, 'Ann', '2026-12-25T00:00:00.000Z'));
  p = edit(p, (d, newId) => reviseFrom(d, sends, '1.1', newId));
  p = edit(p, (d) => releaseTogether(d, reads, 'Ann', '2026-12-25T00:00:00.000Z'));
  p = edit(p, (d, newId) => reviseFrom(d, reads, '1.1', newId));
  return addBus(addDevice(p, 'SPARE-1', 'Not described'), 'CAN-B', 'CAN');
})();

/** Every address of the screens of #307, from the lists that they themselves go by, so that a new section or part is in. */
const NEW_ROUTES: [Route['screen'], string?, Target?][] = [
  ...SCREENS.map((s): [Route['screen']] => [s.id]),
  ...wide.records!.interfaces.flatMap((x) => x.revisions.flatMap((v) => SECTIONS.map((tab): [Route['screen'], undefined, Target] => ['descriptions', undefined, { interface: x.id, revision: v.id, tab }]))),
  ...(['new', 'describe', 'package'] as const).map((show): [Route['screen'], undefined, Target] => ['descriptions', undefined, { show }]),
  ['descriptions', undefined, { type: wide.deviceTypes![0].id }],
  ...['ADAHRS-L', 'FCC-A', 'SPARE-1'].map((x): [Route['screen'], string] => ['devices', x]),
  ...['A429-TX3', 'CAN-A', 'CAN-B'].map((x): [Route['screen'], string] => ['buses', x]),
  ['connectors', 'FCC-A'], ['software', 'FCC-A'],
  ...wide.records!.definitions.slice(0, 2).map((x): [Route['screen'], undefined, Target] => ['messages', undefined, { definition: x.id }]),
  ['messages', wide.messages[0].id], ['signals', wide.signals[0].id],
  ['baselines', FILES], ['endtoend', 'ADAHRS-L'], ['endtoend', 'FCC-A', { signal: wide.signals[0].id }],
];

/** Where a control is: its name, and which of that name it is. */
type Step = [name: string, nth: number];
const stepTo = (e: HTMLElement): Step => { const name = nameOf(e); return [name, open().filter((x) => nameOf(x) === name).indexOf(e)]; };
const at = ([name, nth]: Step) => open().filter((x) => nameOf(x) === name)[nth];
/** Rows that differ in a number or an LRU are one kind of control. */
const kind = (to: string, name: string) => `${to} ${name.replace(/\[[^\]]*\]|\d+|ADAHRS-[LCR]|FCC-[A-D]/g, '#')}`;
/** Buttons that would apply something and are off. A button that brings one in opens a form, so it should be off itself. */
const applies = () => document.querySelectorAll('.work form fieldset:disabled [type="submit"], .work form fieldset:disabled .btn.primary, .work .as fieldset:disabled .btn.primary').length;
/** These show what would change, which is worth reading without the right to do it. */
const PREVIEWS = /^button (Update supplier ICD|Upgrade LRUs)/;
const LEAVE = /^(Cancel|Back|Close|Discard|Keep it|Close the comparison)$/;
const leaves = (e: Element) => e.tagName === 'BUTTON' && LEAVE.test(e.textContent!.trim());

describe('an account that may only read', () => {
  it('sees every screen, and why nothing can be changed', async () => {
    await mount(WHY);
    const errors = vi.spyOn(console, 'error');
    for (const [to, param, target] of ROUTES) {
      go(to, param, target);
      expect(document.querySelector('.work h1, .work h2'), to).not.toBeNull();
      expect(document.querySelector('.read-only-bar')!.textContent, to).toContain(WHY);
      expect(screen.queryByRole('button', { name: /^Save( to a folder…)?$/ }), to).toBeNull();
      // Opening a screen edits nothing, and tries nothing.
      expect(refused(), to).toBe(false);
      expect(now.dirty, to).toBe(false);
    }
    expect(errors.mock.calls).toEqual([]);
  }, 60_000);

  // A control that is on and whose edit the store has to refuse was missed: it should be off.
  it('has no control that would edit', async () => {
    await mount(WHY);
    const tried = new Set<string>();
    const missed: string[] = [];
    for (const [to, param, target] of ROUTES) {
      go(to, param, target);
      const count = open().length;
      for (let i = 0; i < count; i++) {
        const before = open()[i];
        if (!before) break;
        const key = `${to} ${nameOf(before).replace(/\[[^\]]*\]|\d+/g, '#')}`;
        if (tried.has(key)) continue;
        tried.add(key);
        go(to, param, target);
        const e = open()[i];
        if (!e) continue;
        use(e);
        if (refused() || now.dirty) missed.push(`${to} ${param ?? ''}: ${nameOf(e)}`);
      }
    }
    expect(missed).toEqual([]);
    expect(tried.size).toBeGreaterThan(200);
  }, 300_000);

  // The same over the screens of the LRU-first workflow, and also in what a control opens: a fold, a comparison, a form.
  it('has none on the screens of the LRU-first workflow either', async () => {
    await mount(WHY, wide);
    const tried = new Set<string>();
    const missed: string[] = [];
    const opens: string[] = [];
    for (const [to, param, target] of NEW_ROUTES) {
      const visit = (path: Step[], depth: number) => {
        const there = () => { go(to, param, target); return path.every((x) => { const e = at(x); if (e) use(e); return !!e; }); };
        if (!there()) return;
        for (const step of open().map(stepTo)) {
          const key = kind(to, step[0]);
          if (tried.has(key)) continue;
          tried.add(key);
          if (!there()) return;
          const e = at(step);
          if (!e) continue;
          const before = applies();
          use(e);
          // Not for a fold, which only shows what is there.
          if (e.tagName === 'BUTTON' && applies() > before && !PREVIEWS.test(step[0])) opens.push(`${to} ${param ?? ''}: ${[...path, step].map((x) => x[0]).join(' > ')}`);
          if (refused() || now.dirty) missed.push(`${to} ${param ?? ''} ${JSON.stringify(target ?? {})}: ${[...path, step].map((x) => x[0]).join(' > ')}`);
          else if (depth > 0 && open().some((x) => !tried.has(kind(to, nameOf(x))))) visit([...path, step], depth - 1);
        }
      };
      visit([], 2);
      expect(document.querySelector('.work h1, .work h2'), `${to} ${param ?? ''}`).not.toBeNull();
    }
    expect(missed).toEqual([]);
    expect(opens, 'opens a form that cannot be applied').toEqual([]);
    expect(tried.size).toBeGreaterThan(250);
  }, 300_000);

  it('can ask for no edit by another way', async () => {
    await mount(WHY);
    act(() => void now.update((p) => ({ ...p, nextRelease: '9' })));
    expect(now.dirty).toBe(false);
    expect(refused()).toBe(true);
    post({ type: 'action', action: 'add', kind: 'signal' });
    expect(document.querySelector('form')).toBeNull();
    go('signals', 'add-signal');
    expect(document.querySelector('.as')!.textContent).toContain(`${WHY} What you entered stays here.`);
    expect([...document.querySelectorAll('.as input, .as textarea')].every((e) => e.matches(':disabled'))).toBe(true);
  });

  it('can go back in a guided draft and leave it, whenever the right went', async () => {
    await mount();
    const b = (name: string) => screen.getByRole('button', { name });
    const off = (name: string) => b(name).matches(':disabled');
    const heading = () => document.querySelector('.as h1')!.textContent;
    go('signals', project.signals[0].id);
    fireEvent.click(b('Change rate step by step'));
    fireEvent.change(screen.getByLabelText('Rate, Hz'), { target: { value: '100' } });
    fireEvent.click(b('Continue'));
    const second = heading();
    rights(WHY);
    expect([off('Continue'), off('Back'), off('Discard draft')]).toEqual([true, false, false]);
    fireEvent.click(b('Back'));
    expect(heading()).not.toBe(second);
    // What was typed is asked about first, and that question works too.
    fireEvent.click(b('Discard draft'));
    fireEvent.click(b('Discard draft'));
    expect(screen.queryByRole('button', { name: 'Discard draft' })).toBeNull();
  });

  // Its form has all of it off, Cancel included, so it must not open.
  it('cannot start to accept a warning', async () => {
    await mount(WHY);
    go('checks');
    const openers = await screen.findAllByRole('button', { name: /^Accept warning/ }, { timeout: 10_000 });
    expect(openers.every((b) => b.matches(':disabled'))).toBe(true);
  }, 20_000);

  it('can export, and is offered no commit and no release', async () => {
    await mount(WHY);
    go('checks');
    fireEvent.click(screen.getByRole('button', { name: 'Export report' }));
    expect(posted.some((m) => m.type === 'export')).toBe(true);
    go('changes');
    expect(screen.queryByRole('button', { name: /^Commit \d/ })).toBeNull();
    expect(screen.getByText(/Nothing can be committed/).textContent).toContain(WHY);
    go('baselines');
    expect(screen.queryByRole('button', { name: /^(Prepare a baseline release|Release )/ })).toBeNull();
    expect(screen.getByText(/Nothing can be released/).textContent).toContain(WHY);
  });
});

describe('an account that may edit', () => {
  it('sees nothing of this', async () => {
    await mount();
    for (const [to] of ROUTES) {
      go(to);
      expect(document.querySelector('.read-only-bar'), to).toBeNull();
      expect(document.querySelector('fieldset:disabled'), to).toBeNull();
      expect(screen.getByRole('button', { name: 'Save' }), to).toBeTruthy();
    }
    go('baselines');
    expect(screen.getByRole('button', { name: 'Prepare a baseline release' })).toBeTruthy();
  }, 60_000);
});

const trouble = (offline?: string) => post({ type: 'storage', session: 1, ...(offline ? { trouble: { offline: true, message: offline } } : {}) });
const settled = (act: 'commit' | 'release' | 'revision') => {
  let how: { ok: boolean; why?: string } | undefined;
  const before = posted.filter((m) => m.type === 'save').length;
  act_(() => now.settle({ act, seen: now.project, change: (p) => ({ ...p, nextRelease: `${act} 9` }), done: (h) => { how = h; } }));
  return { how, asked: posted.filter((m) => m.type === 'save').length - before };
};
const act_ = (work: () => void) => act(() => void work());

describe('storage that cannot be reached', () => {
  const AWAY = 'The server did not answer in time.';

  it('turns off approving and releasing, with the reason, and nothing else', async () => {
    await mount();
    go('baselines');
    trouble(AWAY);
    const release = screen.getByRole<HTMLButtonElement>('button', { name: `Release baseline ${project.nextRelease}` });
    expect(release.disabled && release.title).toContain(AWAY);
    expect(screen.getAllByText(/Nothing can be approved or released until/).length).toBeGreaterThan(1);
    expect(screen.getByRole('textbox', { name: 'Ask for another approval' }).matches(':disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    act_(() => now.update((p) => ({ ...p, nextRelease: 'edited' })));
    expect(now.project.nextRelease).toBe('edited');
    trouble();
    expect(screen.getByRole('textbox', { name: 'Ask for another approval' }).matches(':disabled')).toBe(false);
  });

  it.each(['release', 'revision'] as const)('lets no %s be asked for', async (what) => {
    await mount();
    trouble(AWAY);
    expect(settled(what)).toMatchObject({ how: { ok: false, why: expect.stringContaining(AWAY) }, asked: 0 });
  });

  it('leaves a commit to fail or not by itself, and releases again once it is back', async () => {
    await mount();
    trouble(AWAY);
    expect(settled('commit').asked).toBe(1);
    await mount();
    trouble(AWAY);
    trouble();
    expect(settled('release').asked).toBe(1);
  });
});

describe('a release or a commit that is asked for without the right', () => {
  it('is not sent', async () => {
    await mount(WHY);
    for (const what of ['commit', 'release', 'revision'] as const) expect(settled(what)).toMatchObject({ how: { ok: false, why: expect.stringContaining(WHY) }, asked: 0 });
  });
});

describe('a project read again after a change by somebody else', () => {
  it('is read only when it comes with that', async () => {
    await mount();
    post({ type: 'project', reason: 'external', session: 1, revision: 'r2', project: { ...project, nextRelease: 'theirs' }, folder: '/work/icd', user: 'Ann', readOnly: WHY } as ToWebview);
    expect(document.querySelector('.read-only-bar')!.textContent).toContain(WHY);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('keeps what it said when a right comes back, which only takes away why it was refused', async () => {
    await mount();
    act_(() => now.update((p) => ({ ...p, baselineLabel: 'mine' })));
    post({ type: 'project', reason: 'external', session: 1, revision: 'r2', project: { ...project, nextRelease: 'theirs' }, folder: '/work/icd', user: 'Ann' } as ToWebview);
    const said = now.notice;
    expect(said).toContain('The stored files changed');
    rights();
    expect(now.notice).toBe(said);
    rights(WHY);
    act_(() => now.update((p) => ({ ...p, nextRelease: 'mine' })));
    expect(now.notice).toBe(WHY);
    rights();
    expect(now.notice).toBeUndefined();
  });
});

describe('a right that is taken away', () => {
  const edit = () => act(() => void now.update((p) => ({ ...p, nextRelease: 'kept' })));

  it('leaves the edits, which can be copied out, and saved once it is back', async () => {
    await mount();
    edit();
    rights(WHY);
    expect(now.project.nextRelease).toBe('kept');
    expect(now.dirty).toBe(true);
    // Neither saved nor taken back.
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    act(() => { now.save(); now.undo(); });
    expect(posted.filter((m) => m.type === 'save')).toEqual([]);
    expect(now.project.nextRelease).toBe('kept');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(undo.getAttribute('aria-describedby')!)!.textContent).toBe(WHY);
    fireEvent.click(screen.getByRole('button', { name: 'Save a list of the edits…' }));
    const list = posted.find((m): m is Extract<ToHost, { type: 'export' }> => m.type === 'export')!;
    expect(list.name).toBe('unsaved-edits.txt');
    expect(list.text).toContain(`Next release: ${project.nextRelease} -> kept`);

    rights();
    expect(document.querySelector('.read-only-bar')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(posted.filter((m) => m.type === 'save').map((m) => wholeOf(m, project).nextRelease)).toEqual(['kept']);
  });

  it('keeps what is typed in the form of a guide', async () => {
    await mount();
    go('signals', 'add-signal');
    const name = screen.getAllByRole<HTMLInputElement>('textbox')[0];
    fireEvent.change(name, { target: { value: 'Typed in a guide' } });
    rights(WHY);
    expect(name.isConnected && name.value).toBe('Typed in a guide');
    expect(name.matches(':disabled')).toBe(true);
    rights();
    expect(name.isConnected && !name.matches(':disabled')).toBe(true);
  });

  /** The two boxes whose text is applied as they are left. Each is typed in, the right goes, and the box loses the focus, once. */
  const boxes: [string, () => HTMLInputElement, string][] = [
    ['a cell of the bindings', () => {
      go('software', 'ADC-1');
      fireEvent.doubleClick(document.querySelector('.bd-grid td[aria-label$=": not bound"]')!);
      return document.querySelector<HTMLInputElement>('.bd-grid input.bd-in')!;
    }, 'kept_name'],
    ['an ID on a bus', () => {
      go('messages', project.messages[1].id);
      const box = screen.getAllByRole<HTMLInputElement>('textbox', { name: /^Frame ID of/ })[0];
      act_(() => box.focus());
      return box;
    }, '0x1A'],
  ];
  const keptIn = (open: () => HTMLInputElement, text: string) => {
    const box = open();
    fireEvent.change(box, { target: { value: text } });
    rights(WHY);
    act_(() => box.blur());
    return box;
  };

  it.each(boxes)('keeps what is typed in %s, and applies it once the right is back', async (_box, open, text) => {
    await mount();
    const box = keptIn(open, text);
    expect(box.value).toBe(text);
    expect(now.dirty).toBe(false);
    expect(refused()).toBe(false);
    rights();
    expect(now.dirty).toBe(true);
    expect(JSON.stringify(now.project)).toContain(text);
  });

  it('asks before what is kept as an ID on a bus is left', async () => {
    await mount();
    keptIn(boxes[1][1], '0x1A');
    fireEvent.click(screen.getAllByRole('link', { name: /Health/ })[0]);
    await screen.findByRole('alertdialog', { name: 'Discard the edits?' });
  });

  // Signal bindings holds on to what was typed, by the place of the box, so nothing is asked there.
  it('keeps what is kept in a cell of the bindings while the page is left and come back to', async () => {
    await mount();
    keptIn(boxes[0][1], 'kept_name');
    const { navigate } = await import('../src/webview/lib/router');
    act_(() => navigate('health'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    act_(() => navigate('software', 'ADC-1'));
    expect([...document.querySelectorAll<HTMLInputElement>('input')].some((x) => x.value === 'kept_name') || document.body.textContent!.includes('kept_name')).toBe(true);
  });

  it.each(boxes)('does not put what is kept in %s over a value that somebody else stored meanwhile', async (_box, open, text) => {
    await mount();
    const box = keptIn(open, text);
    // The same box, changed by somebody else.
    const theirs = text === '0x1A' ? '0x2B' : 'their_name';
    const changed = JSON.parse(JSON.stringify(project)) as Project;
    if (text === '0x1A') {
      const id = box.getAttribute('aria-label')!.split(' ').pop()!;
      changed.realizations.flatMap((r) => r.frames).find((f) => f.id === id)!.address = theirs;
    } else {
      const s = changed.signals.find((x) => box.getAttribute('aria-label')!.includes(x.name))!;
      const adc = changed.devices.find((d) => d.id === 'ADC-1')!;
      changed.mappings = [...changed.mappings.filter((m) => !(m.signalId === s.id && m.device === adc.id)), { signalId: s.id, device: adc.id, variable: theirs, type: '', requirement: '', frameId: 'ICD-PHY-0301-F1' }];
    }
    post({ type: 'project', reason: 'external', session: 1, revision: 'r2', project: changed, folder: '/work/icd', user: 'Ann', readOnly: WHY } as ToWebview);
    rights();
    expect(now.dirty).toBe(false);
    expect(box.isConnected && box.value).toBe(text);
    expect(document.body.textContent).toContain(`Somebody else changed this to ${theirs}. What you typed is not applied.`);
    act_(() => box.focus());
    act_(() => box.blur());
    expect(now.dirty).toBe(false);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(now.dirty).toBe(true);
    expect(JSON.stringify(now.project)).toContain(text);
  });

  it('keeps what is typed in an open form, switched off', async () => {
    await mount();
    go('signals');
    fireEvent.click(screen.getByRole('button', { name: 'Quick add: basics only' }));
    const name = screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' });
    fireEvent.change(name, { target: { value: 'Typed before' } });
    rights(WHY);
    expect(name.isConnected && name.value).toBe('Typed before');
    expect(name.matches(':disabled')).toBe(true);
  });
});

describe('a form of the LRU-first workflow that is open as the right goes away', () => {
  /** What is in the boxes of a form. */
  const typedIn = (box: Element) => [...box.querySelectorAll<HTMLInputElement>('input, select, textarea')].map((x) => (x.type === 'checkbox' || x.type === 'radio' ? String(x.checked) : x.value));
  /** What a person can leave: the innermost thing around each button that leaves. */
  const boxes = () => [...document.querySelectorAll('.work button, dialog button')].filter(leaves).map((b) => b.closest('form, dialog, [role="alertdialog"], section, .callout, .edit-bar, .panel')!);

  // Every form that a control of these screens opens is found by opening it, so the next one is tried too.
  it('keeps what was typed, is off but for what looks, and can be left', async () => {
    await mount(undefined, wide);
    const seen = new Set<string>();
    const wrong: string[] = [];
    const found: string[] = [];
    for (const [to, param, target] of NEW_ROUTES.filter(([x]) => !['software', 'code', 'baselines', 'changes'].includes(x))) {
      rights();
      go(to, param, target);
      for (const step of open().map(stepTo)) {
        const key = kind(to, step[0]);
        // An export and a report write a file and change nothing, so their forms stay on.
        if (seen.has(key) || !/^button (?!Export|Generate latency report)/.test(step[0])) continue;
        seen.add(key);
        const start = () => { rights(); go(to, param, target); const e = at(step); if (e) use(e); return boxes().at(-1); };
        const box = start();
        if (!box) continue;
        const what = `${to} ${param ?? ''}: ${step[0]}`;
        // The first box that takes text, and then the right goes.
        const text = [...box.querySelectorAll<HTMLInputElement>('input, textarea')].find((x) => !x.matches(':disabled') && ['text', 'textarea'].includes(x.type));
        if (text) fireEvent.change(text, { target: { value: 'typed' } });
        const before = typedIn(box);
        rights(WHY);
        if (!box.isConnected) { wrong.push(`${what}: it went with the right`); continue; }
        found.push(what);
        if (JSON.stringify(typedIn(box)) !== JSON.stringify(before)) wrong.push(`${what}: what was typed changed`);
        if (text && !text.matches(':disabled')) wrong.push(`${what}: its boxes are on`);
        for (const b of box.querySelectorAll('[type="submit"], .btn.primary, .btn.danger')) if (!b.matches(':disabled')) wrong.push(`${what}: ${b.textContent} is on`);
        for (const b of box.querySelectorAll('fieldset:disabled')) if (b.getAttribute('title') !== WHY && !b.parentElement!.closest(`fieldset[title="${WHY}"]`)) wrong.push(`${what}: no reason is given`);
        const leave = [...box.querySelectorAll('button')].filter(leaves).at(-1)!;
        if (leave.matches(':disabled')) { wrong.push(`${what}: ${leave.textContent} is off`); continue; }
        fireEvent.click(leave);
        if (box.isConnected && [...box.querySelectorAll('button')].some(leaves)) wrong.push(`${what}: ${leave.textContent} does not leave`);
        if (refused()) wrong.push(`${what}: leaving it was refused`);
      }
    }
    expect(wrong).toEqual([]);
    expect(found.length).toBeGreaterThan(20);
  }, 300_000);
});

describe('what only looks on the screens of the LRU-first workflow', () => {
  const button = (name: string | RegExp) => screen.getAllByRole('button', { name })[0];
  const [adahrs, fcc] = wide.records!.interfaces;

  it('stays on: search, filters, folds, comparisons and exports', async () => {
    await mount(WHY, wide);
    const on: [NonNullable<typeof NEW_ROUTES[number]>, (string | RegExp)[]][] = [
      [['descriptions', undefined, { interface: adahrs.id, revision: adahrs.revisions[0].id, tab: 'sends' }], ['Collapse all', 'Collapse words and frames', /^Contents of port/, /^Details of label/]],
      [['descriptions', undefined, { interface: adahrs.id, revision: adahrs.revisions[1].id, tab: 'revisions' }], ['Update supplier ICD', /^Export /, /^Upgrade LRUs to/]],
      [['devices', 'FCC-A'], ['Upgrade LRUs', /^Show messages for/, 'Choose endpoints', /^Take Flight software off/, /^Subscribed/, /^Available/, /^Unavailable/]],
      [['buses', 'CAN-A'], ['Export DBC', 'Bus types']],
      [['endpoints', 'ICD-TGT-0001'], ['Export CSV…', /^Open, /, 'All', /^Details of/]],
    ];
    for (const [[to, param, target], names] of on) {
      go(to, param, target);
      for (const name of names) expect(button(name).matches(':disabled'), `${to}: ${name}`).toBe(false);
    }
    go('devices', 'FCC-A');
    expect(screen.getByLabelText('Search messages').matches(':disabled')).toBe(false);
  });

  it('says why at what edits', async () => {
    await mount(WHY, wide);
    const off: [NonNullable<typeof NEW_ROUTES[number]>, (string | RegExp)[]][] = [
      [['descriptions', undefined, { interface: adahrs.id, revision: adahrs.revisions[1].id, tab: 'sends' }], [/^Add word on/, /^Add frame on/, /^Duplicate label/]],
      [['descriptions', undefined, { interface: fcc.id, revision: fcc.revisions[1].id, tab: 'needs' }], ['Add a need', /^Edit need/]],
      [['descriptions', undefined, { show: 'new' }], ['Import package']],
      [['devices', 'FCC-A'], ['Change group', /^Change source of/, /^\+ Add variable, /, '+ Add endpoint…']],
      [['buses'], ['Add connection']],
      [['endpoints'], ['+ Add endpoint…']],
      [['endpoints', 'ICD-TGT-0001', { device: wide.devices.find((d) => d.id === 'FCC-A')!.uid ?? 'FCC-A' }], [/^\+ Add variable, /, 'Fill many…', 'Read a list…']],
    ];
    for (const [[to, param, target], names] of off) {
      go(to, param, target);
      for (const name of names) {
        expect(button(name).matches(':disabled'), `${to}: ${name}`).toBe(true);
        expect(button(name).closest('fieldset:disabled')!.getAttribute('title'), `${to}: ${name}`).toBe(WHY);
      }
    }
  });

  it('compares a similar signal while its reuse is off', async () => {
    await mount(undefined, wide);
    go('descriptions', undefined, { interface: adahrs.id, revision: adahrs.revisions[1].id, tab: 'sends' });
    fireEvent.click(button(/^Add word on/));
    fireEvent.change(screen.getByLabelText('Name of the new signal'), { target: { value: 'Calibrated Airspeed' } });
    rights(WHY);
    expect(button(/^Reuse existing definition/).matches(':disabled')).toBe(true);
    expect(button('Create independent definition').matches(':disabled')).toBe(true);
    fireEvent.click(button(/^Compare with/));
    expect(screen.getByRole('heading', { name: /^Compare with/ })).toBeTruthy();
    expect((screen.getByLabelText('Name of the new signal') as HTMLInputElement).value).toBe('Calibrated Airspeed');
    // The right comes back, and the form goes on where it was.
    rights();
    expect(button('Save').matches(':disabled')).toBe(false);
  });
});

describe('the page of a guide that has been applied', () => {
  it('offers no Undo without the right, and says why', async () => {
    await mount();
    const { Applied } = await import('../src/webview/components/guided/Guided');
    const { ProjectProvider } = await import('../src/webview/model/store');
    cleanup();
    const guide = { current: () => ({ applied: { project: undefined } }) } as never;
    render(<ProjectProvider><Applied guide={guide} title="Done" undo="Undo this signal" actions={null}>{null}</Applied></ProjectProvider>);
    post({ type: 'project', reason: 'load', session: 1, revision: 'r1', project, folder: '/work/icd', user: 'Ann', readOnly: WHY } as ToWebview);
    expect(screen.getByRole('button', { name: 'Undo this signal' }).matches(':disabled')).toBe(true);
    expect(document.body.textContent).toContain(WHY);
  });
});

describe('Topology without the right to edit (#372)', () => {
  it('opens the overview from Philosophy, where Add bus is off and says why', async () => {
    const p: Project = { ...project, devices: project.devices.map((d, i) => ({ ...d, subsystemId: i % 2 ? 'flight' : 'air' })) };
    await mount(WHY, p);
    go('philosophy');
    fireEvent.click(screen.getByRole('link', { name: 'Whole aircraft by subsystem' }));
    expect(screen.getByTestId('overview-canvas')).toBeTruthy();
    const add = screen.getByRole<HTMLButtonElement>('button', { name: 'Add bus' });
    expect(add.closest('fieldset')).toMatchObject({ disabled: true, title: WHY });
    rights();
    expect(add.closest('fieldset')!.disabled).toBe(false);
  });
});
