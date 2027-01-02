import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressOf, blockItem, missingParts } from '../src/core/targets';
import { runChecks } from '../src/core/checks';
import { Shell } from '../src/webview/App';
import { currentRoute, href, navigate, parseHash } from '../src/webview/lib/router';
import { emptyProject } from '../src/core/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, SoftwareBlock } from '../src/core/model/types';
import { BLOCK, PORT, withBlocks } from './blocks/fixture';

/* Issue 439, the first part: the screen Blocks, its address and the list. */

let store: ReturnType<typeof useProject>;
function Spy() {
  store = useProject();
  return null;
}
const open = (hash: string, project: Project = withBlocks()) => {
  act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  const shown = render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
  // This file is about the list. The diagram is in blocksDiagram.test.tsx.
  const list = screen.queryByRole('button', { name: 'List' });
  if (list) fireEvent.click(list);
  return shown;
};
const main = () => within(screen.getByRole('main'));
const table = (name: string) => within(main().getByRole('table', { name }));
const properties = () => within(main().getByRole('region', { name: 'Properties of the selection' }));
/** The value beside a label of the first list that has it. */
const value = (label: string) => properties().getAllByText(label, { selector: 'dt' })[0].nextElementSibling!.textContent;
const above = () => within(main().getByRole('navigation', { name: 'Blocks above' }));
const here = () => above().getByText((_, el) => el?.getAttribute('aria-current') === 'location').textContent;
const name = (n: string) => main().getByRole('button', { name: n });
const address = () => currentRoute().target;

/** The program one level deeper: nav_filter is a parent with a block in it. */
function threeLevels(): Project {
  const p = withBlocks();
  return {
    ...p,
    blocks: [
      ...p.blocks!.map((b) => (b.id === BLOCK.filter ? { ...b, kind: 'parent' as const, source: undefined } : b)),
      { id: 'ICD-BLK-100005', name: 'deep', kind: 'code', parent: BLOCK.filter, ports: [] },
    ],
  };
}

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the screen Blocks', () => {
  it('starts with the root blocks, and names the LRUs that run each', () => {
    const p = withBlocks();
    open('#/blocks', p);
    const row = within(table('Root blocks').getByRole('row', { name: /exec/ }));
    expect(row.getByText('parent block')).toBeTruthy();
    expect(row.getByText('100 Hz')).toBeTruthy();
    expect(row.getByText(p.devices[0].id)).toBeTruthy();
    expect(main().queryByRole('table', { name: /^Lines/ })).toBeNull();
  });

  it('is walked down three levels and back up with the keyboard', () => {
    open('#/blocks', threeLevels());
    // Enter on the name of a parent opens it, and the keyboard is at its name.
    name('exec').focus();
    fireEvent.keyDown(name('exec'), { key: 'Enter' });
    expect(address()).toEqual({ block: BLOCK.exec });
    expect(here()).toBe('exec');
    expect(document.activeElement?.textContent).toBe('exec');
    fireEvent.keyDown(name('nav_filter'), { key: 'Enter' });
    expect(here()).toBe('nav_filter');
    expect(table('Blocks inside nav_filter').getByRole('row', { name: /^deep( ! (Error|Warning))? code block/ })).toBeTruthy();
    // The names above lead back. A link is followed by Enter, which the browser turns into a click.
    fireEvent.click(above().getByRole('link', { name: 'exec' }));
    expect(here()).toBe('exec');
    fireEvent.click(above().getByRole('link', { name: 'Root blocks' }));
    expect(here()).toBe('Root blocks');
  });

  it('opens a parent by double click, and selects a block that is no parent by Enter', () => {
    open(`#/blocks?block=${BLOCK.exec}`);
    // Enter on another block is left to the button, which the browser clicks.
    expect(fireEvent.keyDown(name('nav_filter'), { key: 'Enter' })).toBe(true);
    expect(address()).toEqual({ block: BLOCK.exec });
    fireEvent.click(name('nav_filter'));
    expect(address()).toEqual({ block: BLOCK.exec, item: BLOCK.filter });
    cleanup();
    open('#/blocks');
    fireEvent.doubleClick(table('Root blocks').getByRole('row', { name: /exec/ }));
    expect(address()).toEqual({ block: BLOCK.exec });
  });

  it('opens a parent by its link without selecting it', () => {
    open('#/blocks');
    fireEvent.click(main().getByRole('link', { name: 'Open exec' }));
    expect(address()).toEqual({ block: BLOCK.exec });
  });

  it('lists the blocks and lines of the open parent with names', () => {
    open(`#/blocks?block=${BLOCK.exec}`);
    const blocks = table('Blocks inside exec');
    expect(blocks.getByRole('row', { name: /monitor( ! (Error|Warning))? logic block 2 25 Hz value alarm/ })).toBeTruthy();
    expect(blocks.getByRole('row', { name: /nav_filter( ! (Error|Warning))? code block 1 100 Hz, as its parent pitch, read_clock, queue baro_alt, nav_state, queue_out/ })).toBeTruthy();
    const lines = table('Lines inside exec');
    expect(lines.getByRole('row', { name: /baro_alt.*nav_filter\.baro_alt monitor\.value double, ft/ })).toBeTruthy();
    expect(lines.getByRole('row', { name: /monitor\.alarm modes\.alarm bool/ })).toBeTruthy();
  });

  it('says all values of a block in words, and of the open parent when nothing is selected', () => {
    const p = withBlocks();
    open(`#/blocks?block=${BLOCK.exec}`, p);
    expect(value('Name')).toBe('exec');
    expect(value('Runs on')).toBe(p.devices[0].id);
    fireEvent.click(name('nav_filter'));
    expect(value('Kind')).toBe('code block');
    expect(value('Inside')).toBe('exec');
    expect(value('Order, as set')).toBe('1');
    expect(value('Number, in the order in which they run')).toBe('1');
    expect(value('Rate')).toBe('100 Hz, as its parent');
    expect(value('Start step')).toBe('not set, so 1');
    expect(value('Source file')).toBe('src/nav/nav_filter.cpp');
    expect(value('Bazel label')).toBe('//src/nav:nav_filter');
    expect(properties().getByRole('list', { name: 'Low-level requirements that it owns' }).textContent).toMatch(/^LLR-1 · Filter the altitude/);
    expect(name('nav_filter').getAttribute('aria-current')).toBe('true');
    expect(screen.getByRole('group', { name: 'Place in the workbench' }).textContent).toMatch(/Blocks.*exec.*nav_filter/);
  });

  it('says all values of a port, and of a line with the port that it feeds', () => {
    const p = withBlocks();
    // The line of monitor.value.
    open(`#/blocks?block=${BLOCK.exec}&item=${PORT.value}`, p);
    expect(properties().getByRole('heading', { name: 'Line to monitor.value' })).toBeTruthy();
    expect(value('Signal name')).toBe('baro_alt');
    expect(value('Kind of line')).toBe('one value');
    expect(value('Reads the value of the last step')).toBe('yes');
    expect(value('Rate change')).toMatch(/^yes/);
    cleanup();
    // With its block open, the same ID is the port: the line is drawn in the parent.
    open(`#/blocks?block=${BLOCK.monitor}&item=${PORT.value}`, p);
    expect(properties().getByRole('heading', { name: 'monitor.value' })).toBeTruthy();
    expect(value('Direction')).toBe('in port');
    cleanup();
    open(`#/blocks?item=${PORT.mode}`, p);
    expect(value('Value before the first step')).toBe('Mode::Standby');
    cleanup();
    // A port of a root says what of the ICD it is.
    open(`#/blocks?item=${PORT.execPitch}`, p);
    expect(value('In the ICD')).toContain(`${p.devices[0].id}: signal ${p.signals[0].name} in `);
    expect(main().getByRole('region', { name: 'Properties of the selection' }).textContent).not.toMatch(/ICD-(BLK|BTY|DEV|SIG|MSG)-/);
  });

  it('shows the ports of a block as buttons that select them', () => {
    open(`#/blocks?block=${BLOCK.exec}&item=${BLOCK.filter}`);
    fireEvent.click(properties().getByRole('button', { name: 'read_clock' }));
    expect(address()).toEqual({ block: BLOCK.exec, item: PORT.clock });
    expect(value('Returns')).toBe('bool');
    expect(value('Parameters')).toBe('ticks: out, uint64');
  });

  it('opens the same parent and selection again from its address', () => {
    open(`#/blocks?block=${BLOCK.exec}`);
    fireEvent.click(name('monitor'));
    const { screen: at, param, target } = currentRoute();
    const hash = href(at, param, target);
    expect(parseHash(hash)).toMatchObject({ screen: 'blocks', target: { block: BLOCK.exec, item: BLOCK.monitor } });
    cleanup();
    act(() => navigate('signals'));
    open(hash);
    expect(here()).toBe('exec');
    expect(value('Name')).toBe('monitor');
  });

  it('is led to by an ID alone, as a finding has it', () => {
    const p = withBlocks();
    expect(addressOf(p, 'blocks', BLOCK.exec)).toEqual({ target: { item: BLOCK.exec } });
    expect(addressOf(p, 'blocks', BLOCK.filter)).toEqual({ target: { block: BLOCK.exec, item: BLOCK.filter } });
    expect(addressOf(p, 'blocks', PORT.value)).toEqual({ target: { block: BLOCK.exec, item: PORT.value } });
    expect(addressOf(p, 'blocks', PORT.execAlarm)).toEqual({ target: { block: BLOCK.exec, item: PORT.execAlarm } });
    expect(addressOf(p, 'blocks', PORT.navState)).toEqual({ target: { block: BLOCK.exec, item: PORT.navState } });
    expect(addressOf(p, 'blocks', 'ICD-BLK-999999')).toEqual({});
    expect(blockItem(p, `${BLOCK.monitor}-E100002`)).toMatchObject({ kind: 'element', name: 'on-delay element', in: BLOCK.monitor });
    expect(blockItem(p, `${BLOCK.monitor}-E100002.1`)).toMatchObject({ kind: 'line', in: BLOCK.monitor });
    expect(blockItem(p, `${BLOCK.modes}-T100001`)).toMatchObject({ kind: 'transition', name: 'transition from Standby to Active' });
  });

  it('says that what an address names is gone, and shows the rest', () => {
    const p = withBlocks();
    open('#/blocks?block=ICD-BLK-999999', p);
    expect(main().getByRole('alert').textContent).toMatch(/not in the project any more/);
    expect(table('Root blocks').getByRole('row', { name: /exec/ })).toBeTruthy();
    cleanup();
    open(`#/blocks?block=${BLOCK.exec}&item=ICD-BLK-999999`, p);
    expect(main().getByRole('alert').textContent).toMatch(/selects is not in the project/);
    expect(value('Name')).toBe('exec');
    expect(missingParts(p, { screen: 'blocks', target: { block: 'ICD-BLK-999999', item: PORT.value } })).toMatchObject([{ kind: 'block', main: true }]);
    expect(missingParts(p, { screen: 'blocks', target: { block: BLOCK.exec, item: 'x' } })).toMatchObject([{ kind: 'item' }]);
  });

  it('says where a selection is that the open parent does not hold', () => {
    open(`#/blocks?block=${BLOCK.monitor}&item=${BLOCK.modes}`);
    fireEvent.click(main().getByRole('link', { name: 'Show where it is' }));
    expect(address()).toEqual({ block: BLOCK.exec, item: BLOCK.modes });
  });

  it('opens on a project whose blocks are inside each other', () => {
    const p = withBlocks();
    const blocks = p.blocks!.map((b) => (b.id === BLOCK.exec ? { ...b, parent: BLOCK.filter } : b));
    open(`#/blocks?block=${BLOCK.exec}`, { ...p, blocks });
    expect(table('Blocks inside exec').getByRole('row', { name: /nav_filter/ })).toBeTruthy();
  });

  it('lists the blocks that no root block leads to, as a merge can leave them', () => {
    const p = withBlocks();
    // exec and nav_filter are inside each other, modes is inside one that is gone, and no root is left.
    const parents: Record<string, string> = { [BLOCK.exec]: BLOCK.filter, [BLOCK.modes]: 'ICD-BLK-999999' };
    const q = { ...p, blocks: p.blocks!.map((b) => (parents[b.id] ? { ...b, parent: parents[b.id] } : b)) };
    open('#/blocks', q);
    expect(main().getByText('No root blocks.')).toBeTruthy();
    const rows = table('Blocks without a root block').getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('button')[0].textContent);
    // monitor is inside exec, so exec leads to it.
    expect(rows).toEqual(['exec', 'modes', 'nav_filter']);
    fireEvent.click(name('modes'));
    expect(value('Inside')).toBe('a block that is gone');
    fireEvent.click(name('exec'));
    expect(value('Inside')).toMatch(/So it is inside itself/);
    // An ID alone leads to the list that shows it, and not to the parent that is gone.
    expect(addressOf(q, 'blocks', BLOCK.modes)).toEqual({ target: { item: BLOCK.modes } });
    cleanup();
    open('#/blocks', p);
    expect(main().queryByRole('table', { name: 'Blocks without a root block' })).toBeNull();
  });

  it('says what a port without a first value begins with, by its type', () => {
    const p = withBlocks();
    const first = (id: string, change: object, types = p.blockTypes) => {
      cleanup();
      open(`#/blocks?item=${id}`, { ...p, blockTypes: types, blocks: p.blocks!.map((b) => ({ ...b, ports: b.ports.map((x) => (x.id === id ? { ...x, ...change } : x)) })) });
      return value('Value before the first step');
    };
    expect(first(PORT.altitude, { initial: undefined })).toBe('not set, so 0');
    expect(first(PORT.altitude, { initial: undefined, type: { base: 'bool', length: 3 } })).toBe('not set, so false, for each element');
    expect(first(PORT.altitude, { initial: '2', type: { base: 'float', length: 3 } })).toBe('2, for each element');
    expect(first(PORT.altitude, { initial: undefined, type: undefined })).toBe('not set');
    expect(first(PORT.mode, { initial: undefined })).toBe('not set, so Mode::Standby');
    const noZero = p.blockTypes!.map((t) => (t.values ? { ...t, values: t.values.map((v) => ({ ...v, number: String(Number(v.number) + 1) })) } : t));
    expect(first(PORT.mode, { initial: undefined }, noZero)).toBe('not set, and Mode has no value with the number 0');
    expect(first(PORT.navState, {})).toBe('not set, so as type NavState begins');
    // The type was changed after the value was chosen. The name is still known, and no ID is shown.
    expect(first(PORT.mode, { type: { base: 'uint8' } })).toBe('Mode::Standby');
    cleanup();
    // A port that passes a value on has none of its own.
    open(`#/blocks?item=${PORT.handleOut}`, p);
    expect(value('Passes on')).toBe('queue');
    expect(properties().queryByText('Value before the first step')).toBeNull();
  });

  it('shows 2,000 blocks and their lines a page at a time, with what is selected on the page', () => {
    const p = withBlocks();
    const id = (n: number) => `ICD-BLK-${200000 + n}`;
    const many: SoftwareBlock[] = Array.from({ length: 2000 }, (_, n) => ({
      id: id(n), name: `b${String(n).padStart(4, '0')}`, kind: 'code', parent: BLOCK.exec,
      ports: [{ id: `${id(n)}-P100001`, name: 'out', place: 1, direction: 'out', type: { base: 'bool' } }, { id: `${id(n)}-P100002`, name: 'in_port', place: 2, direction: 'in', type: { base: 'bool' }, ...(n > 0 && { from: `${id(n - 1)}-P100001` }) }],
    }));
    const big = { ...p, blocks: [p.blocks![0], ...many] };
    open(`#/blocks?block=${BLOCK.exec}&item=${id(1500)}`, big);
    const rows = (label: string) => table(label).getAllByRole('row').length - 1;
    expect(rows('Blocks inside exec')).toBe(200);
    expect(rows('Lines inside exec')).toBe(200);
    expect(name('b1500').getAttribute('aria-current')).toBe('true');
    // Turning a page selects nothing, and a selection on it does not turn back.
    fireEvent.click(main().getAllByRole('button', { name: 'Next page of blocks' })[0]);
    expect(address()).toEqual({ block: BLOCK.exec, item: id(1500) });
    fireEvent.click(name('b1700'));
    expect(name('b1700').getAttribute('aria-current')).toBe('true');
    // A line that is selected is on the page of the lines. The page of the blocks stays.
    cleanup();
    open(`#/blocks?block=${BLOCK.exec}&item=${id(1999)}-P100002`, big);
    expect(main().getByRole('button', { name: /line to b1999\.in_port/ }).getAttribute('aria-current')).toBe('true');
    // Much to draw: on a busy computer it takes longer than the usual limit.
  }, 30_000);

  it('selects an out port of a root on the list of roots without opening the root', () => {
    open(`#/blocks?item=${BLOCK.exec}`);
    fireEvent.click(properties().getByRole('button', { name: 'alarm' }));
    expect(address()).toEqual({ item: PORT.execAlarm });
    expect(here()).toBe('Root blocks');
    expect(properties().getByRole('heading', { name: 'exec.alarm' })).toBeTruthy();
    // A link to its line names the root, and shows the line.
    cleanup();
    open(`#/blocks?block=${BLOCK.exec}&item=${PORT.execAlarm}`);
    expect(properties().getByRole('heading', { name: 'Line to exec.alarm' })).toBeTruthy();
  });

  it('without blocks says what it is for, offers only to add one, and changes nothing', () => {
    const p = sampleProject();
    open('#/blocks', p);
    expect(main().getByText(/This project has no blocks/)).toBeTruthy();
    expect(main().queryAllByRole('button').filter((b) => !b.classList.contains('lede-more')).map((b) => b.textContent)).toEqual(['Types', 'Add block']);
    expect(store.project).toBe(p);
    expect(runChecks(p).findings.filter((f) => f.where === 'blocks')).toEqual([]);
    cleanup();
    open('#/blocks', emptyProject());
    expect(screen.getByRole('heading', { name: 'No blocks yet' })).toBeTruthy();
  });
});
