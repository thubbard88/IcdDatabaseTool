import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { linesOf } from '../src/core/blocks/find';
import { drawingOf, type Drawing } from '../src/webview/components/blocks/drawing';
import { runChecks } from '../src/core/checks';
import { placeFindings } from '../src/webview/components/blocks/findings';
import { placeLabels } from '../src/webview/components/blocks/labels';
import { ArrowHeads, LineStroke } from '../src/webview/components/blocks/Line';
import { lineFacts } from '../src/webview/components/blocks/words';
import { Shell } from '../src/webview/App';
import { currentRoute } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import type { BlockPort, Project, SoftwareBlock } from '../src/core/model/types';
import { BLOCK, PORT, TYPE, withBlocks } from './blocks/fixture';
import { block, blockId, in_, out, portId, program, signature } from './blocks/generate/programs';
import { withRatesMarked } from './blocks/ratesMarked';

/* Issue 440: the forms of lines, their names, types and marks, and the numbers of the blocks. */

/** Findings that stand in for the rules about blocks (issue 432). */
const extra = vi.hoisted(() => [] as unknown[]);
vi.mock('../src/core/dispositions', async (original) => {
  const real = await original<typeof import('../src/core/dispositions')>();
  return { ...real, sortFindings: (...of: Parameters<typeof real.sortFindings>) => { const s = real.sortFindings(...of); return { ...s, open: [...s.open, ...(extra as typeof s.open)] }; } };
});

const open = (hash: string, project: Project = withBlocks()) => {
  act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  return render(<ProjectProvider initial={project}><Shell /></ProjectProvider>);
};
const main = () => within(screen.getByRole('main'));
const svg = () => main().getByRole('group', { name: 'Diagram of exec' }).querySelector('svg')!;
const names = () => [...svg().querySelectorAll('.bk-signal')].map((x) => x.textContent);
const signs = () => [...svg().querySelectorAll('.bk-sign')].map((x) => x.textContent);
const check = (name: string) => main().getByRole('checkbox', { name });
const at = (hash: string) => `#/blocks?block=${BLOCK.exec}${hash}`;

const change = (p: Project, port: string, to: Partial<BlockPort>): Project => ({
  ...p, blocks: p.blocks!.map((b) => ({ ...b, ports: b.ports.map((x) => (x.id === port ? { ...x, ...to } : x)) })),
});
const lineTo = (p: Project, id: string, parent: string = BLOCK.exec) => lineFacts(p, linesOf(p, parent).find((l) => l.id === id)!);
const words = (p: Project, id: string, parent?: string) => lineTo(p, id, parent).marks.map((m) => m.word);

/** gps 100 Hz feeds pass (10 Hz, hands on) which feeds two receivers, and one of them runs at 10 Hz. */
function handedOn(): Project {
  const block = (n: number, name: string, rateHz: number | undefined, ports: Omit<BlockPort, 'id' | 'place'>[]): SoftwareBlock => ({
    id: `ICD-BLK-30000${n}`, name, kind: 'code', parent: 'ICD-BLK-300000', ...(rateHz ? { rateHz } : {}),
    ports: ports.map((x, i) => ({ ...x, id: `ICD-BLK-30000${n}-P${100001 + i}`, place: i + 1 })),
  });
  const type = { base: 'double' };
  const blocks: SoftwareBlock[] = [
    { id: 'ICD-BLK-300000', name: 'top', kind: 'parent', rateHz: 100, ports: [] },
    block(1, 'source', undefined, [{ name: 'fix', direction: 'out', type }]),
    block(2, 'pass', 10, [{ name: 'fix', direction: 'in', type, from: 'ICD-BLK-300001-P100001', rateChange: true }, { name: 'fix_on', direction: 'out', passesOn: 'ICD-BLK-300002-P100001' }]),
    block(3, 'fast', undefined, [{ name: 'fix', direction: 'in', type, from: 'ICD-BLK-300002-P100002', rateChange: true }]),
    block(4, 'slow', 10, [{ name: 'fix', direction: 'in', type, from: 'ICD-BLK-300002-P100002', rateChange: true }]),
  ];
  return { ...withBlocks(), blocks, blockPlaces: [] };
}

type Rect = { x: number; y: number; w: number; h: number };
const over = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function checkPlaces(d: Drawing, types: boolean) {
  const placed = [...placeLabels(d, types, new Map()).values()];
  const words = placed.flatMap((x) => [...x.boxes, x.name?.shown ? x.name : undefined]).filter((x) => x !== undefined).map((x) => ({ x: x.x, y: x.y, w: x.width, h: 14, text: x.text }));
  for (const [i, a] of words.entries()) {
    for (const b of d.boxes) expect(over(a, { x: b.x, y: b.y, w: b.width, h: b.height }), `${a.text} on ${b.name}`).toBe(false);
    for (const b of words.slice(i + 1)) expect(over(a, b), `${a.text} on ${b.text}`).toBe(false);
  }
  return words.map((x) => x.text);
}

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { extra.length = 0; cleanup(); vi.restoreAllMocks(); });

describe('what a line says', () => {
  it('has the form of its kind', () => {
    const p = withBlocks();
    expect(lineTo(p, PORT.value).kind).toBe('scalar');
    const typed = (base: string, length?: number) => lineTo(change(p, PORT.altitude, { type: { base, ...(length ? { length } : {}) } }), PORT.value);
    expect(typed('uint8', 64)).toMatchObject({ kind: 'array', type: 'uint8[64]' });
    expect(typed(TYPE.navState)).toMatchObject({ kind: 'struct', type: 'NavState' });
    expect(typed(TYPE.mode).kind).toBe('scalar');
    expect(typed(TYPE.queue).kind).toBe('opaque');
  });

  it('draws each form for a level, an upright and a line with two corners, the centre on the same way', () => {
    // The way of a line, and where a struct line and an array line stop, so that their sides do not stand out beside the tip.
    const ways = [
      [[0, 0, 50, 0], 'M0 0 L44 0', 'M0 0 L46 0'], [[0, 0, 0, 50], 'M0 0 L0 44', 'M0 0 L0 46'],
      [[0, 0, 20, 0, 20, 30, 50, 30], 'M0 0 L20 0 L20 30 L44 30', 'M0 0 L20 0 L20 30 L46 30'],
    ] as const;
    for (const [flat, struct, array] of ways) {
      const points = flat.flatMap((x, i) => (i % 2 ? [] : [{ x, y: flat[i + 1] }]));
      const all = points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');
      for (const [kind, drawn] of [['scalar', [all]], ['array', [array]], ['call', [all]], ['struct', [struct, struct, struct]]] as const) {
        const html = renderToStaticMarkup(<svg><LineStroke points={points} kind={kind} arrow="a" /></svg>);
        expect(html).toContain(`kind-${kind}`);
        // The drawn paths, and the one of the arrowhead, which goes up to the port.
        expect([...html.matchAll(/ d="([^"]*)"/g)].map((m) => m[1])).toEqual([...drawn, all]);
        expect(html).toContain(kind === 'struct' ? 'url(#a-struct)' : 'url(#a)');
      }
    }
  });

  it('draws a struct line in the measures of a nonvirtual bus in Simulink', () => {
    const css = readFileSync('src/webview/components/blocks/diagram.css', 'utf8');
    const rule = (selector: string) => css.split(`\n${selector} {`)[1].split('}')[0];
    const width = (selector: string) => Number(/stroke-width: ([\d.]+)/.exec(rule(selector))![1]);
    const line = width('.bk-form .bk-core');
    // Line, ground, dashes, ground, line: each as wide as the next. A dash and its space are three times that.
    expect([width('.bk-form.kind-struct .bk-stroke'), width('.bk-form .bk-gap')]).toEqual([5 * line, 3 * line]);
    expect(rule('.bk-form .bk-core')).toContain(`stroke-dasharray: ${3 * line} ${3 * line}`);
    const head = renderToStaticMarkup(<svg><ArrowHeads id="a" /></svg>);
    expect(head).toMatch(new RegExp(`id="a-struct"[^>]*markerWidth="${12 * line}" markerHeight="${13 * line}"`));
  });

  it('tells the forms apart by width and dashes, and by no colour', () => {
    const css = readFileSync('src/webview/components/blocks/diagram.css', 'utf8');
    const rule = (selector: string) => new RegExp(`\\n${selector.replaceAll('.', '\\.')} \\{([^}]*)\\}`).exec(css)![1];
    const width = (selector: string) => Number(/stroke-width: ([\d.]+)/.exec(rule(selector))![1]);
    expect(width('.bk-form.kind-array .bk-stroke')).toBeGreaterThan(2 * width('.bk-form path'));
    expect(width('.bk-form .bk-gap')).toBeLessThan(width('.bk-form.kind-struct .bk-stroke'));
    expect(rule('.bk-form .bk-gap')).toContain('var(--ground)');
    expect(rule('.bk-form .bk-core')).toContain('stroke-dasharray');
    expect(rule('.bk-form.kind-call .bk-stroke')).toContain('stroke-dasharray');
    for (const kind of ['array', 'struct', 'call']) expect(rule(`.bk-form.kind-${kind} .bk-stroke`)).not.toMatch(/stroke:|color/);
  });

  it('marks a delay, and hold or sample by the two rates', () => {
    const p = withBlocks();
    // nav_filter at 100 Hz feeds monitor at 25 Hz.
    expect(words(p, PORT.value)).toEqual(['delay', 'sample']);
    expect(words({ ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.monitor ? { ...b, rateHz: 200 } : b)) }, PORT.value)).toEqual(['delay', 'hold']);
    const equal = { ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.monitor ? { ...b, rateHz: 100 } : b)) };
    expect(words(equal, PORT.value)).toEqual(['delay', '']);
    expect(lineTo(equal, PORT.value).marks[1].text).toMatch(/two equal rates/);
    expect(words(p, PORT.modesAlarm)).toEqual([]);
  });

  it('compares the producer with the receiver behind a block that hands a signal on', () => {
    const p = handedOn();
    const top = 'ICD-BLK-300000';
    expect(words(p, 'ICD-BLK-300002-P100001', top)).toEqual(['sample']);
    // pass runs at 10 Hz and does no work: fast reads at the rate of source, and has no word.
    expect(words(p, 'ICD-BLK-300003-P100001', top)).toEqual(['']);
    expect(words(p, 'ICD-BLK-300004-P100001', top)).toEqual(['sample']);
    expect(lineTo(p, 'ICD-BLK-300003-P100001', top).name).toBe('<fix>');
    // A circle of blocks that hand on makes no value, and does not hang.
    const round = change(p, 'ICD-BLK-300002-P100001', { from: 'ICD-BLK-300002-P100002' });
    expect(lineTo(round, 'ICD-BLK-300003-P100001', top).marks[0].text).toMatch(/not set/);
  });

  it('marks ends that do not agree with a word', () => {
    const p = withBlocks();
    expect(lineTo(p, PORT.value).wrong).toBeUndefined();
    const other = change(p, PORT.value, { type: { base: 'float', unit: 'm' } });
    expect(lineTo(other, PORT.value).wrong).toMatchObject({ word: 'types differ' });
    expect(lineTo(change(p, PORT.value, { type: undefined }), PORT.value).wrong?.word).toBe('not checked');
    // A type that is gone cannot be compared, so nobody knows that they differ.
    expect(lineTo(change(p, PORT.value, { type: { base: 'ICD-BTY-999999' } }), PORT.value).wrong?.word).toBe('not checked');
    // One end is a call port and the other is not: that is known.
    expect(lineTo(change(p, PORT.altitude, { type: undefined, call: { parameters: [] } }), PORT.value).wrong?.word).toBe('ends differ');
  });

  it('puts no name or box on a block or on another, with and without types', () => {
    for (const types of [false, true]) {
      expect(checkPlaces(drawingOf({ ...withBlocks(), blockPlaces: [] }, BLOCK.exec), types).length).toBeGreaterThan(0);
      // Places that a person chose can be too near for a small box, which is shown all the same. A name gives way.
      const d = drawingOf(withBlocks(), BLOCK.exec);
      for (const { name } of placeLabels(d, types, new Map()).values()) {
        if (name?.shown) for (const b of d.boxes) expect(over({ x: name.x, y: name.y, w: name.width, h: 14 }, { x: b.x, y: b.y, w: b.width, h: b.height })).toBe(false);
      }
    }
    // Without stored places there is room for every name, once for each port that it comes from.
    const free = checkPlaces(drawingOf({ ...withBlocks(), blockPlaces: [] }, BLOCK.exec), true);
    expect(free).toEqual(expect.arrayContaining(['pitch : double', 'baro_alt : double', 'alarm : bool', 'delay, sample']));
    expect(free.filter((x) => x === 'alarm : bool')).toHaveLength(1);
  });

  /** Lines by hand: the ports that they come from, and their points. */
  const byHand = (lines: [string, number[], string[]?][], block: Rect): Drawing => ({
    boxes: [{ id: 'b', x: block.x, y: block.y, width: block.w, height: block.h }], edges: [], dots: [], leftOut: [], bounds: { x: 0, y: 0, w: 300, h: 300 },
    lines: lines.map(([from, at, marks = []], i) => ({
      id: `${i}`, from, clean: true, label: '', points: at.flatMap((x, n) => (n % 2 ? [] : [{ x, y: at[n + 1] }])),
      facts: { kind: 'scalar', name: `name_${from}`, type: 'double', marks: marks.map((word) => ({ word, text: word })) },
    })),
  }) as unknown as Drawing;

  it('writes no name where the line of another signal runs along it', () => {
    // Nothing is free above the first line, and the second runs 10 px below it, through the name or just under it.
    const d = byHand([['a', [0, 100, 200, 100]], ['b', [0, 110, 200, 110]]], { x: 0, y: 0, w: 200, h: 99 });
    const placed = placeLabels(d, false, new Map());
    expect(placed.get('0')!.name!.shown).toBe(false);
    expect(placed.get('1')!.name).toMatchObject({ shown: true, y: 112 });
  });

  it('puts a mark on no piece that the line shares with another of its port', () => {
    // Both lines run together up to x = 140. Only the first has the delay, and there is no room on its own piece.
    const d = byHand([['a', [0, 100, 200, 100], ['delay']], ['a', [0, 100, 140, 100, 140, 200, 220, 200]]], { x: 150, y: 94, w: 50, h: 12 });
    const [box] = placeLabels(d, false, new Map()).get('0')!.boxes;
    expect(box.x).toBeGreaterThan(140);
  });

  it('says it where two blocks touch, as nobody sees the line between them', () => {
    const p = { ...withBlocks(), blockPlaces: [] };
    const first = drawingOf(p, BLOCK.exec).boxes.find((b) => b.id === BLOCK.filter)!;
    const second = drawingOf(p, BLOCK.exec).boxes.find((b) => b.id === BLOCK.monitor)!;
    // The ports at one height: baro_alt and value.
    const y = first.ports.find((x) => x.id === PORT.altitude)!.y - second.ports.find((x) => x.id === PORT.value)!.y;
    const d = drawingOf({ ...p, blockPlaces: [{ id: BLOCK.exec, at: { [BLOCK.filter]: { x: 0, y: 0 }, [BLOCK.monitor]: { x: first.width, y } } }] }, BLOCK.exec);
    const line = d.lines.find((l) => l.id === PORT.value)!;
    expect(new Set(line.points.map((q) => `${q.x} ${q.y}`)).size).toBe(1);
    expect(line.clean).toBe(false);
    expect(line.label).toContain('No free way for this line.');
    expect(placeLabels(d, false, new Map()).get(PORT.value)!.boxes.map((b) => b.text).join(', ')).toBe('delay, sample');
  });

  it('lays no small box over another, also where there is no room for them', () => {
    const p = withBlocks();
    const tight = { ...p, blockPlaces: [{ id: BLOCK.exec, at: { [BLOCK.filter]: { x: 0, y: 0 }, [BLOCK.monitor]: { x: 285, y: 0 } } }] };
    for (const q of [p, tight]) {
      const boxes = placeLabels(drawingOf(q, BLOCK.exec), false, new Map()).get(PORT.value)!.boxes.map((b) => ({ x: b.x, y: b.y, w: b.width, h: 14 }));
      expect(boxes.length).toBeGreaterThan(0);
      for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) expect(over(a, b)).toBe(false);
    }
  });

  it('keeps stored places as they are, also where a name finds no room', () => {
    const p = withBlocks();
    const d = drawingOf(p, BLOCK.exec);
    expect(d.boxes.map((b) => b.x).slice(0, 2)).toEqual([40, 360]);
    const tight = { ...p, blockPlaces: [{ id: BLOCK.exec, at: { [BLOCK.filter]: { x: 0, y: 0 }, [BLOCK.monitor]: { x: 270, y: 0 } } }] };
    expect(placeLabels(drawingOf(tight, BLOCK.exec), false, new Map()).get(PORT.value)!.name).toMatchObject({ text: 'baro_alt', shown: false });
  });

  it('shows the small boxes whole, also where they reach over the left edge of the drawing', () => {
    // Two marks stand at the in port of the first block.
    // Without the name of the signal at the edge, which would reach farther.
    const base = change(withBlocks(), PORT.pitch, { from: PORT.alarm });
    const p = { ...base, blocks: base.blocks!.map((b) => ({ ...b, ports: b.ports.map((x) => ({ ...x, icd: undefined })) })), blockPlaces: [] };
    const placed = placeLabels(drawingOf(p, BLOCK.exec), false, placeFindings(p, runChecks(p).findings, BLOCK.exec, drawingOf(p, BLOCK.exec)).lines);
    const first = Math.min(...[...placed.values()].flatMap((x) => x.boxes.map((b) => b.x)));
    expect(first).toBeLessThan(drawingOf(p, BLOCK.exec).bounds.x);
    open(at(''), p);
    expect(Number(svg().getAttribute('viewBox')!.split(' ')[0])).toBeLessThan(first);
  });

  it('marks a loop on all its lines and says it at one of them, and a missing rate change on its line, by the findings of the checks', () => {
    const p = change(withBlocks(), PORT.value, { delayed: undefined, rateChange: undefined });
    // monitor feeds nav_filter back, which feeds monitor.
    const round = change(p, PORT.pitch, { from: PORT.alarm });
    const found = runChecks(round).findings;
    expect(found.map((f) => f.rule)).toEqual(expect.arrayContaining(['block-loop', 'block-rate']));
    const { lines, blocks, items } = placeFindings(round, found, BLOCK.exec, drawingOf(round, BLOCK.exec));
    const loop = (id: string) => lines.get(id)?.find((m) => m.word === 'loop');
    const said = [PORT.pitch, PORT.value].map((id) => loop(id)!.text);
    expect(said.filter((x) => x === 'This line is part of the same loop.')).toHaveLength(1);
    expect(said.filter((x) => /lead round in a circle without a delay/.test(x))).toHaveLength(1);
    // The inspector says it in full at each of them. The blocks between the lines are not marked as well.
    for (const id of [PORT.pitch, PORT.value]) expect(items.get(id)!.some((m) => /lead round in a circle/.test(m.text))).toBe(true);
    expect([...blocks.values()].flat().filter((m) => m.rule === 'block-loop')).toEqual([]);
    // Where its lines are not shown, a block has it.
    expect([...placeFindings(round, found, undefined, undefined).blocks.values()].flat().filter((m) => m.rule === 'block-loop')).toHaveLength(1);
    // The word stands in the small box of the line.
    expect([...placeLabels(drawingOf(round, BLOCK.exec), false, lines).values()].flatMap((x) => x.boxes.map((b) => b.text)).join(' ')).toMatch(/! Error, (loop|rates)/);
    const missing = placeFindings(p, runChecks(p).findings, BLOCK.exec, drawingOf(p, BLOCK.exec)).lines;
    expect(missing.get(PORT.value)?.[0].word).toBe('rates');
  });
});

describe('a call that comes before its provider has run', () => {
  it('has its warning at the call line, and not at a block', () => {
    const call = signature([]);
    const p = program([
      block(1, 'exec', 'parent', [], { rateHz: 100 }), block(2, 'user', 'code', [out('beep', undefined, { call, calls: portId(3, 1) })], { parent: blockId(1) }),
      block(3, 'horn', 'code', [in_('beep', undefined, { call })], { parent: blockId(1), source: { form: 'class' } }),
    ]);
    const drawing = drawingOf(p, blockId(1));
    const { lines, blocks } = placeFindings(p, runChecks(p).findings.filter((f) => f.rule === 'block-call'), blockId(1), drawing);
    expect(lines.get(portId(2, 1))).toMatchObject([{ level: 'Warning', text: expect.stringContaining('before horn has run in the same step') }]);
    expect(blocks.size).toBe(0);
    expect(placeLabels(drawing, false, lines).get(portId(2, 1))!.boxes.map((b) => b.text)).toEqual(['! Warning']);
  });
});

describe('lines on the screen', () => {
  // The two lines from monitor say hold, and the one to it delay and sample.
  const free = (): Project => ({ ...withRatesMarked(), blockPlaces: [] });

  it('writes the names, and types only when they are switched on, which is kept', () => {
    open(at(''), free());
    expect(names().sort()).toEqual(['alarm', 'baro_alt', 'pitch']);
    expect(signs()).toEqual(['hold', 'hold', 'delay, sample']);
    fireEvent.click(check('Data types'));
    expect(names().sort()).toEqual(['alarm : bool', 'baro_alt : double', 'pitch : double']);
    fireEvent.click(main().getByRole('button', { name: 'List' }));
    fireEvent.click(main().getByRole('button', { name: 'Diagram' }));
    expect((check('Data types') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(check('Data types'));
    expect(names()).toContain('pitch');
  });

  it('switches the order numbers off and on', () => {
    open(at(''));
    const hidden = () => svg().classList.contains('nonumbers');
    expect(hidden()).toBe(false);
    fireEvent.click(check('Order numbers'));
    expect(hidden()).toBe(true);
  });

  it('has a key that closes with Escape, and gives the keyboard back', () => {
    open(at(''), free());
    const button = main().getByRole('button', { name: 'Key of the lines' });
    fireEvent.click(button);
    fireEvent.keyDown(main().getByText(/A name in angle brackets/), { key: 'Escape' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it('says a name without a free place when the line is selected', () => {
    const p = withBlocks();
    const tight = { ...p, blockPlaces: [{ id: BLOCK.exec, at: { [BLOCK.filter]: { x: 0, y: 0 }, [BLOCK.monitor]: { x: 270, y: 0 } } }] };
    open(at(''), tight);
    expect(svg().querySelector('.bk-said')).toBeNull();
    // That it is not written is said.
    expect(main().getByText(/One signal name has no free place\. Select the line to read it, or press List\./)).toBeTruthy();
    cleanup();
    open(at(`&item=${PORT.value}`), tight);
    expect(svg().querySelector('.bk-said')!.textContent).toBe('baro_alt');
  });

  it('says a set order against the data in words', () => {
    const p = withRatesMarked();
    // monitor is to run first, and reads what nav_filter makes, without a delay.
    const blocks = p.blocks!.map((b) => (b.id === BLOCK.monitor ? { ...b, order: 1 } : b.id === BLOCK.filter ? { ...b, order: 2 } : b));
    const q = change({ ...p, blocks }, PORT.value, { delayed: undefined });
    open(at(`&item=${BLOCK.monitor}`), q);
    const box = svg().querySelector('.bk-box.logic')!;
    expect(box.textContent).toMatch(/⚠ 1.*! order against data/);
    // The block is the cause. The checks say it in full, so nothing else says it: not the line either, where the finding leads.
    const sentence = 'the set order of monitor runs a block before the block that feeds it';
    const times = (text: string | null) => [text!.split(sentence).length - 1, text!.includes('against the data')];
    expect(times(box.getAttribute('aria-label'))).toEqual([1, false]);
    expect(svg().querySelector(`[data-key="line ${PORT.value}"]`)!.getAttribute('aria-label')).not.toContain(sentence);
    expect(signs()).toEqual(['hold', 'hold', 'sample']);
    expect(times(main().getByRole('region', { name: 'Properties of the selection' }).textContent)).toEqual([1, false]);
    fireEvent.click(main().getByRole('button', { name: 'List' }));
    expect(times(main().getByRole('table', { name: 'Blocks inside exec' }).textContent)).toEqual([1, false]);
    expect(times(main().getByRole('table', { name: 'Lines inside exec' }).textContent)).toEqual([0, false]);
  });

  it('blames no block without a set order for an order against the data', () => {
    // last is to run before first. middle has no set order, waits for last, and feeds first.
    const type = { base: 'double' };
    const block = (n: number, name: string, order: number | undefined, from?: number): SoftwareBlock => ({
      id: `ICD-BLK-30000${n}`, name, kind: 'code', parent: 'ICD-BLK-300000', ...(order ? { order } : {}),
      ports: [
        { id: `ICD-BLK-30000${n}-P100001`, name: 'x', place: 1, direction: 'in', type, ...(from ? { from: `ICD-BLK-30000${from}-P100002` } : { optional: true }) },
        { id: `ICD-BLK-30000${n}-P100002`, name: `y${n}`, place: 2, direction: 'out', type },
      ],
    });
    const p = { ...withBlocks(), blockPlaces: [], blocks: [{ id: 'ICD-BLK-300000', name: 'top', kind: 'parent' as const, rateHz: 100, ports: [] }, block(1, 'first', 1, 2), block(2, 'middle', undefined, 3), block(3, 'last', 2)] };
    expect(drawingOf(p, 'ICD-BLK-300000').boxes.map((b) => [b.name, b.against])).toEqual([['first', true], ['last', false], ['middle', false]]);
  });

  it('says the form, the marks and what differs in the list and the inspector', () => {
    open(at(`&item=${PORT.value}`), change(withRatesMarked(), PORT.value, { type: { base: 'float', unit: 'ft' } }));
    // The checks find it too. It is one thing, so it is said once, with what the checks add.
    expect(signs()).toEqual(['hold', 'hold', 'delay, sample, ! types differ']);
    const once = (text: string | null) => { expect(text!.split('Type: double and float').length).toBe(2); expect(text).toContain('Make both ends the same.'); };
    once(svg().querySelector(`[data-key="line ${PORT.value}"]`)!.getAttribute('aria-label'));
    once(main().getByRole('region', { name: 'Properties of the selection' }).textContent);
    const said = main().getByRole('region', { name: 'Properties of the selection' }).textContent;
    expect(said).toContain('thin line');
    expect(said).toContain('delay: reads the value of the last step');
    expect(said).toMatch(/has ends that differ\. Type: double and float\./);
    fireEvent.click(main().getByRole('button', { name: 'List' }));
    const row = within(main().getByRole('table', { name: 'Lines inside exec' })).getByRole('row', { name: /baro_alt/ }).textContent;
    expect(row).toContain('sample: the receiver sees the newest value');
    expect(row).toContain('! types differ.');
    once(row);
  });

  it('marks a line with a finding, and opens it', () => {
    extra.push({ id: 'f1', rule: 'block-line-type', evidence: '', item: 'x', level: 'Error', text: 'What is wrong with the line.', where: 'blocks', devices: [], targets: [{ label: '', action: 'Open', screen: 'blocks', target: { block: BLOCK.exec, item: PORT.value } }] });
    open(at(`&item=${PORT.value}`), withRatesMarked());
    expect(signs()).toEqual(['hold', 'hold', 'delay, sample, ! Error']);
    // The small box is for the eye only, so the line says it too.
    expect(main().getByRole('button', { name: /^Line from nav_filter\.baro_alt.*Error: What is wrong with the line\.$/ })).toBeTruthy();
    expect(main().getByRole('region', { name: 'Properties of the selection' }).textContent).toContain('! Error. What is wrong with the line.');
    expect(within(main().getByRole('region', { name: 'Properties of the selection' })).getByRole('link', { name: 'Show in Checks' })).toBeTruthy();
    fireEvent.click(svg().querySelector('.bk-sign.warn')!);
    expect(currentRoute()).toMatchObject({ screen: 'checks', target: { finding: 'f1' } });
  });

  it('says a finding of the checks at the line that it is about, and not at the blocks beside it too', () => {
    // As it is, the fixture has two lines from a slow block to a fast one without the mark.
    open(at(''));
    expect(signs()).toEqual(['! Error, rates', '! Error, rates', 'delay', 'sample']);
    const box = (kind: string) => svg().querySelector(`.bk-box.${kind}`)!;
    for (const kind of ['chart', 'logic']) expect(box(kind).getAttribute('aria-label')).not.toContain('joins two rates');
    fireEvent.click(main().getByRole('button', { name: 'List' }));
    const text = (name: string) => main().getByRole('table', { name }).textContent!;
    expect(text('Lines inside exec').match(/joins two rates, 25 Hz and 100 Hz/g)).toHaveLength(2);
    expect(text('Blocks inside exec')).not.toContain('joins two rates');
  });

  it('has a key of the forms that a button opens', () => {
    open(at(''));
    const button = main().getByRole('button', { name: 'Key of the lines' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(main().getByText('two thin lines with a dashed centre: a struct')).toBeTruthy();
    expect(main().getByText('dashed line: a function call')).toBeTruthy();
  });
});
