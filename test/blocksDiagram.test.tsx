import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { currentRoute } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { drawingOf, NO_WAY } from '../src/webview/components/blocks/drawing';
import { placeFindings } from '../src/webview/components/blocks/findings';
import type { Finding } from '../src/core/checks/types';
import type { Project, SoftwareBlock } from '../src/core/model/types';
import { BLOCK, PORT, withBlocks } from './blocks/fixture';
import { withRatesMarked } from './blocks/ratesMarked';

/* Issue 439, the second part: the diagram of the screen Blocks. */

/** Findings that stand in for the rules about blocks (issue 432). */
const extra = vi.hoisted(() => [] as unknown[]);
vi.mock('../src/core/dispositions', async (original) => {
  const real = await original<typeof import('../src/core/dispositions')>();
  return { ...real, sortFindings: (...of: Parameters<typeof real.sortFindings>) => { const s = real.sortFindings(...of); return { ...s, open: [...s.open, ...(extra as typeof s.open)] }; } };
});

let store: ReturnType<typeof useProject>;
function Spy() {
  store = useProject();
  return null;
}
const open = (hash: string, project: Project = withBlocks()) => {
  act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  return render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
};
const main = () => within(screen.getByRole('main'));
const diagram = (name: string) => main().getByRole('group', { name });
const shape = (label: RegExp) => main().getByRole('button', { name: label });
const address = () => currentRoute().target;
const key = (k: string, more: object = {}) => fireEvent.keyDown(document.activeElement!, { key: k, ...more });
const zoom = () => screen.getByRole('main').querySelector('.cv-bar [role=status]')!.textContent;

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

/** 300 blocks in a chain under one parent. */
function many(count = 300): Project {
  const id = (i: number) => `ICD-BLK-${200000 + i}`;
  const blocks: SoftwareBlock[] = [
    { id: id(0), name: 'top', kind: 'parent', rateHz: 100, ports: [] },
    ...Array.from({ length: count }, (_, n): SoftwareBlock => ({
      id: id(n + 1), name: `block_${n + 1}`, kind: 'code', parent: id(0),
      ports: [
        { id: `${id(n + 1)}-P100001`, name: 'x', place: 1, direction: 'in', type: { base: 'double' }, ...(n ? { from: `${id(n)}-P100002` } : {}) },
        { id: `${id(n + 1)}-P100002`, name: 'y', place: 2, direction: 'out', type: { base: 'double' } },
      ],
    })),
  ];
  return { ...withBlocks(), blocks, blockPlaces: [] };
}

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { extra.length = 0; cleanup(); vi.restoreAllMocks(); });

describe('what the diagram shows', () => {
  it('has the blocks of one parent with their numbers, rates and ports', () => {
    const d = drawingOf(withBlocks(), BLOCK.exec);
    expect(d.boxes.map((b) => [b.name, b.number, b.rate])).toEqual([
      ['nav_filter', '1', '100 Hz, as its parent'], ['monitor', '2', '25 Hz'], ['modes', '3', '100 Hz, as its parent'],
    ]);
    expect(d.boxes[0].ports.filter((p) => !p.out).map((p) => p.name)).toEqual(['pitch', 'read_clock', 'queue']);
    expect(d.edges.map((e) => [e.name, e.out])).toEqual([['pitch', false], ['alarm', true]]);
    expect(d.lines.map((l) => l.id).sort()).toEqual([PORT.pitch, PORT.value, PORT.modesAlarm, PORT.execAlarm].sort());
    expect(d.leftOut).toEqual([]);
  });

  it('keeps the stored places, and passes over a place that no screen can show', () => {
    const p = withBlocks();
    const d = drawingOf(p, BLOCK.exec);
    expect(d.boxes.find((b) => b.id === BLOCK.filter)).toMatchObject({ x: 40, y: 40 });
    expect(d.boxes.find((b) => b.id === BLOCK.monitor)).toMatchObject({ x: 360, y: 40 });
    const wild = { ...p, blockPlaces: [{ id: BLOCK.exec, at: { [BLOCK.filter]: { x: Infinity, y: 0 }, [BLOCK.monitor]: { x: 1e12, y: 0 } } }] };
    expect(drawingOf(wild, BLOCK.exec).boxes.every((b) => Number.isFinite(b.x) && Math.abs(b.x) < 1e6)).toBe(true);
  });

  it('numbers a block by its whole way from the root', () => {
    expect(drawingOf(threeLevels(), BLOCK.filter).boxes.map((b) => b.number)).toEqual(['1.1']);
  });

  it('says in words what it cannot draw, with names and no ID', () => {
    const p = withBlocks();
    const blocks = p.blocks!.map((b) => (b.id === BLOCK.monitor ? { ...b, ports: b.ports.map((x) => (x.id === PORT.value ? { ...x, from: 'ICD-BLK-999999-P100001' } : x)) } : b));
    const d = drawingOf({ ...p, blocks }, BLOCK.exec);
    expect(d.leftOut).toEqual(['The line from a port that is gone to monitor.value is not drawn. There is no port at its end "from".']);
    expect(d.lines.map((l) => l.id)).not.toContain(PORT.value);
  });

  it('cuts a long name on the drawing only', () => {
    const p = withBlocks();
    const long = 'navigation_filter_of_the_left_side';
    const [box] = drawingOf({ ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.filter ? { ...b, name: long } : b)) }, BLOCK.exec).boxes;
    expect(box.name).toBe('navigation_filter…');
    expect(box.label).toContain(long);
  });

  it('opens on blocks that are inside each other', () => {
    const p = withBlocks();
    const blocks = p.blocks!.map((b) => (b.id === BLOCK.exec ? { ...b, parent: BLOCK.filter } : b));
    expect(drawingOf({ ...p, blocks }, BLOCK.exec).boxes.map((b) => b.number)).toEqual(['1', '2', '3']);
  });

  it('puts each finding in one place: at the line that is shown, or else at the block', () => {
    const f = (level: Finding['level'], item: string, at: Finding['where'] = 'blocks'): Finding => ({ id: item + level, rule: 'x', evidence: '', item, level, text: '', where: at, devices: [], targets: [{ label: '', action: 'Open', screen: at, target: { block: BLOCK.exec, item } }] });
    const p = withBlocks();
    const all = [f('Warning', PORT.value), f('Warning', BLOCK.monitor), f('Error', BLOCK.monitor), f('Info', BLOCK.modes), f('Error', BLOCK.filter, 'checks'), f('Warning', PORT.mode)];
    const short = (m: ReadonlyMap<string, readonly { level: string }[]>) => [...m].map(([id, marks]) => [id, ...marks.map((x) => x.level)]);
    const inside = placeFindings(p, all, BLOCK.exec, drawingOf(p, BLOCK.exec));
    // The worst first. The port mode has no line, so it counts for its block.
    expect(short(inside.blocks)).toEqual([[BLOCK.monitor, 'Error', 'Warning'], [BLOCK.modes, 'Warning']]);
    expect(short(inside.lines)).toEqual([[PORT.value, 'Warning']]);
    // Where that line is not shown, the block has it.
    expect(short(placeFindings(p, [f('Warning', PORT.value)], undefined, undefined).blocks)).toEqual([[BLOCK.monitor, 'Warning']]);
  });
});

describe('the diagram on the screen', () => {
  it('is what the screen starts with, and the list is one click away with the same address', () => {
    const p = withRatesMarked();
    open(`#/blocks?block=${BLOCK.exec}&item=${BLOCK.monitor}`, p);
    expect(diagram('Diagram of exec')).toBeTruthy();
    expect(shape(/^monitor, logic block, number 2, rate 25 Hz, in ports: value, out ports: alarm(\. Warning: a finding of the checks)?$/).getAttribute('aria-current')).toBe('true');
    expect(main().queryByRole('table', { name: 'Blocks inside exec' })).toBeNull();
    fireEvent.click(main().getByRole('button', { name: 'List' }));
    expect(main().queryByRole('group', { name: 'Diagram of exec' })).toBeNull();
    expect(address()).toEqual({ block: BLOCK.exec, item: BLOCK.monitor });
    // All that the diagram says is in the list: the ports of the parent too.
    expect(within(main().getByRole('table', { name: 'Ports of exec' })).getByRole('row', { name: /alarm out port bool/ })).toBeTruthy();
    expect(store.project).toBe(p);
  });

  it('selects with the mouse: a block, a line, a port, and nothing', () => {
    open(`#/blocks?block=${BLOCK.exec}`);
    fireEvent.click(shape(/^nav_filter, code block/));
    expect(address()).toEqual({ block: BLOCK.exec, item: BLOCK.filter });
    fireEvent.click(shape(/^Line from nav_filter\.baro_alt to monitor\.value\. signal baro_alt\. type double\. thin line/));
    expect(address()).toEqual({ block: BLOCK.exec, item: PORT.value });
    fireEvent.click(shape(/^nav_filter, code block/).querySelector(`[data-item="${PORT.clock}"]`)!);
    expect(address()).toEqual({ block: BLOCK.exec, item: PORT.clock });
    fireEvent.click(shape(/^pitch, in port of exec, in the ICD/));
    expect(address()).toEqual({ block: BLOCK.exec, item: PORT.execPitch });
    fireEvent.click(diagram('Diagram of exec'));
    expect(address()).toEqual({ block: BLOCK.exec });
  });

  it('is walked down three levels and back up with the keyboard', () => {
    const p = threeLevels();
    open('#/blocks', p);
    shape(/^exec, parent block/).focus();
    key('Enter');
    expect(address()).toEqual({ block: BLOCK.exec });
    expect(document.activeElement?.textContent).toBe('exec');
    shape(/^nav_filter, parent block/).focus();
    key('Enter');
    expect(address()).toEqual({ block: BLOCK.filter });
    expect(shape(/^deep, code block, number 1\.1/)).toBeTruthy();
    fireEvent.click(within(main().getByRole('navigation', { name: 'Blocks above' })).getByRole('link', { name: 'exec' }));
    expect(diagram('Diagram of exec')).toBeTruthy();
    expect(store.project).toBe(p);
  });

  it('opens a parent and a logic block by double click, and not a code block', () => {
    open(`#/blocks?block=${BLOCK.exec}`);
    fireEvent.doubleClick(shape(/^nav_filter, code block/));
    expect(address()).toEqual({ block: BLOCK.exec });
    fireEvent.doubleClick(shape(/^monitor, logic block/));
    expect(address()).toEqual({ block: BLOCK.monitor });
    expect(main().getByRole('group', { name: 'Logic diagram of monitor' })).toBeTruthy();
    cleanup();
    open('#/blocks');
    fireEvent.doubleClick(shape(/^exec, parent block/));
    expect(address()).toEqual({ block: BLOCK.exec });
  });

  it('goes with the arrows from block to block, and has one place in the Tab order', () => {
    open(`#/blocks?block=${BLOCK.exec}`);
    const inOrder = () => [...diagram('Diagram of exec').querySelectorAll('[data-key][tabindex="0"]')].map((x) => x.getAttribute('aria-label'));
    expect(inOrder()).toEqual([expect.stringMatching(/^pitch, in port of exec, in the ICD /)]);
    shape(/^pitch, in port/).focus();
    key('ArrowRight');
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^nav_filter/);
    key('ArrowDown');
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^monitor/);
    expect(inOrder()).toHaveLength(1);
    expect(inOrder()[0]).toMatch(/^monitor/);
    key(' ');
    expect(address()).toEqual({ block: BLOCK.exec, item: BLOCK.monitor });
  });

  it('zooms and moves the view with keys and buttons, down to a size that can be read', () => {
    open(`#/blocks?block=${BLOCK.exec}`);
    const frame = diagram('Diagram of exec');
    const width = () => Number(frame.querySelector('svg')!.getAttribute('width'));
    const full = width();
    frame.focus();
    key('+');
    expect(zoom()).toBe('125 %');
    expect(width()).toBeCloseTo(full * 1.25);
    for (let i = 0; i < 5; i++) key('-');
    expect(zoom()).toBe('75 %');
    expect((main().getByRole('button', { name: 'Zoom out' }) as HTMLButtonElement).disabled).toBe(true);
    key('0');
    expect(zoom()).toBe('100 %');
    key('ArrowRight');
    expect(frame.scrollLeft).toBe(80);
    // With Shift the view moves, also when a block has the keyboard.
    shape(/^monitor/).focus();
    key('ArrowRight', { shiftKey: true });
    expect(frame.scrollLeft).toBe(160);
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^monitor/);
  });

  it('shows only a part of a very long chain with Fit, and says so', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    open('#/blocks?block=ICD-BLK-200000', many());
    fireEvent.click(main().getByRole('button', { name: 'Fit' }));
    expect(zoom()).toBe('75 %');
    expect(main().getByText(/too small to read, so not all is in sight/)).toBeTruthy();
  });

  it('shows all of a large diagram with Fit, with numbers in place of letters too small to read', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    const p = many(20);
    open('#/blocks?block=ICD-BLK-200000', p);
    const svg = () => diagram('Diagram of top').querySelector('svg')!;
    const { bounds } = drawingOf(p, 'ICD-BLK-200000');
    // It opens at a size that can be read.
    expect(zoom()).toBe('75 %');
    fireEvent.click(main().getByRole('button', { name: 'Fit' }));
    expect(Number(svg().getAttribute('width'))).toBeLessThanOrEqual(800);
    expect(Number(svg().getAttribute('height'))).toBeLessThanOrEqual(window.innerHeight);
    expect(Number(svg().getAttribute('width')) / bounds.w).toBeLessThan(0.7);
    expect(svg().getAttribute('class')).toMatch(/far/);
    expect(main().getByText(/At this size the names are not shown/)).toBeTruthy();
    expect((main().getByRole('button', { name: 'Zoom out' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('is moved by a drag, which selects nothing', () => {
    open(`#/blocks?block=${BLOCK.exec}`);
    const frame = diagram('Diagram of exec');
    // This DOM knows no pointer of a made-up event.
    frame.setPointerCapture = () => {};
    // On the ground: a drag on a block moves it.
    const box = frame.querySelector('svg')!;
    const pointer = (type: string, x: number, buttons: number) => {
      const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 0, button: 0, buttons });
      fireEvent(box, e);
    };
    pointer('pointerdown', 200, 1);
    pointer('pointermove', 150, 1);
    pointer('pointerup', 150, 0);
    fireEvent.click(box);
    expect(frame.scrollLeft).toBe(50);
    expect(address()).toEqual({ block: BLOCK.exec });
    fireEvent.click(shape(/^monitor/));
    expect(address()).toEqual({ block: BLOCK.exec, item: BLOCK.monitor });
  });

  it('says what it cannot draw, in both views', () => {
    const p = withBlocks();
    const blocks = p.blocks!.map((b) => (b.id === BLOCK.modes ? { ...b, ports: b.ports.map((x) => (x.id === PORT.modesAlarm ? { ...x, from: PORT.pitch } : x)) } : b));
    open(`#/blocks?block=${BLOCK.exec}`, { ...p, blocks });
    expect(main().getByRole('group', { name: 'Not shown as it is' }).textContent).toMatch(/to modes\.alarm is not drawn/);
    fireEvent.click(main().getByRole('button', { name: 'List' }));
    expect(main().getByRole('group', { name: 'Not shown as it is' })).toBeTruthy();
  });

  it('marks a line without a free way, and says what to do, also in the list', () => {
    const p = withBlocks();
    // Two blocks on one place: no line gets between them.
    const at = { [BLOCK.filter]: { x: 0, y: 0 }, [BLOCK.monitor]: { x: 10, y: 5 } };
    const stacked = { ...p, blockPlaces: [{ id: BLOCK.exec, at }] };
    expect(drawingOf(stacked, BLOCK.exec).lines.some((l) => !l.clean)).toBe(true);
    open(`#/blocks?block=${BLOCK.exec}`, stacked);
    expect(diagram('Diagram of exec').querySelector('.bk-unclean')).toBeTruthy();
    expect(main().getByText(/have the sign ⚠|has the sign ⚠/).textContent).toContain(NO_WAY);
    fireEvent.click(main().getByRole('button', { name: 'List' }));
    expect(within(main().getByRole('table', { name: 'Lines inside exec' })).getAllByText(NO_WAY, { exact: false }).length).toBeGreaterThan(0);
  });

  it('marks a block with a finding by a word, and in the list too', () => {
    extra.push({ id: 'x', rule: 'block-name', evidence: '', item: 'monitor', level: 'Error', text: 'Block monitor: what is wrong.', where: 'blocks', devices: [], targets: [{ label: '', action: 'Open', screen: 'blocks', target: { block: BLOCK.exec, item: BLOCK.monitor } }] });
    open(`#/blocks?block=${BLOCK.exec}`, withRatesMarked());
    expect(shape(/^monitor, logic block.*out ports: alarm\. Error: Block monitor: what is wrong\.$/).textContent).toContain('! Error');
    fireEvent.click(main().getByRole('button', { name: 'List' }));
    expect(within(main().getByRole('table', { name: 'Blocks inside exec' })).getByRole('row', { name: /^monitor Open monitor logic block.* ! Error\. Block monitor: what is wrong\. Show in Checks$/ })).toBeTruthy();
  });

  it('draws the diagram of a logic block', () => {
    open(`#/blocks?block=${BLOCK.monitor}`);
    expect(main().getByRole('group', { name: 'Logic diagram of monitor' })).toBeTruthy();
    expect(main().queryByRole('group', { name: 'Diagram of monitor' })).toBeNull();
  });

  it('draws 300 blocks once, and neither a drag nor a choice works them out again', () => {
    const p = many();
    open('#/blocks?block=ICD-BLK-200000', p);
    const d = drawingOf(p, 'ICD-BLK-200000');
    expect(diagram('Diagram of top').querySelectorAll('.bk-box')).toHaveLength(300);
    fireEvent.click(shape(/^block_7, code block/));
    expect(drawingOf(p, 'ICD-BLK-200000')).toBe(d);
    expect(store.project).toBe(p);
  });
});
