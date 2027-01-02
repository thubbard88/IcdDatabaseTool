import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addBlock, addPort, setPort, setRate, type Result } from '../src/core/blocks/edit';
import { blockById } from '../src/core/blocks/find';
import { type Definition, GROUPS } from '../src/core/blocks/logic/definition';
import { addElement, elementsOf, joinLogic, setElement } from '../src/core/blocks/logic/edit';
import { ELEMENTS, type ElementOptions } from '../src/core/blocks/logic/elements';
import { startLogic, stepLogic } from '../src/core/blocks/logic/evaluate';
import { logicOf } from '../src/core/blocks/logic/record';
import { logicFaults } from '../src/core/blocks/logic/rules';
import { diff } from '../src/core/diff';
import type { Project } from '../src/core/model/types';
import { designOf } from '../src/core/stored/migrate';
import type { ToWebview } from '../src/storage/messages';
import { Shell } from '../src/webview/App';
import { drawLogic } from '../src/webview/components/logic/drawing';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { BLOCK, withBlocks } from './blocks/fixture';

/* Issue 450: a logic diagram is drawn, edited and tried. Each act of a person is one step of Undo. */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }

const done = (r: Result): { p: Project; id: string } => { if ('refused' in r) throw new Error(r.refused); return { p: r.project, id: r.id! }; };
/** An empty logic block `guard` at 2 Hz, with in ports a, b (in deg) and reset, and an out port fault. */
function empty(): { p: Project; block: string; ports: Record<string, string> } {
  const made = done(addBlock(withBlocks(), { name: 'guard', kind: 'logic', parent: BLOCK.exec }));
  let p = done(setRate(made.p, made.id, 2)).p;
  const ports: Record<string, string> = {};
  for (const [name, direction, base, unit] of [['a', 'in', 'double', 'deg'], ['b', 'in', 'double', 'deg'], ['reset', 'in', 'bool'], ['fault', 'out', 'bool']] as const) {
    const r = done(addPort(p, made.id, { name, direction, type: { base, ...(unit ? { unit } : {}) } }));
    p = r.p; ports[name] = r.id;
  }
  return { p, block: made.id, ports };
}

const open = (project: Project, block: string, item?: string) => {
  act(() => { window.location.hash = `#/blocks?block=${block}${item ? `&item=${item}` : ''}`; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  return render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
};
const main = () => within(screen.getByRole('main'));
const inspector = () => within(main().getByRole('region', { name: 'Change the selection' }));
const press = (name: string | RegExp, within_ = main()) => fireEvent.click(within_.getByRole('button', { name }));
const picture = () => main().getByRole('group', { name: /^Logic diagram/ });
const key = (on: Element, k: string) => { act(() => { fireEvent.keyDown(on, { key: k }); }); };
const commit = (label: string | RegExp, text: string, where = inspector()) => {
  const box = where.getByRole('textbox', { name: label });
  fireEvent.change(box, { target: { value: text } });
  key(box, 'Enter');
};
const choose = (label: string | RegExp, option: string, where = inspector()) => {
  const box = where.getByRole('combobox', { name: label }) as HTMLSelectElement;
  const found = [...box.options].find((x) => x.textContent === option);
  if (!found) throw new Error(`No "${option}" in ${[...box.options].map((x) => x.textContent).join(', ')}`);
  fireEvent.change(box, { target: { value: found.value } });
};
/** By keyboard: the button opens the search, and Enter places what was typed. */
const place = (name: string) => {
  press('Add element');
  const search = main().getByRole('textbox', { name: 'Search the elements' });
  expect(document.activeElement).toBe(search);
  fireEvent.change(search, { target: { value: name } });
  fireEvent.submit(search.closest('form')!);
};
const elements = (block: string) => elementsOf(blockById(store.project, block)!);
const last = (block: string, known: Set<string>) => { const e = elements(block).find((x) => !known.has(x.id))!; known.add(e.id); return e.id; };
const go = (block: string, item?: string) => act(() => { window.location.hash = `#/blocks?block=${block}${item ? `&item=${item}` : ''}`; window.dispatchEvent(new HashChangeEvent('hashchange')); });
const undo = () => act(() => { store.undo(); });

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the fault monitor', () => {
  it('is built by keyboard alone, and "Try it" gives what the evaluator gives', () => {
    const { p, block, ports } = empty();
    open(p, block);
    const known = new Set<string>();
    const put = (name: string) => { place(name); return last(block, known); };
    let edits = 0;
    const one = () => expect(store.edits).toBe(++edits);

    const diff = put('subtract'); one();
    choose('Port 1 comes from', 'a'); one();
    choose('Port 2 comes from', 'b'); one();
    const size = put('abs'); one();
    choose('Port 1 comes from', '−'); one();
    const over = put('comparison'); one();
    choose('Port 1 comes from', '|x|'); one();
    commit(/^Compare with, in deg/, '5'); one();
    const held = put('on delay'); one();
    commit('Time', '2'); one();
    choose('Port 1 comes from', '> 5'); one();
    const fault = put('latch'); one();
    choose('Port 1 (set) comes from', 'on 2 s'); one();
    choose('Port 2 (reset) comes from', 'reset'); one();
    go(block, ports.fault);
    choose('Comes from', 'latch'); one();

    const logic = logicOf(store.project, block);
    expect(logicFaults(logic, 0.5)).toEqual([]);
    expect(elements(block).find((e) => e.id === over)).toMatchObject({ op: '>', value: ['5'], type: { base: 'double', unit: 'deg' } });
    expect(new Set([diff, size, over, held, fault]).size).toBe(5);
    // Each face is on the picture, and no ID.
    expect(picture().textContent).toContain('> 5 deg');
    expect(picture().textContent).toContain('on 2 s');
    expect(picture().textContent).not.toMatch(/ICD-BLK/);

    const panel = within(main().getByRole('heading', { name: 'Try it' }).closest('section')!);
    expect(panel.getByText(/runs the reference in the workbench, not the generated code/)).toBeTruthy();
    let memory = startLogic(logic, 0.5);
    const steps: [string, boolean][] = [['10', false], ['10', false], ['10', false], ['10', false], ['10', false], ['0', false], ['0', true]];
    const got: string[] = [], want: string[] = [];
    for (const [a, reset] of steps) {
      fireEvent.change(panel.getByRole('textbox', { name: 'a' }), { target: { value: a } });
      const box = panel.getByRole('checkbox', { name: 'reset' }) as HTMLInputElement;
      if (box.checked !== reset) fireEvent.click(box);
      press('Step', panel);
      const r = stepLogic(logic, memory, { [ports.a]: Number(a), [ports.b]: 0, [ports.reset]: reset }, 0.5);
      memory = r.memory;
      want.push(String(r.outputs[ports.fault]));
      got.push(within(panel.getByRole('table', { name: 'Values' })).getByRole('row', { name: /^latch/ }).querySelectorAll('td')[1].textContent!);
      // The out port is said by its name too.
      expect(within(panel.getByRole('table', { name: 'Values' })).getByRole('row', { name: /^fault out port/ }).querySelectorAll('td')[1].textContent).toBe(want.at(-1));
    }
    expect(got).toEqual(want);
    // 2 s at 0.5 s are 4 steps: the fault comes at the fifth, and the latch holds it until reset.
    expect(got).toEqual(['false', 'false', 'false', 'false', 'true', 'true', 'false']);
    expect(picture().textContent).toContain('= false');
    // One step of Undo for each act.
    expect(store.edits).toBe(edits);
    undo();
    expect(blockById(store.project, block)!.ports.find((x) => x.id === ports.fault)!.from).toBeUndefined();
  });
});

describe('a gate', () => {
  it('goes from 2 to 5 ports and back to 1, asks before a line goes, and a vector then gives one value', () => {
    const made = empty();
    let p = done(addPort(made.p, made.block, { name: 'votes', direction: 'in', type: { base: 'bool', length: 3 } })).p;
    const votes = blockById(p, made.block)!.ports.find((x) => x.name === 'votes')!.id;
    const gate = done(addElement(p, made.block, 'AND'));
    p = done(joinLogic(gate.p, made.block, votes, { element: gate.id, at: 1 })).p;
    p = done(joinLogic(p, made.block, made.ports.reset, { element: gate.id, at: 2 })).p;
    p = done(joinLogic(p, made.block, gate.id, { port: made.ports.fault })).p;
    open(p, made.block, gate.id);
    const lines = () => Object.keys(elements(made.block)[0].from ?? {});
    const drawn = () => drawLogic(store.project, blockById(store.project, made.block)!, { types: true });
    // The vector and the one value give a vector.
    expect(inspector().getByText(/Gives: bool\[3\]/)).toBeTruthy();
    const out = () => drawn().lines.find((l) => l.from === gate.id)!.facts.kind;
    expect(out()).toBe('array');
    commit('Number of ports', '5');
    expect(drawn().elements[0].ins).toHaveLength(5);
    expect(lines()).toEqual(['1', '2']);
    // Port 2 has a line, so it is asked first.
    commit('Number of ports', '1');
    const asked = within(main().getByRole('alertdialog', { name: 'Lines go with this change' }));
    expect(asked.getByText('The line from reset to port 2 of AND.')).toBeTruthy();
    expect(lines()).toEqual(['1', '2']);
    press('Change', asked);
    expect(drawn().elements[0].ins).toHaveLength(1);
    expect(lines()).toEqual(['1']);
    expect(inspector().getByText(/Gives: bool\./)).toBeTruthy();
    // With one vector input the line that comes out carries one value.
    expect(out()).toBe('scalar');
    expect(main().getByText(/Changed the number of ports of AND\. Undo takes it back\./)).toBeTruthy();
    undo();
    expect(lines()).toEqual(['1', '2']);
  });
});

describe('a number and its unit', () => {
  it('is asked about after a change of the port, and never taken over', () => {
    const made = empty();
    const over = done(addElement(made.p, made.block, 'compare'));
    let p = done(joinLogic(over.p, made.block, made.ports.a, { element: over.id, at: 1 })).p;
    p = done(setElement(p, made.block, over.id, { value: ['50'] })).p;
    const ft = { ...p, blocks: p.blocks!.map((b) => (b.id === made.block ? { ...b, ports: b.ports.map((x) => (x.id === made.ports.a ? { ...x, type: { base: 'double', unit: 'ft' } } : x)) } : b)) } as Project;
    open(ft, made.block, over.id);
    const asked = within(inspector().getByRole('group', { name: 'The number was written for another unit' }));
    expect(asked.getByText(/50 was written in deg as double, and a is double, ft\. Nothing is converted/)).toBeTruthy();
    expect(elements(made.block)[0].type).toEqual({ base: 'double', unit: 'deg' });
    // Another option leaves the number and its unit as they are.
    choose('Comparison', '<');
    expect(elements(made.block)[0].type).toEqual({ base: 'double', unit: 'deg' });
    press('50 is right in ft', asked);
    expect(elements(made.block)[0]).toMatchObject({ value: ['50'], type: { base: 'double', unit: 'ft' } });
    expect(inspector().queryByRole('group', { name: 'The number was written for another unit' })).toBeNull();
  });

  it('is asked about when the unit of a constant or of a time is changed', () => {
    const made = empty();
    const number = done(addElement(made.p, made.block, 'constant'));
    const delay = done(addElement(number.p, made.block, 'on-delay'));
    open(delay.p, made.block, number.id);
    commit('Unit', 'ft');
    expect(inspector().getByRole('alertdialog', { name: 'The number has another unit' }).textContent).toMatch(/0 was written without a unit\. Is it right in ft\? It is not converted/);
    expect(store.edits).toBe(0);
    press(/^Yes, 0 ft/, inspector());
    expect(elements(made.block).find((e) => e.id === number.id)!.type).toEqual({ base: 'double', unit: 'ft' });
    go(made.block, delay.id);
    choose('Unit of the time', 'ms');
    expect(store.edits).toBe(1);
    press('The same time, 1000 ms', inspector());
    expect(elements(made.block).find((e) => e.id === delay.id)!.time).toEqual({ value: 1000, unit: 'ms' });
  });
});

describe('"Try it" and the picture', () => {
  /** reset goes through a second element, whose ID can come first, to an out port. */
  const chain = () => {
    const made = empty();
    const two = done(addElement(made.p, made.block, 'NOT'));
    const one = done(addElement(two.p, made.block, 'NOT'));
    let p = done(setElement(one.p, made.block, one.id, { name: 'first' })).p;
    p = done(setElement(p, made.block, two.id, { name: 'second' })).p;
    p = done(joinLogic(p, made.block, made.ports.reset, { element: one.id, at: 1 })).p;
    p = done(joinLogic(p, made.block, one.id, { element: two.id, at: 1 })).p;
    return { ...made, p: done(joinLogic(p, made.block, two.id, { port: made.ports.fault })).p, one: one.id, two: two.id };
  };
  const table = () => within(main().getByRole('heading', { name: 'Try it' }).closest('section')!).getByRole('table', { name: 'Values' });
  const cells = () => within(table()).getAllByRole('row').slice(1).map((r) => [...r.children].map((c) => c.textContent));

  it('has the in ports first, then the elements as they run, then the out ports, each with its type and unit', () => {
    const { p, block } = chain();
    open(p, block);
    expect(cells().map((r) => [r[0], r[1], r[3]])).toEqual([
      ['a', 'in port', 'double, deg'], ['b', 'in port', 'double, deg'], ['reset', 'in port', 'bool'],
      ['first', 'NOT', 'bool'], ['second', 'NOT', 'bool'], ['fault', 'out port', 'bool'],
    ]);
    press('Step');
    expect(cells().slice(3).map((r) => r[2])).toEqual(['true', 'false', 'false']);
    expect(main().getByText('Step 1 is done. It ran at 0 s, and the next one runs at 0.5 s.')).toBeTruthy();
  });

  it('says no time where the block has no rate', () => {
    const { p, block } = chain();
    open({ ...p, blocks: p.blocks!.map((b) => { const { rateHz: _, ...rest } = b; return b.id === block || b.id === BLOCK.exec ? rest as typeof b : b; }) }, block);
    press('Step');
    expect(main().getByText('Step 1 is done.')).toBeTruthy();
  });

  it('goes on after an element was moved', () => {
    const { p, block, one } = chain();
    open(p, block);
    press('Step');
    const box = within(picture()).getByRole('button', { name: /^first, NOT/ });
    key(box, 'm'); key(box, 'ArrowRight'); key(box, 'Enter');
    expect(store.project.blockPlaces!.find((d) => d.id === block)!.at[one]).toBeTruthy();
    expect(main().getByText(/^Step 1 is done/)).toBeTruthy();
  });

  it('marks an out port without a line on the picture, and says what is wrong when it is selected', () => {
    const { p, block, ports } = empty();
    open(p, block);
    expect(picture().textContent).toContain('! Error');
    go(block, ports.fault);
    expect(inspector().getByText('Port "fault" has no line.')).toBeTruthy();
  });

  it('J at a line goes to the choice of the port that it ends at, and an element without ports says so', () => {
    const { p, block, ports } = empty();
    const gate = done(addElement(p, block, 'AND'));
    const number = done(addElement(done(joinLogic(gate.p, block, ports.reset, { element: gate.id, at: 2 })).p, block, 'constant'));
    open(number.p, block);
    key(within(picture()).getByRole('button', { name: /^Line from reset to port 2/ }), 'j');
    expect((document.activeElement as HTMLSelectElement).labels![0].textContent).toMatch(/^Port 2 comes from/);
    key(within(picture()).getByRole('button', { name: /^0, Constant/ }), 'j');
    expect(main().getByRole('alert').textContent).toBe('0 has no in port, so no line ends there.');
  });
});

describe('the face of an element', () => {
  it('says each option that changes what comes out', () => {
    const made = empty();
    const face = (kind: string, change: Parameters<typeof setElement>[3], port?: string) => {
      const e = done(addElement(made.p, made.block, kind));
      const joined = port ? done(joinLogic(e.p, made.block, made.ports[port], { element: e.id, at: 1 })).p : e.p;
      const p = done(setElement(joined, made.block, e.id, change)).p;
      return drawLogic(p, blockById(p, made.block)!, { types: true }).elements[0].face;
    };
    expect(face('compare', { op: '==', value: ['5'], tolerance: '0.5' }, 'a')).toBe('== 5 ± 0.5 deg');
    expect(face('compare', { op: '!=', tolerance: '0.5' }, 'a')).toBe('!= ± 0.5 deg');
    expect(face('latch', {})).toBe('latch');
    expect(face('latch', { wins: 'set', start: 'true' })).toBe('latch, set wins, starts true');
    expect(face('unit-delay', { start: 'true' })).toBe('1 step, starts true');
  });
});

it('keeps why an element is as it is, and takes it away when the field is emptied', () => {
  const made = empty();
  const gate = done(addElement(made.p, made.block, 'AND'));
  open(gate.p, made.block, gate.id);
  const stored = () => blockById(store.project, made.block)!.logic!.elements[0].description;
  commit('Description', 'Both channels have to agree.');
  expect(stored()).toBe('Both channels have to agree.');
  commit('Description', '');
  expect(stored()).toBeUndefined();
});

it('removes an element without a question about a value that was refused in it', () => {
  const made = empty();
  const gate = done(addElement(made.p, made.block, 'AND'));
  open(gate.p, made.block, gate.id);
  commit('Number of ports', 'many');
  press('Remove element');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(blockById(store.project, made.block)!.logic).toBeUndefined();
  expect(main().queryByText(/not in the project any more/)).toBeNull();
});

describe('a damaged or very large diagram', () => {
  it('is drawn with an ID that is there twice, without a word of the program itself', () => {
    const made = empty();
    const not = done(addElement(made.p, made.block, 'NOT'));
    const p = done(joinLogic(not.p, made.block, made.ports.reset, { element: not.id, at: 1 })).p;
    const twice = { ...p, blocks: p.blocks!.map((b) => (b.id === made.block ? { ...b, logic: { elements: [...b.logic!.elements, ...b.logic!.elements] } } : b)) } as Project;
    const said = vi.spyOn(console, 'error');
    open(twice, made.block, not.id);
    press('List');
    expect(said).not.toHaveBeenCalled();
    expect(main().getAllByText(/Two elements have the ID/).length).toBeGreaterThan(0);
  });

  it('says so when a gate has more ports than are drawn, and gives an unknown element no unit', () => {
    const made = empty();
    const gate = done(addElement(made.p, made.block, 'AND'));
    open(gate.p, made.block, gate.id);
    expect(main().queryByText(/cannot show all/)).toBeNull();
    commit('Number of ports', '70');
    expect(main().getByText('The diagram cannot show all ports and lines. The list has all of them.')).toBeTruthy();
    const later = { ...made.p, blocks: made.p.blocks!.map((b) => (b.id === made.block ? { ...b, logic: { elements: [{ id: `${b.id}-E1`, kind: 'later', value: ['5'], type: { base: 'double', unit: 'ft' } }] } } : b)) } as unknown as Project;
    expect(drawLogic(later, blockById(later, made.block)!, { types: true }).elements[0].face).toBe('later');
  });
});

describe('what is typed while something else changes', () => {
  const limited = () => {
    const made = empty();
    const over = done(addElement(made.p, made.block, 'compare'));
    const p = done(joinLogic(over.p, made.block, made.ports.a, { element: over.id, at: 1 })).p;
    return { ...made, p: done(setElement(p, made.block, over.id, { value: ['50'] })).p, over: over.id };
  };
  const retype = (port: string, unit: string) => act(() => { store.update((p) => done(setPort(p, port, { type: { base: 'double', unit } })).p); });
  const box = () => inspector().getByRole('textbox', { name: /^Compare with/ }) as HTMLInputElement;

  it('the field says the unit in which the number is taken, also where the old number was for another one', () => {
    const { p, block, ports, over } = limited();
    open(p, block, over);
    retype(ports.a, 'ft');
    expect(box().labels![0].textContent).toBe('Compare with, in ft');
    commit(/^Compare with/, '60');
    expect(elements(block)[0]).toMatchObject({ value: ['60'], type: { base: 'double', unit: 'ft' } });
  });

  it('a number typed for one unit is not taken over in another without a word', () => {
    const { p, block, ports, over } = limited();
    open(p, block, over);
    fireEvent.change(box(), { target: { value: '60' } });
    retype(ports.a, 'ft');
    fireEvent.blur(box());
    expect(elements(block)[0]).toMatchObject({ value: ['50'], type: { unit: 'deg' } });
    expect(inspector().getByRole('alert').textContent).toMatch(/^This was 50 \(double, deg\) when you began to type, and is 50 \(double, ft\) now/);
    expect(box().value).toBe('60');
    fireEvent.blur(box());
    expect(elements(block)[0]).toMatchObject({ value: ['50'] });
    key(box(), 'Enter');
    expect(elements(block)[0]).toMatchObject({ value: ['60'], type: { unit: 'ft' } });
  });

  it('two spellings of one unit are no other unit, as for the evaluator', () => {
    const { p, block, ports, over } = limited();
    open(p, block, over);
    retype(ports.a, '°');
    expect(logicFaults(logicOf(store.project, block), 0.5).filter((f) => f.about.includes(over))).toEqual([]);
    expect(inspector().queryByRole('group', { name: 'The number was written for another unit' })).toBeNull();
  });

  it('a number before there is a line says what to do first', () => {
    const made = empty();
    const over = done(addElement(made.p, made.block, 'compare'));
    open(over.p, made.block, over.id);
    commit('Compare with', '50');
    expect(inspector().getByRole('alert').textContent).toMatch(/Join port 1 first\.$/);
  });
});

describe('the palette', () => {
  it('offers just the closed list, by group, and says so when nothing is found', () => {
    const { p, block } = empty();
    open(p, block);
    press('Add element');
    const offered = GROUPS.flatMap((g) => within(main().getByRole('region', { name: g })).getAllByRole('button').map((b) => b.textContent).filter((x) => x !== '?'));
    expect(offered).toEqual(ELEMENTS.map((d) => d.name));
    fireEvent.change(main().getByRole('textbox', { name: 'Search the elements' }), { target: { value: 'integrator' } });
    expect(main().getByText(/closed list: for anything else, use a code block/)).toBeTruthy();
  });

  it('shows, places, sets and tries an element that is new to the list, without a change of the screen', () => {
    const made: Definition<{ kind: 'twice'; inputs: number; op: string }> = {
      kind: 'twice', group: 'Gates', name: 'Made-up majority', face: ({ inputs, op }) => `${op} of ${inputs}`,
      ports: 'inputs',
      options: { inputs: () => undefined, op: () => undefined },
      begins: { inputs: 3, op: 'most' },
      controls: { inputs: { label: 'Voters' }, op: { label: 'How many', choices: ['most', 'all'] } },
      gives: () => ({ base: 'boolean' }),
      evaluate: (v, { options }) => (options.op === 'all' ? v.every(Boolean) : v.filter(Boolean).length * 2 > v.length),
      cpp: { expression: () => 'false' },
      need: 'logic-element-twice',
      help: { text: 'True when most are true.', formula: 'count > half' },
      cases: [{ says: 'Three voters', options: { inputs: 3, op: 'most' }, in: ['boolean', 'boolean', 'boolean'], out: 'boolean', rows: ['1 1 0 | 1'] }],
    };
    const list = ELEMENTS as unknown as Definition<ElementOptions>[];
    list.push(made as unknown as Definition<ElementOptions>);
    try {
      const { p, block } = empty();
      open(p, block);
      press('Add element');
      press('About Made-up majority');
      const about = within(main().getByRole('region', { name: 'About Made-up majority' }));
      expect(about.getByText('True when most are true.')).toBeTruthy();
      press('Next row of the example', about);
      press('Step', about);
      expect(within(about.getByRole('table', { name: 'Values' })).getByRole('row', { name: /What it gives true/ })).toBeTruthy();
      press('Made-up majority');
      expect(elements(block)).toMatchObject([{ kind: 'twice', inputs: 3, op: 'most' }]);
      expect(picture().textContent).toContain('most of 3');
      commit('Voters', '2');
      choose('How many', 'all');
      expect(elements(block)).toMatchObject([{ inputs: 2, op: 'all' }]);
      choose('Port 1 comes from', 'reset');
      choose('Port 2 comes from', 'reset');
      fireEvent.click(inspector().getByText('About Made-up majority, and try it'));
      const own = within(inspector().getByText('About Made-up majority, and try it').closest('details')!);
      fireEvent.click(own.getByRole('checkbox', { name: 'port 1' }));
      fireEvent.click(own.getByRole('checkbox', { name: 'port 2' }));
      press('Step', own);
      expect(within(own.getByRole('table', { name: 'Values' })).getByRole('row', { name: /What it gives true/ })).toBeTruthy();
    } finally { list.pop(); }
  });
});

describe('editing', () => {
  const drawn = () => {
    const made = empty();
    const not = done(addElement(made.p, made.block, 'NOT'));
    const p = done(joinLogic(not.p, made.block, made.ports.reset, { element: not.id, at: 1 })).p;
    return { ...made, p: done(joinLogic(p, made.block, not.id, { port: made.ports.fault })).p, element: not.id };
  };
  const shape = (name: RegExp) => within(picture()).getByRole('button', { name }) as unknown as HTMLElement;

  it('removes with Delete, asks first where lines go with it, and Undo brings all back', () => {
    const { p, block, element } = drawn();
    open(p, block);
    const before = store.project;
    key(shape(/^NOT, NOT/), 'Delete');
    const asked = within(main().getByRole('alertdialog'));
    expect(asked.getByText('The line from reset to port 1 of NOT.')).toBeTruthy();
    expect(asked.getByText('The line from NOT to fault.')).toBeTruthy();
    expect(store.edits).toBe(0);
    press('Remove', asked);
    expect(elements(block)).toEqual([]);
    expect(blockById(store.project, block)!.ports.find((x) => x.name === 'fault')!.from).toBeUndefined();
    expect(store.project.removedIds?.[element]).toBeTruthy();
    expect(store.edits).toBe(1);
    undo();
    expect(store.project).toBe(before);
  });

  it('moves with M and the arrows, in one step, and a move is no change of the design', () => {
    const { p, block, element } = drawn();
    open(p, block);
    const at = () => drawLogic(store.project, blockById(store.project, block)!, { types: true }).elements[0];
    const [x, y, before] = [at().x, at().y, store.project];
    key(shape(/^NOT, NOT/), 'm');
    key(shape(/^NOT, NOT/), 'ArrowRight');
    key(shape(/^NOT, NOT/), 'Enter');
    expect([at().x, at().y]).toEqual([x + 10, y]);
    expect(store.project.blockPlaces!.find((d) => d.id === block)!.at[element]).toEqual({ x: x + 10, y });
    expect(store.edits).toBe(1);
    expect(diff(designOf(before), designOf(store.project))).toEqual([]);
  });

  it('has a list that says all, and marks an error at its element', () => {
    const { p, block } = drawn();
    const open_ = done(addElement(p, block, 'AND'));
    open(open_.p, block);
    expect(shape(/^AND, AND.*Error: Ports 1 and 2 of AND "AND" have no line\./).textContent).toContain('! Error');
    press('List');
    const table = within(main().getByRole('table', { name: 'Elements of guard' }));
    expect(table.getByRole('row', { name: /^NOT NOT NOT port 1: reset bool/ })).toBeTruthy();
    expect(table.getByRole('row', { name: /! Error\. Ports 1 and 2 of AND/ })).toBeTruthy();
    expect(within(main().getByRole('table', { name: 'Ports of guard' })).getByRole('row', { name: /fault out port bool NOT/ })).toBeTruthy();
  });

  it('shows but changes nothing when read only', async () => {
    const { p, block, element } = drawn();
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: () => {} }));
    vi.resetModules();
    const fresh = await import('../src/webview/model/store');
    const app = await import('../src/webview/App');
    go(block, element);
    render(<fresh.ProjectProvider><app.Shell /></fresh.ProjectProvider>);
    act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type: 'project', reason: 'load', session: 1, revision: 'r1', project: p, folder: '/work/icd', name: 'icd', kind: 'folder', user: 'Ann', readOnly: 'You can only read this.' } as ToWebview })));
    vi.unstubAllGlobals();
    expect(main().getByRole('button', { name: 'Add element' }).matches(':disabled')).toBe(true);
    expect(inspector().getByRole('combobox', { name: 'Port 1 comes from' }).matches(':disabled')).toBe(true);
    key(shape(/^NOT, NOT/), 'Delete');
    expect(main().queryByRole('alertdialog')).toBeNull();
  });
});
