import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blockById, blocksOf, childrenOf, portById } from '../src/core/blocks/find';
import { Shell } from '../src/webview/App';
import { currentRoute } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { BLOCK, PORT, TYPE, withBlocks } from './blocks/fixture';

/* Issue 441: types, parameters of call ports, the LRUs of a root, several blocks, a new parent, moves and copies. */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }

const open = (hash = `#/blocks?block=${BLOCK.exec}`, project: Project = withBlocks()) => {
  act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  return render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
};
const main = () => within(screen.getByRole('main'));
const button = (name: string | RegExp) => main().getByRole('button', { name });
const press = (name: string | RegExp) => act(() => { fireEvent.click(button(name)); });
const diagram = () => within(main().getByRole('group', { name: /^Diagram/ }));
const shape = (name: RegExp) => diagram().getByRole('button', { name }) as unknown as HTMLElement;
const key = (on: Element, k: string, more: object = {}) => { act(() => { fireEvent.keyDown(on, { key: k, ...more }); }); };
const focus = (el: HTMLElement) => { act(() => { el.focus(); }); return el; };
const write = (box: HTMLElement, value: string) => { act(() => { fireEvent.change(box, { target: { value } }); }); };
const field = (name: string | RegExp) => main().getByRole('textbox', { name }) as HTMLInputElement;
const enter = (name: string | RegExp, value: string) => { write(field(name), value); key(field(name), 'Enter'); };
const choose = (name: string | RegExp, value: string) => write(main().getByRole('combobox', { name }), value);
const dialog = () => within(main().getByRole('dialog'));
const submit = (box: HTMLElement) => { act(() => { fireEvent.submit(box.closest('form')!); }); };
const alert = () => main().queryAllByRole('alert').map((x) => x.textContent).join(' ');
const undo = () => act(() => { store.undo(); });
const names = (parent: string) => childrenOf(store.project, parent).map((b) => b.name).sort();
const typeOf = (id: string) => store.project.blockTypes!.find((t) => t.id === id)!;
const pick = (name: RegExp, more = false) => act(() => { fireEvent.click(shape(name), { shiftKey: more }); });

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const openTypes = (project?: Project) => { open(undefined, project); press('Types'); };
const select = (name: string) => act(() => { fireEvent.click(within(main().getByRole('table', { name: 'Types' })).getByRole('button', { name })); });

describe('the types', () => {
  it('makes a struct with a member of another struct, one step of Undo for each act', () => {
    openTypes();
    write(field('Name of the new type'), 'Fix');
    submit(field('Name of the new type'));
    const made = () => store.project.blockTypes!.find((t) => t.name === 'Fix')!;
    expect(store.edits).toBe(1);
    write(field('Name of the new member'), 'from_filter');
    press('Add member');
    choose('Data type of member from_filter', TYPE.navState);
    expect(made().members).toMatchObject([{ name: 'from_filter', type: { base: TYPE.navState } }]);
    enter('Length of the array of member from_filter', '4');
    expect(made().members![0].type).toEqual({ base: TYPE.navState, length: 4 });
    expect(store.edits).toBe(4);
    undo();
    expect(made().members![0].type).toEqual({ base: TYPE.navState });
    press('Remove member from_filter');
    expect(made().members).toEqual([]);
    expect(document.activeElement).toBe(field('Name of the new member'));
  });

  it('shows where a type is used, and says why it cannot be removed', () => {
    openTypes();
    select('Mode');
    const used = within(main().getByRole('list', { name: 'Where Mode is used' })).getAllByRole('listitem').map((x) => x.textContent);
    expect(used).toEqual(['port modes.mode', 'the chart of modes']);
    press('Remove type');
    expect(alert()).toContain('Type Mode is in use, so it cannot be removed. It is used by port modes.mode');
    press('Remove value Active');
    expect(alert()).toContain('Value Active is in use, so it cannot be removed. It is used by the chart of modes.');
  });

  it('changes the values and numbers of an enumeration, and rewrites the charts that name them', () => {
    openTypes();
    select('Mode');
    write(field('Name of the new value'), 'Failed');
    press('Add value');
    expect(typeOf(TYPE.mode).values!.map((v) => [v.name, v.number])).toContainEqual(['Failed', '2']);
    const active = within(main().getByRole('group', { name: 'value Active' }));
    write(active.getByRole('textbox', { name: 'Name' }), 'Running');
    key(active.getByRole('textbox', { name: 'Name' }), 'Enter');
    expect(blockById(store.project, BLOCK.modes)!.chart!.states[1].during![0].value).toBe('Mode::Running');
    press('Move value Failed up');
    expect([...typeOf(TYPE.mode).values!].sort((a, b) => a.place - b.place).map((v) => v.name)).toEqual(['Standby', 'Failed', 'Running']);
  });

  it('says what a change of an enumeration breaks', () => {
    openTypes();
    select('Mode');
    // A member of a struct without a first value of its own begins with the value that has the number 0.
    select('NavState');
    write(field('Name of the new member'), 'mode');
    press('Add member');
    choose('Data type of member mode', TYPE.mode);
    select('Mode');
    expect(alert()).toBe('');
    const standby = within(main().getByRole('group', { name: 'value Standby' }));
    write(standby.getByRole('textbox', { name: 'Number' }), '7');
    key(standby.getByRole('textbox', { name: 'Number' }), 'Enter');
    expect(typeOf(TYPE.mode).values![0].number).toBe('7');
    expect(alert()).toContain('This change breaks something, or changes what the program does. Undo takes it back.');
    expect(alert()).toContain('Member NavState.mode');
    undo();
    expect(alert()).toBe('');
  });

  it('says where a program begins with another value, as another one has the number 0, and nothing for a new name', () => {
    const p = withBlocks();
    const unset = p.blocks!.map((b) => ({ ...b, ports: b.ports.map((x) => { if (x.id !== PORT.mode) return x; const { initial: _i, ...y } = x; return y; }) }));
    openTypes({ ...p, blocks: unset });
    select('Mode');
    const number = (value: string, to: string) => { const box = within(main().getByRole('group', { name: `value ${value}` })).getByRole('textbox', { name: 'Number' }); write(box, to); key(box, 'Enter'); };
    number('Standby', '5');
    number('Active', '0');
    expect(alert()).toContain('No first value is set for port modes.mode, so it begins with Active now.');
    enter('Type name', 'Phase');
    expect(typeOf(TYPE.mode).name).toBe('Phase');
    expect(alert()).toBe('');
  });

  it('takes no finding for a new one when only a name in it has changed', () => {
    const p = withBlocks();
    // A line that joins two types is a finding that names them.
    openTypes({ ...p, blocks: p.blocks!.map((b) => ({ ...b, ports: b.ports.map((x) => (x.id === PORT.altitude ? { ...x, type: { base: TYPE.navState } } : x)) })) });
    select('NavState');
    enter('Type name', 'Nav');
    expect(typeOf(TYPE.navState).name).toBe('Nav');
    expect(alert()).toBe('');
  });

  it('keeps the keyboard at an entry that is moved to an end, and sends it on when one is removed', () => {
    openTypes();
    select('Mode');
    const up = () => button('Move value Active up');
    focus(up());
    act(() => { fireEvent.click(up()); });
    expect(typeOf(TYPE.mode).values!.find((v) => v.name === 'Active')!.place).toBe(1);
    expect(document.activeElement).toBe(button('Move value Active down'));
  });

  it('sets what an existing type is, all four fields together, and makes an opaque type', () => {
    openTypes();
    write(field('Name of the new type'), 'Matrix');
    choose('Kind of the new type', 'opaque');
    write(field('C++ name of the type'), 'math::Matrix');
    submit(field('Name of the new type'));
    enter('Type name', 'Matrix3');
    write(field('Header to include'), '<math/matrix.hpp>');
    write(field('First value, a C++ expression'), 'math::Matrix::zero()');
    const edits = store.edits;
    submit(field('Header to include'));
    expect(store.edits).toBe(edits + 1);
    expect(store.project.blockTypes!.find((t) => t.name === 'Matrix3')).toMatchObject({ kind: 'opaque', cppName: 'math::Matrix', header: '<math/matrix.hpp>', initial: 'math::Matrix::zero()' });
    write(field('Header to include'), '../x.hpp');
    submit(field('Header to include'));
    expect(alert()).toContain('A header is a file to include');
    expect(field('Header to include').value).toBe('../x.hpp');
    press('Remove type');
    expect(store.project.blockTypes!.some((t) => t.name === 'Matrix3')).toBe(false);
    expect(document.activeElement).toBe(field('Name of the new type'));
  });
});

describe('a call port and a root', () => {
  it('gets parameters and a result', () => {
    open(`#/blocks?block=${BLOCK.exec}&item=${PORT.clock}`);
    const call = () => portById(store.project, PORT.clock)!.call!;
    write(field('Name of the new parameter'), 'source');
    press('Add parameter');
    expect(call().parameters.map((a) => a.name).sort()).toEqual(['source', 'ticks']);
    press('Move parameter source up');
    expect([...call().parameters].sort((a, b) => a.place - b.place).map((a) => a.name)).toEqual(['source', 'ticks']);
    choose('Data type of the result', '');
    expect(call().returns).toBeUndefined();
    press('Remove parameter source');
    expect(call().parameters.map((a) => a.name)).toEqual(['ticks']);
  });

  it('sends the keyboard on when a parameter or an LRU is taken away', () => {
    open(`#/blocks?block=${BLOCK.exec}&item=${PORT.clock}`);
    focus(button('Remove parameter ticks'));
    press('Remove parameter ticks');
    expect(document.activeElement).toBe(field('Name of the new parameter'));
    act(() => { window.location.hash = `#/blocks?item=${BLOCK.exec}`; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    press(/^Take away/);
    expect(document.activeElement).toBe(main().getByRole('combobox', { name: 'Add an LRU' }));
  });

  it('says why a port is as it is, beside its name', () => {
    open(`#/blocks?block=${BLOCK.exec}&item=${PORT.clock}`);
    enter('Description of the port', 'The clock of the board.');
    expect(portById(store.project, PORT.clock)!.description).toBe('The clock of the board.');
    expect(main().getByRole('region', { name: /^Properties/ }).textContent).toContain('The clock of the board.');
    expect(store.edits).toBe(1);
    enter('Description of the port', '');
    expect(portById(store.project, PORT.clock)!.description).toBeUndefined();
  });

  it('is added as a port that calls a function', () => {
    open(`#/blocks?block=${BLOCK.exec}&item=${BLOCK.filter}`);
    write(field('Port name'), 'store');
    choose('Data type', 'call');
    press('Add port');
    expect(blockById(store.project, BLOCK.filter)!.ports.find((x) => x.name === 'store')!.call).toEqual({ parameters: [] });
  });

  it('names the LRUs that run it', () => {
    open(`#/blocks?item=${BLOCK.exec}`);
    const had = blockById(store.project, BLOCK.exec)!.lrus!;
    const other = store.project.devices.find((d) => !had.includes(d.uid!))!;
    choose('Add an LRU', other.uid!);
    expect(blockById(store.project, BLOCK.exec)!.lrus).toEqual([...had, other.uid].sort());
    press(`Take away ${other.id}`);
    expect(blockById(store.project, BLOCK.exec)!.lrus).toEqual(had);
    expect(store.edits).toBe(2);
  });
});

describe('several blocks', () => {
  it('are selected by Shift with Space, and put into a new parent in one step of Undo', () => {
    open();
    const before = store.project;
    focus(shape(/^nav_filter/));
    key(document.activeElement!, ' ');
    focus(shape(/^monitor/));
    key(document.activeElement!, ' ', { shiftKey: true });
    expect(main().getByText('2 blocks selected')).toBeTruthy();
    press('Put into a new parent');
    write(dialog().getByRole('textbox'), 'sense');
    submit(dialog().getByRole('textbox'));
    expect(names(BLOCK.exec)).toEqual(['modes', 'sense']);
    const made = childrenOf(store.project, BLOCK.exec).find((b) => b.name === 'sense')!;
    expect(names(made.id)).toEqual(['monitor', 'nav_filter']);
    expect(currentRoute().target).toMatchObject({ item: made.id });
    expect(document.activeElement).toBe(shape(/^sense/));
    expect(store.edits).toBe(1);
    undo();
    expect(store.project).toBe(before);
  });

  it('are selected in the list with Shift and a click too', () => {
    open();
    press('List');
    const row = (name: string) => within(main().getByRole('table', { name: 'Blocks inside exec' })).getByRole('button', { name });
    act(() => { fireEvent.click(row('nav_filter')); });
    act(() => { fireEvent.click(row('modes'), { shiftKey: true }); });
    expect(main().getByText('2 blocks selected')).toBeTruthy();
  });

  it('says why they cannot go into a new parent, beside the form', () => {
    open();
    pick(/^nav_filter/);
    pick(/^modes/, true);
    press('Put into a new parent');
    write(dialog().getByRole('textbox'), 'monitor');
    submit(dialog().getByRole('textbox'));
    expect(dialog().getByRole('alert').textContent).toContain('There is a block monitor in the same place already.');
    expect(store.edits).toBe(0);
  });

  it('are copied and pasted by keyboard, with what the copy lacks said', () => {
    open();
    pick(/^nav_filter/);
    pick(/^monitor/, true);
    key(focus(shape(/^monitor/)), 'c', { ctrlKey: true });
    expect(main().getByText('Copied 2 blocks.')).toBeTruthy();
    expect(store.edits).toBe(0);
    key(document.activeElement!, 'v', { metaKey: true });
    expect(names(BLOCK.exec)).toEqual(['modes', 'monitor', 'monitor_2', 'nav_filter', 'nav_filter_2']);
    expect(store.edits).toBe(1);
    expect(main().getByText('The copy of exec.nav_filter does not own LLR-1. Each low-level requirement has one owner.')).toBeTruthy();
    // A screen reader is told it too.
    expect(main().getAllByRole('status').map((x) => x.textContent).join(' ')).toContain('does not own LLR-1');
    undo();
    expect(names(BLOCK.exec)).toHaveLength(3);
    // The clipboard stays: into another parent too.
    press('Paste');
    expect(names(BLOCK.exec)).toHaveLength(5);
  });

  it('is duplicated by keyboard, the block that the keyboard is on, without selecting it first', () => {
    open();
    key(focus(shape(/^modes/)), 'd', { ctrlKey: true });
    expect(names(BLOCK.exec)).toEqual(['modes', 'modes_2', 'monitor', 'nav_filter']);
  });

  it('is duplicated from the menu, and the keyboard goes to the copy', () => {
    open();
    key(focus(shape(/^modes/)), 'F10', { shiftKey: true });
    act(() => { fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' })); });
    expect(names(BLOCK.exec)).toEqual(['modes', 'modes_2', 'monitor', 'nav_filter']);
    expect(document.activeElement).toBe(shape(/^modes_2/));
  });

  it('shows which requirements lose their block before it is removed', () => {
    open();
    key(focus(shape(/^nav_filter/)), 'Delete');
    const lost = within(main().getByRole('alertdialog')).getByRole('list', { name: 'Requirements that lose their block' });
    expect(lost.textContent).toContain('The low-level requirement LLR-1 loses its owner.');
  });
});

describe('moving to another parent', () => {
  it('shows what goes with it, and moves a block to the top in one step of Undo', () => {
    open();
    const before = store.project;
    key(focus(shape(/^modes/)), 'ContextMenu');
    act(() => { fireEvent.click(screen.getByRole('menuitem', { name: 'Move to…' })); });
    expect(document.activeElement).toBe(dialog().getByRole('combobox'));
    expect(dialog().getByRole('list').textContent).toContain('The line from monitor.alarm to modes.alarm.');
    submit(dialog().getByRole('combobox'));
    expect(blockById(store.project, BLOCK.modes)!.parent).toBeUndefined();
    expect(store.edits).toBe(1);
    undo();
    expect(store.project).toBe(before);
  });

  it('says that there is no place when there is none', () => {
    open('#/blocks');
    pick(/^exec/);
    press('Move to');
    expect(dialog().getByText('There is no other place for it. Add a parent block first.')).toBeTruthy();
    expect(blocksOf(store.project)).toHaveLength(4);
  });
});
