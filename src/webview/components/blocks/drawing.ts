import { arrange, type Arrangement, type Diagram, type LeftOut, type Point } from '../../../core/blocks/arrange';
import { FARTHEST, PORT_HEIGHT, PORT_WIDTH, portOffset, STUB } from '../../../core/blocks/arrange/sizes';
import { blockById, blockOfPort, childrenOf, linesOf, portById, portsInOrder, rootOf } from '../../../core/blocks/find';
import { fullOrder, resolvedOrder } from '../../../core/blocks/order';
import { icdNames, rateWord } from '../../../core/blocks/binding';
import { once } from '../../../core/once';
import type { BlockPort, Project, SoftwareBlock } from '../../../core/model/types';
import { endName, FORM, KIND, lineFacts, rateWords, type LineFacts } from './words';

/**
 * What the diagram of one parent block shows, and where (issue 439). No React. The places and the routes come from
 * `arrange`. Nothing here changes the project: blocks without a stored place are arranged for the view only.
 */

/** A name longer than this is cut on the drawing. The label of the box and the inspector have all of it. */
export const NAME = 18;
export const LINE_NAME = 24;
const PORT_NAME = 12;
/** About the width of one letter of a name, and of a port name. */
const NAME_CHAR = 7.5;
const PORT_CHAR = 6.5;
/** Between two ports of one side, and the least height of a box: name, kind, rate and a finding. */
const PORT_STEP = 24;
const LEAST_HEIGHT = 80;
/** Room for "parent block" and for a rate, between the port names. */
const LEAST_MIDDLE = 128;
const EDGE = 24;
/** About the width of one letter on a line. */
export const LINE_CHAR = 6.3;
/** The room that a column leaves anyway, and the most that is added for the words on a line. */
const GAP = 30;
const MOST_PAD = 160;

export const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

export interface DrawnPort {
  id: string;
  name: string;
  short: string;
  out: boolean;
  /** On a block, from its left upper corner. Of a port of the parent, where its line starts or ends. */
  x: number;
  y: number;
}

export interface DrawnBox {
  id: string;
  block: SoftwareBlock;
  x: number;
  y: number;
  width: number;
  height: number;
  name: string;
  /** The place in the order in which the blocks run: 2, or 1.2. A root block has none. */
  number?: string;
  rate: string;
  /** Its set order makes a block run before one whose value it reads. */
  against: boolean;
  ports: DrawnPort[];
  /** What the box says, with no name cut, but for its findings and `against`. */
  label: string;
}

export interface DrawnLine {
  id: string;
  points: Point[];
  /** False where no way was found that keeps away from all blocks and lines. */
  clean: boolean;
  label: string;
  /** The port that it comes from. The lines of one port have one name, which is written once. */
  from: string;
  facts: LineFacts;
}

export const AGAINST = 'its set order is against the data';

/** A port of the open parent. Of a bound port of a root block: what it is in the ICD, and `hold` or `sample` where it is marked for two rates. */
export type EdgeMark = DrawnPort & { label: string; icd?: ReturnType<typeof icdNames>; word?: string };

/** What the names of an edge port take beside its shape, away from the diagram. */
export const edgeNames = (e: EdgeMark) => e.short.length * NAME_CHAR + 6
  + (e.icd?.length ? [...e.icd.map((x) => cut(x.name, LINE_NAME)), ...(e.word ? [e.word] : [])].join(', ').length * NAME_CHAR + 8 : 0);

export interface Drawing {
  boxes: DrawnBox[];
  /** The ports of the open parent, at the left and the right edge. */
  edges: EdgeMark[];
  lines: DrawnLine[];
  /** Where a line branches off. */
  dots: Point[];
  /** Of each line whose receiver runs before its producer, the block whose set order does that. */
  against: ReadonlyMap<string, string>;
  /** What could not be shown as it is, in words. */
  leftOut: string[];
  /** As `arrange` answered, to hand back to it during a move. */
  arrangement: Arrangement;
  bounds: { x: number; y: number; w: number; h: number };
}

const finite = (p: { x: number; y: number } | undefined) => (p && Math.abs(p.x) <= FARTHEST && Math.abs(p.y) <= FARTHEST ? { x: p.x, y: p.y } : undefined);

const lengthOf = (points: Point[]) => points.slice(1).reduce((sum, b, i) => sum + Math.abs(b.x - points[i].x) + Math.abs(b.y - points[i].y), 0);

/** 1.2 before 1.10. Root blocks have no number. */
const byNumber = (a = '', b = '') => a.localeCompare(b, 'en', { numeric: true });

/** The number in the corner of each block inside a parent. */
export function numbersIn(p: Project, parentId: string | undefined): Map<string, string> {
  if (parentId === undefined) return new Map();
  const root = rootOf(p, parentId);
  const full = new Map(root ? fullOrder(p, root.id).map((x) => [x.block, x.number]) : []);
  // A parent that has no root, which only damaged data has, still says the place among its own.
  return new Map(resolvedOrder(p, parentId).order.map((id, i) => [id, full.get(id) ?? `${i + 1}`]));
}

const portNames = (ports: BlockPort[], direction: 'in' | 'out') => ports.filter((x) => x.direction === direction).map((x) => x.name).join(', ') || 'none';

/** With `previous`, for a picture while blocks are moved: lines that nothing came near keep their route. */
export function draw(p: Project, parentId: string | undefined, previous?: Arrangement): Drawing {
  const parent = parentId === undefined ? undefined : blockById(p, parentId);
  const inside = childrenOf(p, parentId);
  const stored = parentId === undefined ? undefined : p.blockPlaces?.find((x) => x.id === parentId)?.at;
  const numbers = numbersIn(p, parentId);
  const lines = parent ? linesOf(p, parent.id) : [];
  const facts = new Map(lines.map((l) => [l.id, lineFacts(p, l)]));
  const against = new Set(parent ? resolvedOrder(p, parent.id).against : []);
  // Only a set order runs a receiver first: its own, or that of the producer. The checks name the same block.
  const wrongOrder = new Map(lines.filter((l) => against.has(l.id)).map((l) => {
    const to = blockOfPort(l.to)!;
    return [l.id, blockById(p, to)?.order !== undefined ? to : blockOfPort(l.from)!];
  }));
  const blamed = new Set(wrongOrder.values());
  // Room for the words on lines, beside a block. Not where a person chose places: those are as near as they were put.
  const room = !stored || Object.keys(stored).length === 0;
  const names = new Map<string, number>();
  const signs = new Map<string, number>();
  for (const l of lines) {
    const f = facts.get(l.id)!;
    const name = f.name === undefined ? 0 : `${cut(f.name, LINE_NAME)} : ${f.type}`.length * LINE_CHAR + 14;
    const words = [...f.marks.map((m) => m.word), ...(f.wrong ? [`! ${f.wrong.word}`] : [])];
    const sign = words.length ? words.join(', ').length * LINE_CHAR + 30 : 0;
    // A port of the parent has no box beside which there could be room, so its name stands before the port that it feeds.
    const atEdge = blockOfPort(l.from) === parent?.id;
    if (!atEdge) names.set(l.from, Math.max(name, names.get(l.from) ?? 0));
    signs.set(l.to, sign + (atEdge ? name : 0));
  }
  const pad = (ports: BlockPort[], need: Map<string, number>) => (room ? Math.ceil(Math.min(MOST_PAD, Math.max(0, ...ports.map((x) => (need.get(x.id) ?? 0) - GAP))) / 10) * 10 : 0);

  const sized = inside.map((block) => {
    const ports = portsInOrder(block);
    const ins = ports.filter((x) => x.direction === 'in');
    const outs = ports.filter((x) => x.direction === 'out');
    const side = (list: BlockPort[]) => Math.max(0, ...list.map((x) => cut(x.name, PORT_NAME).length)) * PORT_CHAR + 14;
    const [left, right] = [side(ins), side(outs)];
    const width = Math.ceil((left + right + Math.max(LEAST_MIDDLE, cut(block.name, NAME).length * NAME_CHAR)) / 10) * 10;
    const height = Math.max(LEAST_HEIGHT, (Math.max(ins.length, outs.length) + 1) * PORT_STEP);
    return { block, ports, ins, outs, width, height, before: pad(ins, signs), after: pad(outs, names) };
  });

  const own = parent ? portsInOrder(parent) : [];
  const ref = (id: string) => {
    const owner = blockOfPort(id);
    return owner !== undefined && owner === parent?.id ? { port: id } : { block: owner ?? '', port: id };
  };
  const diagram: Diagram = {
    blocks: sized.map((s) => {
      const place = finite(stored?.[s.block.id]);
      return { id: s.block.id, width: s.before + s.width + s.after, height: s.height, inPorts: s.ins.map((x) => x.id), outPorts: s.outs.map((x) => x.id), ...(place ? { place } : {}) };
    }),
    lines: lines.map((l) => ({ id: l.id, from: ref(l.from), to: ref(l.to), delayed: !l.call && portById(p, l.to)?.delayed === true })),
    inPorts: own.filter((x) => x.direction === 'in').map((x) => x.id),
    outPorts: own.filter((x) => x.direction === 'out').map((x) => x.id),
  };
  const at = arrange(diagram, previous);

  // The answer has the blocks in the order in which they were given, so two with one ID stay apart.
  const boxes: DrawnBox[] = sized.map((s, i) => {
    const { block } = s;
    const number = numbers.get(block.id);
    const rate = rateWords(p, block);
    const mark = (list: BlockPort[], out: boolean): DrawnPort[] => list.map((x, n) => ({
      id: x.id, name: x.name, short: cut(x.name, PORT_NAME), out, x: out ? s.width : 0, y: portOffset(s.height, n, list.length),
    }));
    return {
      id: block.id, block, against: blamed.has(block.id), x: at.blocks[i].x + s.before, y: at.blocks[i].y, width: s.width, height: s.height, name: cut(block.name, NAME), number, rate,
      ports: [...mark(s.ins, false), ...mark(s.outs, true)],
      label: `${block.name}, ${KIND[block.kind]}${number ? `, number ${number}` : ''}, rate ${rate}, in ports: ${portNames(s.ports, 'in')}, out ports: ${portNames(s.ports, 'out')}`,
    };
  }).sort((a, b) => byNumber(a.number, b.number) || a.block.name.localeCompare(b.block.name));

  const edge = (out: boolean) => (x: Point & { id: string }) => {
    const port = own.find((o) => o.id === x.id)!;
    // Only a port of a root block is a signal of the ICD.
    const icd = parent!.parent === undefined ? icdNames(p, port) : [];
    const word = icd.length ? rateWord(p, port.id) : undefined;
    const label = [`${port.name}, ${out ? 'out' : 'in'} port of ${parent!.name}`, ...(icd.length ? [`in the ICD ${icd.map((y) => y.name).join(', ')}`] : []), ...(word ? [word] : [])].join(', ');
    return { id: x.id, name: port.name, short: cut(port.name, NAME), out, x: x.x, y: x.y, label, ...(icd.length ? { icd } : {}), ...(word ? { word } : {}) };
  };
  const edges = [...at.inPorts.map(edge(false)), ...at.outPorts.map(edge(true))];

  const routes = new Map(at.lines.map((l) => [l.id, l]));
  // A line begins and ends at the box, which is narrower than the room that was arranged for it.
  const padOf = new Map(sized.flatMap((s) => s.ports.map((x) => [x.id, x.direction === 'out' ? s.after : s.before] as const)));
  const reach = (points: Point[], from: string, to: string) => {
    const [first, last] = [points[0], points[points.length - 1]];
    const [back, on] = [padOf.get(from) ?? 0, padOf.get(to) ?? 0];
    return [...(back ? [{ x: first.x - back, y: first.y }] : []), ...points, ...(on ? [{ x: last.x + on, y: last.y }] : [])];
  };
  const drawn: DrawnLine[] = lines
    .map((l) => ({ l, to: endName(p, l.to) }))
    .sort((a, b) => a.to.localeCompare(b.to))
    .flatMap(({ l, to }) => {
      const route = routes.get(l.id);
      if (!route) return [];
      const f = facts.get(l.id)!;
      const points = reach(route.points, l.from, l.to);
      // Between two blocks that touch, or nearly, there is a line that nobody can see.
      const clean = route.clean && lengthOf(points) >= STUB;
      const said = [
        `Line from ${endName(p, l.from)} to ${to}`, f.name === undefined ? 'function call' : `signal ${f.name}`, f.name === undefined ? undefined : `type ${f.type}`,
        FORM[f.kind], ...f.marks.map((m) => m.text), f.wrong?.text, clean ? undefined : NO_WAY,
      ].filter((x) => !!x).map((x) => x!.replace(/\.$/, '')).join('. ');
      return [{ id: l.id, from: l.from, facts: f, points, clean, label: said }];
    });

  const xs: number[] = [];
  const ys: number[] = [];
  const take = (x: number, y: number) => { xs.push(x); ys.push(y); };
  for (const b of boxes) { take(b.x, b.y); take(b.x + b.width, b.y + b.height); }
  for (const e of edges) {
    const far = PORT_WIDTH + edgeNames(e);
    take(e.x + (e.out ? far : -far), e.y - PORT_HEIGHT);
    take(e.x, e.y + PORT_HEIGHT);
  }
  for (const l of drawn) for (const point of l.points) take(point.x, point.y);
  // Not Math.min(...xs): a large diagram has more points than a call takes.
  const least = (list: number[]) => list.reduce((a, b) => Math.min(a, b), list[0] ?? 0);
  const most = (list: number[]) => list.reduce((a, b) => Math.max(a, b), list[0] ?? 0);
  const [x, y] = [least(xs) - EDGE, least(ys) - EDGE];

  return {
    boxes, edges, lines: drawn, against: wrongOrder, dots: at.trunks.flatMap((t) => t.dots),
    leftOut: at.leftOut.map((x) => leftOutWords(p, x)),
    arrangement: at,
    bounds: { x, y, w: most(xs) + EDGE - x, h: most(ys) + EDGE - y },
  };
}

/** The words of the design page. */
export const NO_WAY = 'No free way for this line. Move the blocks apart, or press Arrange.';

/** A sentence for what `arrange` left out, with names and no ID. */
function leftOutWords(p: Project, x: LeftOut): string {
  const reason = x.reason.replace(/ICD-BLK-\d+/g, (id) => blockById(p, id)?.name ?? 'that is gone');
  if (x.kind === 'block') return `Block ${blockById(p, x.id)?.name ?? 'that is gone'} is there twice: ${reason}`;
  if (x.kind === 'port') return `Port ${portById(p, x.id)?.name ?? 'that is gone'} is there twice: ${reason}`;
  const line = portById(p, x.id);
  const from = line?.calls !== undefined ? line.calls : line?.from;
  const names = line?.calls !== undefined ? `from ${endName(p, x.id)} to ${endName(p, line.calls)}` : `from ${from === undefined ? 'nothing' : endName(p, from)} to ${endName(p, x.id)}`;
  return `The line ${names} is not drawn. ${reason}`;
}

const kept = once((_p: Project) => new Map<string, Drawing>());

/** Worked out once for each version of the project and each parent: to open a parent again costs nothing. */
export function drawingOf(p: Project, parentId: string | undefined): Drawing {
  const all = kept(p);
  let found = all.get(parentId ?? '');
  if (!found) all.set(parentId ?? '', (found = draw(p, parentId)));
  return found;
}
