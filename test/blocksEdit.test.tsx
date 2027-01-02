import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addPort, removeBlock, renameBlock, setOrder, setRate } from '../src/core/blocks/edit';
import { blockById, childrenOf, portById } from '../src/core/blocks/find';
import { mergeProjects } from '../src/core/commits';
import { Shell } from '../src/webview/App';
import { drawingOf } from '../src/webview/components/blocks/drawing';
import { candidates, withPlaces } from '../src/webview/components/blocks/editing';
import { currentRoute } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, SoftwareBlock } from '../src/core/model/types';
import type { ToWebview } from '../src/storage/messages';
import { BLOCK, PORT, withBlocks } from './blocks/fixture';

/* Issue 441: the block diagram is edited. Each act of a person is one step of Undo. */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }

const open = (hash = `#/blocks?block=${BLOCK.exec}`, project: Project = withBlocks()) => {
  act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  return render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
};
const main = () => within(screen.getByRole('main'));
const button = (name: string | RegExp) => main().getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const shape = (name: RegExp) => within(main().getByRole('group', { name: /^Diagram/ })).getByRole('button', { name }) as unknown as HTMLElement;
const key = (on: Element, k: string, more: object = {}) => { act(() => { fireEvent.keyDown(on, { key: k, ...more }); }); };
const focus = (el: HTMLElement) => { act(() => { el.focus(); }); return el; };
const type = (box: HTMLElement, value: string) => { fireEvent.change(box, { target: { value } }); };
/** A field of the small form above the diagram. The inspector has fields of the same names. */
const asked = (name: string | RegExp) => within(main().getByRole('dialog')).getByRole('textbox', { name }) as HTMLInputElement;
const field = (name: string | RegExp) => main().getByRole('textbox', { name }) as HTMLInputElement;
const alert = () => main().getAllByRole('alert').map((x) => x.textContent).join(' ');
const inside = (p = store.project) => childrenOf(p, BLOCK.exec).map((b) => b.name).sort();
const places = () => store.project.blockPlaces?.find((x) => x.id === BLOCK.exec)?.at ?? {};
const go = (item: string) => act(() => { window.location.hash = `#/blocks?block=${BLOCK.exec}&item=${item}`; window.dispatchEvent(new HashChangeEvent('hashchange')); });
const undo = () => act(() => { store.undo(); });
const free = (): Project => ({ ...withBlocks(), blockPlaces: [] });

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('adding', () => {
  it('adds a block by keyboard, in one step of Undo, and goes to it', () => {
    open();
    const before = store.project;
    press('Add block');
    expect(document.activeElement).toBe(asked('Name'));
    type(asked('Name'), 'filter_two');
    fireEvent.submit(asked('Name').closest('form')!);
    expect(inside()).toContain('filter_two');
    expect(store.edits).toBe(1);
    const added = childrenOf(store.project, BLOCK.exec).find((b) => b.name === 'filter_two')!;
    expect(currentRoute().target).toMatchObject({ item: added.id });
    expect(document.activeElement).toBe(shape(/^filter_two/));
    expect(main().getByText('Added block filter_two. Undo takes it back.')).toBeTruthy();
    undo();
    expect(store.project).toBe(before);
  });

  it('says why a name is refused, beside the form, and changes nothing', () => {
    open();
    press('Add block');
    type(asked('Name'), 'monitor');
    fireEvent.submit(asked('Name').closest('form')!);
    expect(alert()).toMatch(/There is a block monitor in the same place already/);
    expect(asked('Name').value).toBe('monitor');
    expect(store.edits).toBe(0);
  });

  it('adds the first block of a project, and a port to it', () => {
    open('#/blocks', { ...withBlocks(), blocks: undefined, blockPlaces: undefined, blockTypes: undefined });
    press('Add block');
    type(asked('Name'), 'exec');
    fireEvent.submit(asked('Name').closest('form')!);
    type(field('Port name'), 'pitch');
    press('Add port');
    expect(store.project.blocks![0].ports).toMatchObject([{ name: 'pitch', direction: 'in', type: { base: 'double' } }]);
    expect(store.edits).toBe(2);
  });

  it('stores the places of all blocks with the first edit inside a parent, as they were drawn', () => {
    open(undefined, free());
    const drawn = Object.fromEntries(drawingOf(store.project, BLOCK.exec).boxes.map((b) => [b.id, { x: b.x, y: b.y }]));
    expect(store.edits).toBe(0);
    expect(places()).toEqual({});
    press('Add block');
    type(asked('Name'), 'last');
    fireEvent.submit(asked('Name').closest('form')!);
    expect(places()).toMatchObject(drawn);
    expect(store.edits).toBe(1);
    // Looking stores nothing, and what is no parent has no places.
    expect(withPlaces(free(), BLOCK.filter).blockPlaces).toEqual([]);
  });
});

describe('changing values', () => {
  it('takes a field over on Enter, keeps what is typed while the project changes, and says a refusal under it', () => {
    open();
    go(BLOCK.monitor);
    type(field('Rate in Hz'), '50');
    act(() => { store.update((p) => ({ ...p })); });
    expect(field('Rate in Hz').value).toBe('50');
    key(field('Rate in Hz'), 'Enter');
    expect(blockById(store.project, BLOCK.monitor)!.rateHz).toBe(50);
    type(field('Rate in Hz'), '-1');
    key(field('Rate in Hz'), 'Enter');
    expect(alert()).toContain('A rate is a number above 0, in Hz.');
    expect(field('Rate in Hz').value).toBe('-1');
    key(field('Rate in Hz'), 'Escape');
    expect(field('Rate in Hz').value).toBe('50');
  });

  it('sets what a port has: name, place, type, unit, optional, first value', () => {
    open();
    go(PORT.value);
    const port = () => portById(store.project, PORT.value)!;
    type(field('Port name'), 'height');
    fireEvent.blur(field('Port name'));
    fireEvent.change(main().getByRole('combobox', { name: 'Data type' }), { target: { value: 'float' } });
    type(field('Unit'), 'm');
    key(field('Unit'), 'Enter');
    fireEvent.click(main().getByRole('checkbox', { name: /^Optional/ }));
    type(field('First value'), '3');
    key(field('First value'), 'Enter');
    expect(port()).toMatchObject({ name: 'height', type: { base: 'float', unit: 'm' }, optional: true, initial: '3' });
    fireEvent.click(main().getByRole('checkbox', { name: /^Delay/ }));
    expect(port().delayed).toBeUndefined();
    press('Remove line');
    expect(port().from).toBeUndefined();
  });

  it('asks by the menu for a rate, an order and a name, and gives the keyboard back', () => {
    open();
    const monitor = focus(shape(/^monitor/));
    key(monitor, 'F10', { shiftKey: true });
    fireEvent.click(main().getByRole('menuitem', { name: 'Set order…' }));
    const box = asked(/^Order\./);
    expect(document.activeElement).toBe(box);
    type(box, '2');
    fireEvent.submit(box.closest('form')!);
    expect(blockById(store.project, BLOCK.monitor)!.order).toBe(2);
    expect(document.activeElement).toBe(shape(/^monitor/));
    key(shape(/^monitor/), 'F2');
    type(asked('Name'), 'watch');
    fireEvent.submit(asked('Name').closest('form')!);
    expect(blockById(store.project, BLOCK.monitor)!.name).toBe('watch');
    fireEvent.contextMenu(shape(/^watch/));
    fireEvent.click(main().getByRole('menuitem', { name: 'Clear order' }));
    expect(blockById(store.project, BLOCK.monitor)!.order).toBeUndefined();
    expect(store.edits).toBe(3);
  });
});

describe('joining', () => {
  const without = (port: string): Project => {
    const p = withBlocks();
    return { ...p, blocks: p.blocks!.map((b) => ({ ...b, ports: b.ports.map((x) => { if (x.id !== port) return x; const { from: _from, delayed: _delayed, rateChange: _rate, ...rest } = x; return rest; }) })) };
  };

  it('joins by keyboard: J on a port of the parent, then a port from the list that fits', () => {
    open(undefined, without(PORT.pitch));
    key(focus(shape(/^pitch, in port/)), 'j');
    const dialog = within(main().getByRole('dialog'));
    const fits = within(dialog.getByRole('list', { name: 'Ports that fit' }));
    expect(fits.getByRole('button', { name: 'nav_filter.pitch' }).parentElement!.textContent).toContain('double');
    expect(dialog.getByRole('list', { name: 'Ports that do not fit' }).textContent).toMatch(/has a line already|joined already|differ/);
    fireEvent.click(fits.getByRole('button', { name: 'nav_filter.pitch' }));
    expect(portById(store.project, PORT.pitch)!.from).toBe(PORT.execPitch);
    expect(store.edits).toBe(1);
    expect(main().queryByRole('dialog')).toBeNull();
    expect(document.activeElement?.getAttribute('data-key')).toBe(`line ${PORT.pitch}`);
  });

  it('joins from the end of a line too', () => {
    open(undefined, without(PORT.pitch));
    go(PORT.pitch);
    press('Join from…');
    fireEvent.click(within(main().getByRole('dialog')).getByRole('button', { name: 'exec.pitch' }));
    expect(portById(store.project, PORT.pitch)!.from).toBe(PORT.execPitch);
  });

  it('says for each port that does not fit why, also that a line to itself needs a delay', () => {
    const all = candidates(withBlocks(), BLOCK.exec, PORT.execPitch);
    expect(all.length).toBeGreaterThan(0);
    for (const x of all.filter((c) => c.why !== undefined)) expect(x.why).toMatch(/\.$/);
    const own = candidates(withBlocks(), BLOCK.exec, PORT.altitude).find((x) => x.text.startsWith('nav_filter.'))!;
    expect(own.why).toBeTruthy();
  });

  it('joins by a drag from port to port, and says why a drag is refused', () => {
    open(undefined, without(PORT.pitch));
    const frame = main().getByRole('group', { name: /^Diagram/ });
    frame.querySelector('svg')!.getBoundingClientRect = () => ({ left: 0, top: 0 }) as DOMRect;
    const drag = (from: string, to: string) => {
      const end = (id: string) => frame.querySelector(`[data-join][data-item="${id}"]`)!;
      const pointer = (on: Element, kind: string, x: number, buttons: number) => fireEvent(on, new MouseEvent(kind, { bubbles: true, clientX: x, clientY: 0, button: 0, buttons }));
      act(() => { pointer(end(from), 'pointerdown', 0, 1); pointer(end(to), 'pointermove', 90, 1); pointer(end(to), 'pointerup', 90, 0); });
    };
    // Taken at the end: the line still goes from the one that makes the value.
    drag(PORT.pitch, PORT.execPitch);
    expect(portById(store.project, PORT.pitch)!.from).toBe(PORT.execPitch);
    drag(PORT.execPitch, PORT.value);
    expect(alert()).toMatch(/line/);
    expect(store.edits).toBe(1);
  });
});

describe('removing', () => {
  it('shows what goes with a block before it goes, and Undo brings all back', () => {
    open();
    const before = store.project;
    key(focus(shape(/^monitor/)), 'Delete');
    const dialog = within(main().getByRole('alertdialog', { name: 'Remove block monitor?' }));
    expect(dialog.getByText(/^The line from nav_filter\.baro_alt to monitor\.value/)).toBeTruthy();
    expect(store.edits).toBe(0);
    fireEvent.click(dialog.getByRole('button', { name: 'Keep it' }));
    expect(document.activeElement).toBe(shape(/^monitor/));
    key(shape(/^monitor/), 'Delete');
    press('Remove');
    expect(inside()).toEqual(['modes', 'nav_filter']);
    expect(store.edits).toBe(1);
    expect(document.activeElement?.className).toContain('cv-scroll');
    undo();
    expect(store.project).toBe(before);
  });

  it('removes several at once, in one step, and a line without asking', () => {
    open();
    fireEvent.click(shape(/^monitor/));
    fireEvent.click(shape(/^modes/), { shiftKey: true });
    expect(main().getByText('2 blocks selected')).toBeTruthy();
    key(focus(shape(/^modes/)), 'Delete');
    press('Remove');
    expect(inside()).toEqual(['nav_filter']);
    expect(store.edits).toBe(1);
    undo();
    go(PORT.value);
    key(focus(shape(/^Line from nav_filter\.baro_alt/)), 'Delete');
    expect(main().queryByRole('alertdialog')).toBeNull();
    expect(portById(store.project, PORT.value)!.from).toBeUndefined();
  });
});

describe('moving', () => {
  it('moves by keyboard in one step of Undo, and is no change of the design', () => {
    open();
    const before = store.project;
    const monitor = focus(shape(/^monitor/));
    key(monitor, 'm');
    key(monitor, 'ArrowDown');
    key(monitor, 'ArrowDown', { shiftKey: true });
    expect(store.edits).toBe(0);
    key(monitor, 'Enter');
    const was = before.blockPlaces![0].at[BLOCK.monitor];
    expect(places()[BLOCK.monitor]).toEqual({ x: was.x, y: was.y + 60 });
    expect(places()[BLOCK.filter]).toEqual(before.blockPlaces![0].at[BLOCK.filter]);
    expect(store.edits).toBe(1);
    // Only what is beside the design differs, which is on no list of changes.
    const { blockPlaces: _was, ...design } = before;
    const { blockPlaces: _is, ...now } = store.project;
    expect(Object.keys(now).filter((k) => now[k as keyof typeof now] !== design[k as keyof typeof design])).toEqual([]);
  });

  it('moves all that are selected together', () => {
    open();
    const was = Object.fromEntries(drawingOf(store.project, BLOCK.exec).boxes.map((b) => [b.id, { x: b.x, y: b.y }]));
    fireEvent.click(shape(/^monitor/));
    fireEvent.click(shape(/^modes/), { shiftKey: true });
    const modes = focus(shape(/^modes/));
    key(modes, 'm');
    key(modes, 'ArrowRight');
    key(modes, 'Enter');
    for (const id of [BLOCK.monitor, BLOCK.modes]) expect(places()[id]).toEqual({ x: was[id].x + 10, y: was[id].y });
  });

  it('arranges all, or only the selected ones', () => {
    const p = withBlocks();
    const far = { ...p, blockPlaces: [{ id: BLOCK.exec, at: { [BLOCK.filter]: { x: 0, y: 0 }, [BLOCK.monitor]: { x: 3000, y: 900 }, [BLOCK.modes]: { x: 40, y: 2000 } } }] };
    open(undefined, far);
    expect(button('Arrange selected')).toHaveProperty('disabled', true);
    fireEvent.click(shape(/^monitor/));
    press('Arrange selected');
    expect(places()[BLOCK.monitor].x).toBeLessThan(1500);
    expect(places()[BLOCK.modes]).toEqual({ x: 40, y: 2000 });
    press('Arrange');
    expect(places()[BLOCK.modes].y).toBeLessThan(1000);
    expect(store.edits).toBe(2);
  });
});

describe('what the hand meant', () => {
  const frame = () => main().getByRole('group', { name: /^Diagram/ });
  const item = (name: string) => main().getByRole('menuitem', { name });

  it('offers to remove the line, and not its port, by a right click on the words of a line', () => {
    open();
    const words = frame().querySelector(`.bk-sign[data-item="${PORT.value}"]`)!;
    fireEvent.contextMenu(words);
    expect(main().queryByRole('menuitem', { name: 'Remove port' })).toBeNull();
    fireEvent.click(item('Remove line'));
    expect(portById(store.project, PORT.value)).toBeTruthy();
    expect(portById(store.project, PORT.value)!.from).toBeUndefined();
  });

  it('asks for the port, and not for its block, when a port is selected and Delete is pressed', () => {
    open();
    const mark = (id: string) => frame().querySelector(`.bk-port[data-item="${id}"]`)!;
    fireEvent.click(mark(PORT.mode));
    key(focus(shape(/^modes/)), 'Delete');
    expect(main().getByRole('alertdialog', { name: 'Remove port mode?' })).toBeTruthy();
    press('Keep it');
    // A port that has a line is selected together with it, and the keyboard goes there.
    fireEvent.click(mark(PORT.modesAlarm));
    expect(document.activeElement?.getAttribute('data-key')).toBe(`line ${PORT.modesAlarm}`);
    key(focus(shape(/^modes/)), 'Delete');
    expect(main().getByRole('alertdialog', { name: 'Remove block modes?' })).toBeTruthy();
    press('Keep it');
    key(focus(shape(/^monitor/)), 'Delete');
    expect(main().getByRole('alertdialog', { name: 'Remove block monitor?' })).toBeTruthy();
  });

  it('makes one step of Undo for each port that is added by Enter in the same box', () => {
    open();
    go(BLOCK.monitor);
    const box = focus(field('Port name'));
    for (const name of ['one', 'two']) { type(box, name); key(box, 'Enter'); }
    expect(store.edits).toBe(2);
    undo();
    expect(blockById(store.project, BLOCK.monitor)!.ports.map((x) => x.name)).toContain('one');
    expect(blockById(store.project, BLOCK.monitor)!.ports.map((x) => x.name)).not.toContain('two');
  });

  it('no longer says that Undo takes it back once it was taken back', () => {
    open();
    go(BLOCK.monitor);
    type(field('Port name'), 'one');
    press('Add port');
    expect(main().getByText(/^Added port one/)).toBeTruthy();
    undo();
    expect(main().queryByText(/^Added port one/)).toBeNull();
  });

  it('shows again what goes with a block when somebody has changed that meanwhile', () => {
    open();
    key(focus(shape(/^monitor/)), 'Delete');
    act(() => { store.update((p) => { const r = addPort(p, BLOCK.monitor, { name: 'late', direction: 'in' }); return 'refused' in r ? p : r.project; }); });
    press('Remove');
    expect(blockById(store.project, BLOCK.monitor)).toBeTruthy();
    const dialog = main().getByRole('alertdialog', { name: 'Remove block monitor?' });
    expect(dialog.textContent).toContain('The project has changed since this was shown.');
    expect(dialog.textContent).toContain('Port monitor.late');
    press('Remove');
    expect(blockById(store.project, BLOCK.monitor)).toBeUndefined();
  });

  it('opens the parent around it when the open parent is removed', () => {
    open();
    press('Remove block');
    press('Remove');
    expect(store.project.blocks).toBeUndefined();
    expect(currentRoute().target?.block).toBeUndefined();
    expect(main().queryByText(/not in the project any more/)).toBeNull();
  });

  it('shows the lines that go before a block is taken out of its parent, and stores the places around it', () => {
    const p = free();
    const outer: SoftwareBlock = { id: 'ICD-BLK-100009', name: 'outer', kind: 'parent', ports: [] };
    const side: SoftwareBlock = { id: 'ICD-BLK-100010', name: 'side', kind: 'code', parent: outer.id, ports: [] };
    open(undefined, { ...p, blocks: [...p.blocks!.map((b) => (b.id === BLOCK.exec ? { ...b, parent: outer.id } : b)), outer, side] });
    const before = store.project;
    fireEvent.contextMenu(shape(/^monitor/));
    fireEvent.click(item('Take out of parent'));
    const dialog = main().getByRole('alertdialog', { name: 'Take block monitor out of exec?' });
    expect(dialog.textContent).toContain('The line from nav_filter.baro_alt to monitor.value.');
    expect(store.edits).toBe(0);
    press('Take out');
    expect(blockById(store.project, BLOCK.monitor)!.parent).toBe(outer.id);
    expect(Object.keys(store.project.blockPlaces!.find((x) => x.id === outer.id)!.at)).toEqual([BLOCK.exec, side.id].sort());
    expect(store.edits).toBe(1);
    undo();
    expect(store.project).toBe(before);
  });

  it('keeps the keyboard at its block when the order changes, and at the one that several were moved by', () => {
    open();
    const filter = focus(shape(/^nav_filter/));
    act(() => { store.update((p) => { const r = setOrder(p, BLOCK.filter, 9); return 'refused' in r ? p : r.project; }); });
    expect(document.activeElement?.getAttribute('data-key')).toBe(`block ${BLOCK.filter}`);
    expect(filter.isConnected).toBe(true);
    fireEvent.click(shape(/^monitor/));
    fireEvent.click(shape(/^modes/), { shiftKey: true });
    const modes = focus(shape(/^modes/));
    key(modes, 'm');
    key(modes, 'ArrowRight');
    key(modes, 'Enter');
    expect(document.activeElement).toBe(shape(/^modes/));
  });

  it('moves nothing, and stores nothing, when the block was removed during the move', () => {
    open(undefined, free());
    const monitor = focus(shape(/^monitor/));
    key(monitor, 'm');
    key(monitor, 'ArrowRight');
    act(() => { store.update((p) => { const r = removeBlock(p, BLOCK.monitor); return 'refused' in r ? p : r.project; }); });
    key(shape(/^modes/), 'Enter');
    expect(places()).toEqual({});
    expect(store.edits).toBe(1);
    expect(alert()).toContain('What was moved is not there any more.');
  });

  it('puts a move back when the other view is chosen before it was set down', () => {
    open();
    const at = () => shape(/^monitor/).getAttribute('transform');
    const was = at();
    key(focus(shape(/^monitor/)), 'm');
    key(shape(/^monitor/), 'ArrowRight');
    expect(at()).not.toBe(was);
    press('List');
    press('Diagram');
    expect(at()).toBe(was);
    expect(store.edits).toBe(0);
  });
});

describe('without the right to edit', () => {
  it('offers none of the actions and says why', async () => {
    const why = 'You can read this project. Editing needs the right to edit.';
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: () => {} }));
    vi.resetModules();
    const fresh = await import('../src/webview/model/store');
    const app = await import('../src/webview/App');
    act(() => { window.location.hash = `#/blocks?block=${BLOCK.exec}&item=${BLOCK.monitor}`; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    let now!: ReturnType<typeof useProject>;
    const Now = () => { now = fresh.useProject(); return null; };
    render(<fresh.ProjectProvider><Now /><app.Shell /></fresh.ProjectProvider>);
    act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type: 'project', reason: 'load', session: 1, revision: 'r1', project: withBlocks(), folder: '/work/icd', name: 'icd', kind: 'folder', user: 'Ann', readOnly: why } as ToWebview })));
    vi.unstubAllGlobals();
    for (const name of ['Add block', 'Arrange', 'Arrange selected', 'Remove block', 'Add port', 'Put into a new parent', 'Move to', 'Copy', 'Paste', 'Duplicate']) expect(button(name).matches(':disabled'), name).toBe(true);
    expect(field('Rate in Hz').matches(':disabled')).toBe(true);
    const monitor = shape(/^monitor/);
    key(monitor, 'Delete');
    key(monitor, 'm');
    fireEvent.contextMenu(monitor);
    expect(main().queryByRole('alertdialog')).toBeNull();
    expect(main().queryByRole('menu')).toBeNull();
    expect(main().queryByText(/^Moving\./)).toBeNull();
    expect(screen.getAllByText(why, { exact: false }).length).toBeGreaterThan(0);
    for (const k of ['c', 'v', 'd']) key(monitor, k, { ctrlKey: true });
    act(() => { fireEvent.click(button('Types')); });
    for (const name of ['Add type']) expect(button(name).matches(':disabled'), name).toBe(true);
    act(() => { fireEvent.click(main().getByRole('button', { name: 'Mode' })); });
    for (const name of ['Remove type', 'Add value', 'Remove value Active']) expect(button(name).matches(':disabled'), name).toBe(true);
    expect(now.edits).toBe(0);
  });
});

describe('two people', () => {
  it('keeps both edits when each changed one block, and both stored the places', () => {
    const base = free();
    const first = (p: Project, edit: (q: Project) => ReturnType<typeof renameBlock>) => {
      const r = edit(withPlaces(p, BLOCK.exec));
      if ('refused' in r) throw new Error(r.refused);
      return r.project;
    };
    const ours = first(base, (p) => renameBlock(p, BLOCK.monitor, 'watch'));
    const theirs = first(base, (p) => setRate(p, BLOCK.modes, 50));
    const { merged, conflicts } = mergeProjects(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(blockById(merged, BLOCK.monitor)!.name).toBe('watch');
    expect(blockById(merged, BLOCK.modes)!.rateHz).toBe(50);
    expect(Object.keys(merged.blockPlaces![0].at)).toHaveLength(3);
  });
});
