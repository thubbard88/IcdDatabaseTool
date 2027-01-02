import { arrange, type Arrangement, type Diagram } from '../../../core/blocks/arrange';
import { FARTHEST, PORT_HEIGHT, PORT_WIDTH, portOffset } from '../../../core/blocks/arrange/sizes';
import { portsInOrder } from '../../../core/blocks/find';
import { elementsOf, portCount, shapeOf } from '../../../core/blocks/logic/edit';
import { definitionOf } from '../../../core/blocks/logic/elements';
import { logicOf } from '../../../core/blocks/logic/record';
import { faceOf } from '../../../core/blocks/logic/rules';
import type { DataType, Source } from '../../../core/blocks/logic/types';
import type { LineKind } from '../../../core/blocks/types';
import type { Project, SoftwareBlock } from '../../../core/model/types';
import { cut, type Drawing, type DrawnLine, type DrawnPort } from '../blocks/drawing';
import { elementName, namesIn, portWords, shapeWords } from './words';

/**
 * What the diagram of a logic block shows, and where. No React. The places and the routes come from `arrange` (issue 442).
 * The lines are in the form of the block diagram (#440), so they are drawn and labelled by the same code.
 */

/** More ports than this of one element are not drawn. The list and the inspector have all of them. */
const MOST_DRAWN = 64;
/** "latch, set wins, starts true" is shown whole. */
const LONGEST_FACE = 32;
const CHAR = 7.5;
const SMALL_CHAR = 6.5;
const PORT_STEP = 20;
const LEAST_HEIGHT = 56;
const EDGE = 24;

export interface DrawnElement {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** "> 50 ft", "on 2 s". */
  face: string;
  /** Its name, or else what it is. */
  sub: string;
  /** It gives what it held the step before, so a loop through it is allowed. */
  again: boolean;
  /** The in ports, and the one out port. `x`, `y` from the left upper corner. */
  ins: DrawnPort[];
  out: DrawnPort;
  /** All that the box says. */
  label: string;
}

export interface LogicDrawing {
  elements: DrawnElement[];
  edges: Drawing['edges'];
  lines: DrawnLine[];
  dots: Drawing['dots'];
  bounds: Drawing['bounds'];
  arrangement: Arrangement;
  /** Not all lines, or not all ports of an element, are drawn. The list has all of them. */
  partly: boolean;
}

export interface Show {
  /** Whether lines say their data types. */
  types: boolean;
  /** What each source gave at the last step of "Try it", by its ID. */
  values?: ReadonlyMap<string, string>;
  /** No element is smaller than this, by its ID: several versions are drawn in one size. */
  least?: ReadonlyMap<string, Size>;
}
export interface Size { width: number; height: number }

const finite = (p: { x: number; y: number } | undefined) => (p && Math.abs(p.x) <= FARTHEST && Math.abs(p.y) <= FARTHEST ? { x: p.x, y: p.y } : undefined);

/** The face of an element with the unit of the number in it, as "> 50 ft". */
export function faceWith(p: Project, blockId: string, elementId: string): string {
  const element = logicOf(p, blockId).elements.find((e) => e.id === elementId);
  if (!element) return '';
  const held = element as { type?: DataType; value?: unknown; tolerance?: unknown; start?: unknown };
  const face = faceOf(element);
  const unit = (held.value ?? held.tolerance ?? held.start) !== undefined ? held.type?.unit?.trim() : undefined;
  return unit && definitionOf(element) && face !== elementName(element) ? `${face} ${unit}` : face;
}

const sizedOf = (p: Project, block: SoftwareBlock) => elementsOf(block).map((e) => {
  const definition = definitionOf(e);
  const count = Math.min(MOST_DRAWN, portCount(e) ?? 0);
  const label = Array.from({ length: count }, (_, i) => definition?.portNames?.[i] ?? (count > 1 ? String(i + 1) : ''));
  const face = cut(faceWith(p, block.id, e.id), LONGEST_FACE);
  const sub = cut(e.name || (face === elementName(e) ? '' : elementName(e)), 24);
  const left = count ? Math.max(0, ...label.map((x) => x.length)) * SMALL_CHAR + 16 : 8;
  const width = Math.ceil((left + 16 + Math.max(56, face.length * CHAR, sub.length * SMALL_CHAR)) / 10) * 10;
  const height = Math.max(LEAST_HEIGHT, (count + 1) * PORT_STEP);
  return { e, count, label, face, sub, width, height };
});
/** How large each element is drawn, by its ID. */
export const sizesOf = (p: Project, block: SoftwareBlock): Map<string, Size> => new Map(sizedOf(p, block).map(({ e, width, height }) => [e.id, { width, height }]));

export function drawLogic(p: Project, block: SoftwareBlock, { types, values, least: atLeast }: Show, moved?: Record<string, { x: number; y: number }>, previous?: Arrangement): LogicDrawing {
  const logic = logicOf(p, block.id);
  const stored = moved ?? p.blockPlaces?.find((x) => x.id === block.id)?.at;
  const names = namesIn(p, block);
  const own = portsInOrder(block).filter((x) => !x.call);
  const elements = elementsOf(block);

  const sized = sizedOf(p, block).map((s) => { const least = atLeast?.get(s.e.id); return least ? { ...s, width: Math.max(s.width, least.width), height: Math.max(s.height, least.height) } : s; });
  const ids = new Set(elements.map((e) => e.id));
  const end = (id: string) => (ids.has(id) ? { block: id, port: `${id}.out` } : { port: id });
  const again = (id: string) => !!definitionOf(elements.find((e) => e.id === id) ?? { kind: '' })?.memory?.delayed;

  const diagram: Diagram = {
    blocks: sized.map((s) => {
      const place = finite(stored?.[s.e.id]);
      return { id: s.e.id, width: s.width, height: s.height, inPorts: Array.from({ length: s.count }, (_, i) => `${s.e.id}.${i + 1}`), outPorts: [`${s.e.id}.out`], ...(place ? { place } : {}) };
    }),
    lines: logic.lines.map((l) => ({
      id: l.id,
      from: end('port' in l.from ? l.from.port : l.from.element),
      to: 'port' in l.to ? { port: l.to.port } : { block: l.to.element, port: `${l.to.element}.${l.to.at}` },
      delayed: 'element' in l.to && again(l.to.element),
    })),
    inPorts: own.filter((x) => x.direction === 'in').map((x) => x.id),
    outPorts: own.filter((x) => x.direction === 'out').map((x) => x.id),
  };
  const at = arrange(diagram, previous);

  const drawn: DrawnElement[] = sized.map((s, i) => {
    const { e } = s;
    const port = (id: string, name: string, out: boolean, x: number, y: number): DrawnPort => ({ id, name, short: name, out, x, y });
    return {
      id: e.id, x: at.blocks[i].x, y: at.blocks[i].y, width: s.width, height: s.height, face: s.face, sub: s.sub, again: again(e.id),
      ins: s.label.map((name, n) => port(`${e.id}.${n + 1}`, name, false, 0, portOffset(s.height, n, s.count))),
      out: port(`${e.id}.out`, '', true, s.width, portOffset(s.height, 0, 1)),
      label: `${names.get(e.id)}, ${elementName(e)}${again(e.id) ? ', gives the value of the step before' : ''}${values?.has(e.id) ? `, gives ${values.get(e.id)}` : ''}`,
    };
  });

  const edge = (out: boolean) => (x: { id: string; x: number; y: number }) => {
    const port = own.find((o) => o.id === x.id)!;
    const value = values?.get(out ? port.from ?? '' : port.id);
    return { id: x.id, name: port.name, short: cut(port.name, 18), out, x: x.x, y: x.y, label: `${port.name}, ${out ? 'out' : 'in'} port of ${block.name}${value === undefined ? '' : `, ${value}`}` };
  };
  const edges = [...at.inPorts.map(edge(false)), ...at.outPorts.map(edge(true))];

  const routes = new Map(at.lines.map((l) => [l.id, l]));
  const toWords = (to: (typeof logic.lines)[number]['to']) => {
    if ('port' in to) return names.get(to.port) ?? 'a port that is gone';
    const e = elements.find((x) => x.id === to.element);
    return `${portWords(e ?? { kind: '' }, to.at)} of ${names.get(to.element) ?? 'an element that is gone'}`;
  };
  const lines: DrawnLine[] = logic.lines.flatMap((l) => {
    const route = routes.get(l.id);
    if (!route) return [];
    const source: Source = l.from;
    const from = 'port' in source ? source.port : source.element;
    const shape = shapeOf(logic, source);
    const type = shapeWords(p, shape);
    const kind: LineKind = !shape ? 'unknown' : shape.length === undefined ? 'scalar' : 'array';
    // A line says no name: the port or the element that it begins at says it.
    const value = values?.get(from);
    const words = [types ? type : undefined, value === undefined ? undefined : `= ${value}`].filter(Boolean).join(' ');
    const late = 'element' in l.to && again(l.to.element);
    const marks = late ? [{ word: 'last step', text: 'read for the next step, so a loop may go through here' }] : [];
    const said = [`Line from ${names.get(from) ?? 'something that is gone'} to ${toWords(l.to)}`, `type ${type}`, ...marks.map((m) => m.text), value === undefined ? undefined : `value ${value}`].filter(Boolean).join('. ');
    return [{ id: l.id, from, points: route.points, clean: route.clean, label: said, facts: { kind, ...(words ? { name: words } : {}), type, marks } }];
  });

  const xs: number[] = [];
  const ys: number[] = [];
  const take = (x: number, y: number) => { xs.push(x); ys.push(y); };
  for (const b of drawn) { take(b.x, b.y); take(b.x + b.width, b.y + b.height); }
  for (const e of edges) {
    const far = PORT_WIDTH + e.short.length * CHAR + 6;
    take(e.x + (e.out ? far : -far), e.y - PORT_HEIGHT);
    take(e.x, e.y + PORT_HEIGHT);
  }
  for (const l of lines) for (const point of l.points) take(point.x, point.y);
  const least = (list: number[]) => list.reduce((a, b) => Math.min(a, b), list[0] ?? 0);
  const most = (list: number[]) => list.reduce((a, b) => Math.max(a, b), list[0] ?? 0);
  const [x, y] = [least(xs) - EDGE, least(ys) - EDGE];
  return {
    elements: drawn, edges, lines, dots: at.trunks.flatMap((t) => t.dots), arrangement: at, partly: at.leftOut.length > 0 || lines.length < logic.lines.length || elements.some((e) => (portCount(e) ?? 0) > MOST_DRAWN),
    bounds: { x, y, w: most(xs) + EDGE - x, h: most(ys) + EDGE - y },
  };
}

/** Where all elements stand in the picture. */
export const placesOf = (d: LogicDrawing): Record<string, { x: number; y: number }> => Object.fromEntries(d.elements.map((e) => [e.id, { x: e.x, y: e.y }]));
