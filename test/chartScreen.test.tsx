import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addTransition as chartTransition } from '../src/core/blocks/chart/edit';
import { chartFaults } from '../src/core/blocks/chart/faults';
import { chartOf } from '../src/core/blocks/chart/record';
import { startChart, stepChart } from '../src/core/blocks/chart/step';
import { setPort, setRate } from '../src/core/blocks/edit';
import { blockById } from '../src/core/blocks/find';
import { Shell } from '../src/webview/App';
import { currentRoute } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, SoftwareBlock } from '../src/core/model/types';
import type { ToWebview } from '../src/storage/messages';
import { BLOCK, withBlocks } from './blocks/fixture';

/* Issue 447: the chart of a chart block on the screen Blocks. */

const ID = BLOCK.modes;
const [STANDBY, ACTIVE] = [`${ID}-S100001`, `${ID}-S100002`];
const [GO] = [`${ID}-T100001`];

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }

const open = (project: Project = withBlocks(), item?: string) => {
  act(() => { window.location.hash = `#/blocks?block=${ID}${item ? `&item=${item}` : ''}`; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  return render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
};
const main = () => within(screen.getByRole('main'));
const region = (name: string) => within(main().getByRole('region', { name }));
const button = (name: string | RegExp) => main().getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const drawing = () => within(main().getByRole('group', { name: 'Chart of modes' }));
const shape = (name: RegExp) => drawing().getByRole('button', { name }) as unknown as HTMLElement;
const key = (on: Element, k: string, more: object = {}) => { act(() => { fireEvent.keyDown(on, { key: k, ...more }); }); };
const type = (box: HTMLElement, value: string) => { fireEvent.change(box, { target: { value, selectionStart: value.length } }); };
const enter = (box: HTMLElement) => fireEvent.keyDown(box, { key: 'Enter' });
const dialog = () => within(main().getByRole('dialog'));
const chart = () => blockById(store.project, ID)!.chart ?? { states: [], transitions: [] };
const idOf = (name: string) => chart().states.find((s) => s.name === name)!.id;
const address = () => currentRoute().target;

const joinedMeanwhile = (p: Project): Project => { const r = chartTransition(p, ID, { from: ACTIVE, to: ACTIVE }); return 'refused' in r ? p : r.project; };
const change = (p: Project, to: (b: SoftwareBlock) => SoftwareBlock): Project => ({ ...p, blocks: p.blocks!.map((b) => (b.id === ID ? to(b) : b)) as Project['blocks'] });
const empty = () => change(withBlocks(), ({ chart: _gone, ...b }) => b);

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function addState(name: string, inside?: string) {
  press('Add state');
  expect(document.activeElement).toBe(dialog().getByRole('textbox', { name: 'Name' }));
  type(dialog().getByRole('textbox', { name: 'Name' }), name);
  if (inside) type(dialog().getByRole('combobox', { name: 'Inside' }), idOf(inside));
  fireEvent.submit(dialog().getByRole('textbox', { name: 'Name' }).closest('form')!);
}
function addTransition(from: string, to: string, condition: string) {
  press('Add transition');
  type(dialog().getByRole('combobox', { name: 'From' }), idOf(from));
  type(dialog().getByRole('combobox', { name: 'To' }), idOf(to));
  type(dialog().getByRole('combobox', { name: /^Condition/ }), condition);
  fireEvent.submit(dialog().getByRole('combobox', { name: 'From' }).closest('form')!);
}

describe('opening a chart block', () => {
  it('shows its chart, and its ports as in ports and out ports', () => {
    open();
    expect(shape(/^State Standby, at the top level, the default transition leads here, entry: mode = Mode::Standby$/)).toBeTruthy();
    expect(shape(/^Transition from Standby to Active, condition duration\(alarm, sec\) > 2$/)).toBeTruthy();
    const ports = region('Ports of the chart');
    expect(ports.getByRole('heading', { name: 'In ports' })).toBeTruthy();
    expect(ports.getByRole('button', { name: 'alarm' })).toBeTruthy();
    expect(main().queryByText(/not shown yet/)).toBeNull();
    // Opening it makes no change to save.
    expect(store.edits).toBe(0);
  });

  it('offers a way to add a port', () => {
    open();
    press('Add a port');
    expect(main().getByRole('textbox', { name: 'Port name' })).toBeTruthy();
    expect(address()).toEqual({ block: ID, item: ID });
  });

  it('says all of it in a list', () => {
    open();
    press('List');
    const states = within(main().getByRole('table', { name: 'States of modes' }));
    expect(states.getByRole('row', { name: /Standby top level yes mode = Mode::Standby/ })).toBeTruthy();
    const moves = within(main().getByRole('table', { name: 'Transitions of modes' }));
    expect(moves.getByRole('row', { name: /Active 1 duration\(alarm, sec\) > 2 leaves its source/ })).toBeTruthy();
    fireEvent.click(states.getByRole('button', { name: 'Active' }));
    expect(region('Selected state').getByRole('textbox', { name: 'Name of the state' })).toBeTruthy();
  });
});

describe('drawing a chart by keyboard', () => {
  it('builds three states, a substate pair and a timed transition, each act one step of Undo', () => {
    open(empty());
    addState('Off');
    addState('On');
    addState('Fault');
    addState('Warm', 'On');
    addState('Full', 'On');
    addTransition('Off', 'On', 'alarm');
    addTransition('Warm', 'Full', 'after(2, sec)');
    addTransition('On', 'Fault', '!alarm');
    expect(store.edits).toBe(8);
    expect(chart().start).toBe(idOf('Off'));
    expect(chart().states.find((s) => s.name === 'On')!.start).toBe(idOf('Warm'));
    expect(chartFaults(chartOf(store.project, ID), 0.01).filter((f) => f.stops)).toEqual([]);
    for (let i = 0; i < 8; i++) act(() => { store.undo(); });
    expect(blockById(store.project, ID)!.chart).toBeUndefined();
    expect(store.project.blockPlaces).toEqual(empty().blockPlaces);
  });

  it.each(['Enter', 'the button'])('keeps the condition that was typed when %s adds the transition', (how) => {
    open();
    press('Add transition');
    const box = dialog().getByRole<HTMLInputElement>('combobox', { name: /^Condition/ });
    type(box, 'alarm');
    // As a browser does it: Enter goes to the field first, and the button takes the focus from it.
    if (how === 'Enter') enter(box); else fireEvent.blur(box);
    expect(box.value).toBe('alarm');
    if (how === 'Enter') fireEvent.submit(box.closest('form')!); else fireEvent.click(dialog().getByRole('button', { name: 'Add' }));
    expect(chart().transitions.filter((t) => t.id !== GO && t.id !== `${ID}-T100002`).map((t) => t.condition)).toEqual(['alarm']);
  });

  it('stores the places of all states with the first edit, in the same step', () => {
    open();
    addState('Third');
    const at = store.project.blockPlaces!.find((x) => x.id === ID)!.at;
    expect(Object.keys(at).sort()).toEqual([STANDBY, ACTIVE].sort());
    expect(store.edits).toBe(1);
  });

  it('draws a transition with J, renames with F2 and removes with Delete, after showing what goes', () => {
    open();
    key(shape(/^State Active/), 'j');
    expect(dialog().getByRole<HTMLSelectElement>('combobox', { name: 'From' }).value).toBe(ACTIVE);
    fireEvent.keyDown(dialog().getByRole('combobox', { name: 'From' }), { key: 'Escape' });
    key(shape(/^State Active/), 'F2');
    type(dialog().getByRole('textbox', { name: 'Name' }), 'Running');
    fireEvent.submit(dialog().getByRole('textbox', { name: 'Name' }).closest('form')!);
    key(shape(/^State Running/), 'Delete');
    const ask = within(main().getByRole('alertdialog'));
    expect(ask.getByText('The transition from Standby to Running.')).toBeTruthy();
    fireEvent.click(ask.getByRole('button', { name: 'Remove' }));
    expect(chart().states.map((s) => s.name)).toEqual(['Standby']);
    expect(store.edits).toBe(2);
  });

  it('shows again what goes when the project changed meanwhile, and removes no more than was shown', () => {
    open();
    key(shape(/^State Active/), 'Delete');
    act(() => { store.update(joinedMeanwhile); });
    fireEvent.click(within(main().getByRole('alertdialog')).getByRole('button', { name: 'Remove' }));
    expect(chart().states).toHaveLength(2);
    const ask = within(main().getByRole('alertdialog'));
    expect(ask.getByText('The project has changed since this was shown. Look at it again.')).toBeTruthy();
    fireEvent.click(ask.getByRole('button', { name: 'Remove' }));
    expect(chart().states.map((s) => s.name)).toEqual(['Standby']);
  });

  it('keeps the keyboard in the condition and at a line whose order changes', () => {
    open(withBlocks(), GO);
    const box = region('Selected transition').getByRole('combobox', { name: /^Condition/ });
    act(() => { box.focus(); });
    type(box, 'alarm');
    enter(box);
    expect(document.activeElement).toBe(box);
  });

  it('moves a state with M, which is no change of the design', () => {
    open();
    const before = store.project.blocks;
    const on = shape(/^State Active/);
    key(on, 'm');
    key(on, 'ArrowDown', { shiftKey: true });
    key(on, 'Enter');
    expect(store.edits).toBe(1);
    expect(store.project.blocks).toBe(before);
    expect(store.project.blockPlaces!.some((x) => x.id === ID)).toBe(true);
  });

  it('draws a transition by drag from the edge of one state to the edge of another', () => {
    open();
    const frame = main().getByRole('group', { name: 'Chart of modes' });
    frame.setPointerCapture = () => {};
    frame.querySelector('svg')!.getBoundingClientRect = () => ({ left: 0, top: 0 }) as DOMRect;
    const edge = (name: RegExp) => shape(name).querySelector('[data-join]')!;
    const pointer = (on: Element, what: string, x: number, buttons = 1) => act(() => {
      fireEvent(on, Object.assign(new MouseEvent(what, { bubbles: true, clientX: x, clientY: 0, button: 0, buttons }), { pointerType: 'mouse', pointerId: 1 }));
    });
    pointer(edge(/^State Active/), 'pointerdown', 10);
    pointer(edge(/^State Standby/), 'pointermove', 90);
    pointer(edge(/^State Standby/), 'pointerup', 90, 0);
    expect(chart().transitions.filter((t) => t.from === ACTIVE && t.to === STANDBY)).toHaveLength(2);
    expect(store.edits).toBe(1);
  });

  it('sets an action as out port = value', () => {
    open(withBlocks(), ACTIVE);
    const state = region('Selected state');
    type(state.getByRole('combobox', { name: 'Value of a new exit action' }), 'Mode::Standby');
    fireEvent.click(state.getByRole('button', { name: 'Add exit action' }));
    expect(chart().states.find((s) => s.id === ACTIVE)!.exit).toMatchObject([{ value: 'Mode::Standby' }]);
    expect(shape(/exit: mode = Mode::Standby/)).toBeTruthy();
    expect(store.edits).toBe(1);
  });
});

describe('the condition', () => {
  const condition = () => region('Selected transition').getByRole('combobox', { name: /^Condition/ }) as HTMLInputElement;

  it('is checked while it is typed, and kept as typed', () => {
    open(withBlocks(), GO);
    type(condition(), 'alarm &&\n ');
    type(condition(), 'alarm && ');
    expect(region('Selected transition').getByText(/^Line 1, column 10: expected a port, .*but found the end\.$/)).toBeTruthy();
    expect(store.edits).toBe(0);
    enter(condition());
    expect(chart().transitions.find((t) => t.id === GO)!.condition).toBe('alarm &&');
    expect(condition().getAttribute('aria-invalid')).toBe('true');
    expect(shape(/condition alarm &&/)).toBeTruthy();
  });

  it('completes port names, duration( and after(', () => {
    open(withBlocks(), GO);
    type(condition(), 'dur');
    const words = within(region('Selected transition').getByRole('listbox', { name: 'Words that fit here' }));
    expect(words.getAllByRole('option').map((x) => x.textContent)).toEqual(['duration(']);
    fireEvent.keyDown(condition(), { key: 'ArrowDown' });
    enter(condition());
    expect(condition().value).toBe('duration(');
    type(condition(), 'duration(al');
    fireEvent.keyDown(condition(), { key: 'ArrowDown' });
    enter(condition());
    expect(condition().value).toBe('duration(alarm');
  });

  it('says the unit of a number, and asks about one that was written for another unit', () => {
    const alt = `${ID}-P100003`;
    const metres = change(withBlocks(), (b) => ({ ...b, ports: [...b.ports, { id: alt, name: 'alt', place: 3, direction: 'in', type: { base: 'double', unit: 'm' } }] }));
    open(metres, GO);
    type(condition(), 'alt > 50');
    expect(region('Selected transition').getByText('50 is in m, the unit of alt.')).toBeTruthy();
    enter(condition());
    act(() => { store.update((p) => { const r = setPort(p, alt, { type: { base: 'double', unit: 'ft' } }); return 'refused' in r ? p : r.project; }); });
    const said = /^Line 1, column \d+: 50 was written in m, and "alt" is in ft\. Change the number, or confirm it\./;
    expect(region('Selected transition').getByText(said)).toBeTruthy();
    // Writing around the number does not take it over.
    type(condition(), 'alt >= 50');
    expect(region('Selected transition').getByText(said)).toBeTruthy();
    enter(condition());
    expect(chart().transitions.find((t) => t.id === GO)!.units).toEqual({ [alt]: 'm' });
    press('The number is right as it is');
    expect(chart().transitions.find((t) => t.id === GO)!.units).toEqual({ [alt]: 'ft' });
    expect(region('Selected transition').queryByText(said)).toBeNull();
  });

  it('is reached from the arrow with Enter', async () => {
    open();
    const line = shape(/^Transition from Standby to Active/);
    act(() => { line.focus(); });
    key(line, 'Enter');
    expect(address()).toEqual({ block: ID, item: GO });
    await act(async () => {});
    expect(document.activeElement).toBe(condition());
  });
});

describe('what the picture says', () => {
  /** On with the substate Warm, and transitions of each sort. */
  const nested = (): Project => change(withBlocks(), (b) => ({
    ...b,
    chart: {
      start: STANDBY,
      states: [{ id: STANDBY, name: 'Standby' }, { id: ACTIVE, name: 'On', start: `${ID}-S100003` }, { id: `${ID}-S100003`, name: 'Warm', outer: ACTIVE }],
      transitions: [
        { id: GO, from: ACTIVE, to: STANDBY, condition: 'alarm', order: 1 },
        { id: `${ID}-T100002`, from: ACTIVE, to: `${ID}-S100003`, condition: 'alarm', order: 1 },
        { id: `${ID}-T100003`, from: `${ID}-S100003`, to: ACTIVE, condition: 'alarm', order: 1 },
      ],
    },
  }));

  it('tells an inner transition from one that leaves, and says that one to the outer state stays inside', () => {
    open(nested());
    const leaves = shape(/^Transition from On to Standby, condition alarm$/);
    const inner = shape(/^Transition from On to Warm.*inner: it does not leave its source$/);
    expect(inner.classList.contains('ct-inner')).toBe(true);
    expect(inner.querySelector('rect.ct-inner')).not.toBeNull();
    expect(inner.textContent).toContain('inner [alarm]');
    expect(leaves.classList.contains('ct-leaves')).toBe(true);
    expect(leaves.querySelector('rect.ct-inner')).toBeNull();
    act(() => { fireEvent.click(shape(/^Transition from Warm to On/)); });
    expect(region('Selected transition').getByText(/It stays inside On: On is not left/)).toBeTruthy();
  });

  it('says at the arrow that one without a condition is always true, and only of an outer state that it is taken from inside', () => {
    const p = change(nested(), (b) => ({ ...b, chart: { ...b.chart!, transitions: [...b.chart!.transitions, { id: `${ID}-T100004`, from: STANDBY, to: ACTIVE, order: 1 }] } }));
    open(p, `${ID}-T100004`);
    expect(shape(/^Transition from Standby to On, always true$/).textContent).toBe('always true');
    expect(region('Selected transition').getByText('It leaves Standby.')).toBeTruthy();
    expect(region('Selected transition').getByText(/taken as soon as it is looked at/)).toBeTruthy();
    act(() => { fireEvent.click(shape(/^Transition from On to Standby/)); });
    expect(region('Selected transition').getByText('It leaves On. It can be taken from each state inside On.')).toBeTruthy();
  });

  it('shows a number where a state has more than one of a sort, and changes the order', () => {
    const p = change(nested(), (b) => ({ ...b, chart: { ...b.chart!, transitions: [...b.chart!.transitions, { id: `${ID}-T100004`, from: ACTIVE, to: STANDBY, order: 2 }] } }));
    open(p, `${ID}-T100004`);
    expect(shape(/^Transition from On to Standby, condition alarm, order 1$/)).toBeTruthy();
    expect(shape(/always true, order 2/)).toBeTruthy();
    const order = region('Selected transition').getByRole('textbox', { name: /^Order among the transitions that leave On, of which there are 2/ });
    type(order, '1');
    enter(order);
    expect(chart().transitions.filter((t) => t.to === STANDBY).map((t) => t.order)).toEqual([2, 1]);
  });
});

describe('Try it', () => {
  it('shows what the interpreter gives for the same in ports', () => {
    const timed = change(withBlocks(), (b) => ({ ...b, chart: { ...b.chart!, transitions: b.chart!.transitions.map((t) => (t.id === GO ? { ...t, condition: 'duration(alarm, sec) >= 0.02' } : t)) } }));
    open(timed);
    const panel = region('Try it');
    expect(panel.getByText(/runs the reference of the chart, not the generated code/)).toBeTruthy();
    const inputs = [false, true, true, true, true, false, false];
    const model = chartOf(timed, ID);
    let memory = startChart(model);
    const expected = inputs.map((alarm, i) => {
      memory = stepChart(model, memory, { alarm }, 0.01).memory;
      const leaf = model.states.find((s) => s.id === memory.active.at(-1))!.name;
      return `${i + 1}${alarm}${leaf}Mode::${memory.outputs.mode === 0 ? 'Standby' : 'Active'}`;
    });
    for (const alarm of inputs) {
      const box = panel.getByRole<HTMLInputElement>('checkbox', { name: 'alarm' });
      if (box.checked !== alarm) fireEvent.click(box);
      fireEvent.click(panel.getByRole('button', { name: 'Step' }));
    }
    const rows = within(panel.getByRole('table', { name: 'Steps of the run' })).getAllByRole('row').slice(1).map((r) => r.textContent).reverse();
    expect(rows).toEqual(expected);
    // The test of the trace itself: the run went there and back.
    expect(expected.some((x) => x.includes('Active'))).toBe(true);
    expect(expected.at(-1)).toContain('Standby');
    // The active state is lit, and said so.
    expect(shape(/^State Standby.*active$/).classList.contains('lit')).toBe(true);
    expect(store.edits).toBe(0);
    // A change of the chart ends the run.
    act(() => { store.update((p) => { const r = setRate(p, ID, 50); return 'refused' in r ? p : r.project; }); });
    expect(region('Try it').getByText('The chart or its rate changed, so the run starts again.')).toBeTruthy();
  });

  it('starts again when an outer block gives it another step time', () => {
    open();
    fireEvent.click(region('Try it').getByRole('button', { name: 'Step' }));
    const before = blockById(store.project, ID);
    act(() => { store.update((p) => { const r = setRate(p, BLOCK.exec, 20); return 'refused' in r ? p : r.project; }); });
    expect(blockById(store.project, ID)).toBe(before);
    expect(region('Try it').getByText('The chart or its rate changed, so the run starts again.')).toBeTruthy();
    expect(region('Try it').getByText('No step yet.')).toBeTruthy();
  });

  it('says why it cannot run', () => {
    open(change(withBlocks(), (b) => ({ ...b, chart: { ...b.chart!, start: undefined } })));
    expect(region('Try it').getByText(/The top level of the chart has states inside and no default transition/)).toBeTruthy();
    expect(region('Try it').queryByRole('button', { name: 'Step' })).toBeNull();
  });
});

describe('without the right to edit', () => {
  it('offers no change', async () => {
    const why = 'You can read this project. Editing needs the right to edit.';
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: () => {} }));
    vi.resetModules();
    const fresh = await import('../src/webview/model/store');
    const app = await import('../src/webview/App');
    act(() => { window.location.hash = `#/blocks?block=${ID}&item=${ACTIVE}`; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    let now!: ReturnType<typeof useProject>;
    const Now = () => { now = fresh.useProject(); return null; };
    render(<fresh.ProjectProvider><Now /><app.Shell /></fresh.ProjectProvider>);
    act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type: 'project', reason: 'load', session: 1, revision: 'r1', project: withBlocks(), folder: '/work/icd', name: 'icd', kind: 'folder', user: 'Ann', readOnly: why } as ToWebview })));
    vi.unstubAllGlobals();
    for (const name of ['Add state', 'Add transition', 'Arrange', 'Remove state', 'Add state inside']) expect(button(name).matches(':disabled'), name).toBe(true);
    const state = shape(/^State Active/);
    key(state, 'Delete');
    key(state, 'm');
    fireEvent.contextMenu(state);
    expect(main().queryByRole('alertdialog')).toBeNull();
    expect(main().queryByRole('menu')).toBeNull();
    expect(now.edits).toBe(0);
  });
});

describe('what is typed and not taken over (issue 262)', () => {
  const asked = () => screen.queryByRole('alertdialog', { name: 'Discard the edits?' });
  const reply = (name: string) => fireEvent.click(within(asked()!).getByRole('button', { name }));
  const TO = /^Transition from Standby to Active/;

  it('asks before another state is selected over an order that was refused, and keeps or drops it', () => {
    open(withBlocks(), GO);
    const order = () => region('Selected transition').getByRole<HTMLInputElement>('textbox', { name: /^Order among/ });
    type(order(), 'first');
    enter(order());
    fireEvent.click(shape(/^State Standby/));
    expect(asked()!.textContent).toContain('“Order among the transitions that leave Standby” is not applied');
    reply('Keep editing');
    expect(address()).toMatchObject({ item: GO });
    expect(order().value).toBe('first');
    fireEvent.click(shape(/^State Standby/));
    reply('Discard the edits');
    expect(address()).toMatchObject({ item: STANDBY });
    expect(asked()).toBeNull();
  });
  it('asks before another form takes the place of one that is filled in, and not when the form is done', () => {
    open();
    press('Add state');
    type(dialog().getByRole('textbox', { name: 'Name' }), 'Fault');
    press('Add transition');
    expect(asked()).toBeTruthy();
    reply('Keep editing');
    expect(dialog().getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Fault');
    fireEvent.submit(dialog().getByRole('textbox', { name: 'Name' }).closest('form')!);
    expect(asked()).toBeNull();
    expect(address()).toMatchObject({ item: idOf('Fault') });
  });
  it('removes what is selected without a question about what was typed in it', () => {
    open(withBlocks(), GO);
    type(region('Selected transition').getByRole('textbox', { name: /^Order among/ }), 'first');
    key(shape(TO), 'Delete');
    expect(asked()).toBeNull();
    expect(chart().transitions.some((t) => t.id === GO)).toBe(false);
    expect(address()?.item).toBeUndefined();
  });
});

describe('why it is as it is', () => {
  it.each([['state', STANDBY], ['transition', GO]])('is a field of a %s, and one step of Undo', (kind, id) => {
    open(withBlocks(), id);
    const box = () => region(`Selected ${kind}`).getByRole<HTMLInputElement>('textbox', { name: 'Description' });
    const stored = () => [...chart().states, ...chart().transitions].find((x) => x.id === id)!.description;
    const before = stored();
    type(box(), 'Waits for the cold start');
    enter(box());
    expect(stored()).toBe('Waits for the cold start');
    act(() => { store.undo(); });
    expect(stored()).toBe(before);
    type(box(), 'x'); enter(box());
    type(box(), ''); enter(box());
    expect([...chart().states, ...chart().transitions].find((x) => x.id === id)).not.toHaveProperty('description');
  });
});
