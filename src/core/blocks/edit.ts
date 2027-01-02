import { nameAdvice } from '../codeNames';
import { BASIC_TYPES } from '../model/types';
import type { BlockEnumValue, BlockKind, BlockPlaces, BlockPort, BlockSource, BlockType, BlockTypeMember, CallParameter, CallSignature, Chart, ChartAction, ChartTransition, DataType, Design, LogicElement, Project, SoftwareBlock } from '../model/types';
import { NUMBERS, type Numbers } from '../newNumbers';
import { alike } from '../stored/names';
import { blockIds, keepRemoved, usedIds } from '../usedIds';
import { renameInChart, renameInText, type Renamed } from './chart/rename';
import { blockById, blockOfPort, blockPath, blocksOf, childrenOf, portById, portsInOrder, rootOf } from './find';
import { blockNameFault, callNameRefusal, cppNameRefusal as generatorRefusal, parameterNameFault, takenRefusal, typeNameFault } from './generatedNames';
import { nameOf } from './names';
import { fullOrder, loops, rateOf, ratesDiffer, ratioOf, resolvedOrder, stepTimeOf } from './order';
import { holdsItself, typeById, typeOfPort } from './types';

/**
 * The one door for edits of blocks, ports, lines, types and places (sections 3, 5 and 8 of docs/design/software-blocks.md).
 *
 * Every edit gives a new project and keeps each object that it does not touch. An edit that changes nothing gives the
 * project itself. An edit that has no meaning gives back a sentence and changes nothing. What is only wrong in the whole
 * model (a loop, two rates, two types on one line) is a finding of Checks, and not refused here.
 *
 * No edit stores places by itself. The screen calls `setPlaces` with all that it draws in a parent, in the same `update`
 * as the first edit inside that parent.
 */

/** What goes away with an edit, for a screen to show it before it happens. */
export interface Gone { id: string; what: 'block' | 'port' | 'line'; text: string }
export type Result = { project: Project; id?: string; gone?: Gone[] } | { refused: string };

/** A member or a value that is new has no ID yet. */
type New<T extends { id: string }> = Omit<T, 'id'> & { id?: string };
export type NewType = Omit<BlockType, 'id' | 'members' | 'values'> & { members?: New<BlockTypeMember>[]; values?: New<BlockEnumValue>[] };
export type ChangedType = NewType & { id: string };

/** What a function takes that only reads. So the checks can ask about a copy with other types. */
type Readable = Pick<Design, 'blocks' | 'blockTypes'>;

const refuse = (refused: string): Result => ({ refused });
const NO_BLOCK = 'That block is not there any more.';
const NO_PORT = 'That port is not there any more.';
const NO_TYPE = 'That type is not there any more.';
/** An edit that takes something out notes the IDs that went, so that they are not given again. */
const noted = (before: Project, result: { project: Project; id?: string; gone?: Gone[] }): Result => ({ ...result, project: keepRemoved(before, result.project) });

/** By character code, as every list is sorted. */
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const sorted = <T extends { id: string }>(list: T[]): T[] => [...list].sort(byId);

/** The record with these fields. One that is there and undefined is taken away. The same object when nothing differs. */
function patch<T extends object>(x: T, change: Partial<T>): T {
  const next = { ...x } as Record<string, unknown>;
  let changed = false;
  for (const [key, value] of Object.entries(change)) {
    if (alike(next[key], value)) continue;
    changed = true;
    if (value === undefined) delete next[key]; else next[key] = value;
  }
  return changed ? (next as T) : x;
}

/** The project with these blocks. Without any, it has no list at all. */
function withBlockList(p: Project, blocks: SoftwareBlock[]): Project {
  if (blocks.length) return { ...p, blocks: sorted(blocks) as Project['blocks'] };
  const { blocks: _gone, ...rest } = p;
  return rest as Project;
}
/** The project with other records in the place of these. The same project when none differs. */
function replaced(p: Project, to: ReadonlyMap<SoftwareBlock, SoftwareBlock>): Project {
  if ([...to].every(([was, is]) => was === is)) return p;
  return withBlockList(p, blocksOf(p).map((b) => to.get(b) ?? b));
}
const changed = (p: Project, block: SoftwareBlock, next: SoftwareBlock, id?: string): Result => ({ project: replaced(p, new Map([[block, next]])), ...(id !== undefined && { id }) });

/** The block with one port as it is now. */
const withPort = (b: SoftwareBlock, was: BlockPort, is: BlockPort): SoftwareBlock => (was === is ? b : { ...b, ports: sorted(b.ports.map((x) => (x === was ? is : x))) });
const setOnPort = (p: Project, port: BlockPort, next: BlockPort, id = port.id): Result => {
  const block = blockById(p, blockOfPort(port.id)!)!;
  return changed(p, block, withPort(block, port, next), id);
};

/* ---------- Names and values ---------- */

/** What to say of a name at the field where it is typed. `why` comes from generatedNames.ts, as in the generator. */
const advised = (name: string, why: string | undefined): string | undefined => why && (nameAdvice(name) ?? `${name} cannot be used as a name in C++ code: ${why}. Choose another name.`);

/** Why no parameter of this call port can have this name. */
export const parameterNameRefusal = (block: SoftwareBlock, port: Pick<BlockPort, 'direction' | 'call'>, name: string): string | undefined => advised(name, parameterNameFault(block, port, name));

/** Why no member or value can have this name. */
const cppNameRefusal = (name: string): string | undefined => advised(name, generatorRefusal(name));

/** Why no block can have this name, whatever the other blocks are called. */
export const ownNameRefusal = (name: string): string | undefined => advised(name, blockNameFault(name));

function blockNameRefusal(p: Project, name: string, parent: string | undefined, self?: SoftwareBlock): string | undefined {
  const own = ownNameRefusal(name);
  if (own) return own;
  const twin = (parent === undefined ? childrenOf(p) : childrenOf(p, parent)).find((b) => b !== self && b.name.toLowerCase() === name.toLowerCase());
  return twin && `There is a block ${twin.name} in the same place already. Names that differ only in upper and lower case count as one. Give it another name.`;
}

/** What the generator would refuse, whatever the other ports are called. */
function generatedRefusal(block: SoftwareBlock, name: string, port: Pick<BlockPort, 'direction' | 'call'>): string | undefined {
  return advised(name, generatorRefusal(name) ?? (port.call && callNameRefusal(name))) ?? takenRefusal(block, name, port);
}

export function portNameRefusal(block: SoftwareBlock, name: string, port: Pick<BlockPort, 'direction' | 'call'>, self?: BlockPort): string | undefined {
  const why = generatedRefusal(block, name, port);
  if (why) return why;
  const twin = block.ports.find((x) => x !== self && x.name === name);
  if (!twin) return undefined;
  return twin.direction === 'out'
    ? `Block ${block.name} has an out port ${name} already. Two out ports with one name would be one variable. Give it another name.`
    : `Block ${block.name} has a port ${name} already. Give it another name.`;
}

const basic = (base: string): boolean => (BASIC_TYPES as readonly string[]).includes(base);

export function typeRefusal(p: Readable, type: DataType): string | undefined {
  const own = basic(type.base) ? undefined : typeById(p, type.base);
  if (!basic(type.base) && !own) return 'That data type is not there. Choose another one.';
  if (type.length !== undefined && !(Number.isInteger(type.length) && type.length >= 1 && type.length <= 65535)) return 'The length of an array is a whole number from 1 to 65535.';
  if (own?.kind === 'enum' && type.unit) return 'An enumeration has no unit. Take the unit away.';
  return undefined;
}

/** true, false, a decimal number, or the ID of a value of an enumeration. */
function initialRefusal(p: Readable, text: string): string | undefined {
  if (/^(true|false|-?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?)$/.test(text)) return undefined;
  if (p.blockTypes?.some((t) => t.values?.some((v) => v.id === text))) return undefined;
  return 'A first value is true, false, a number, or a value of an enumeration.';
}

const wholeFrom1 = (n: number): boolean => Number.isSafeInteger(n) && n >= 1;

/* ---------- Lines ---------- */

/** "nav_filter.baro_alt", or for a line from an element the block and what the element is. */
function endText(p: Project, id: string): string {
  const port = portById(p, id);
  if (port) return `${blockById(p, blockOfPort(id)!)!.name}.${port.name}`;
  const of = /^(ICD-BLK-\d+)-E\d+$/.exec(id)?.[1];
  const block = of ? blockById(p, of) : undefined;
  const element = block?.logic?.elements.find((e) => e.id === id);
  return block && element ? `${block.name}.${element.name ?? element.kind}` : 'a port that is gone';
}
const lineGone = (p: Project, port: BlockPort): Gone => ({
  id: port.id, what: 'line',
  text: port.calls !== undefined ? `The call from ${endText(p, port.id)} to ${endText(p, port.calls)}.` : `The line from ${endText(p, port.from!)} to ${endText(p, port.id)}.`,
});
const noLine = (port: BlockPort): BlockPort => patch(port, { from: undefined, delayed: undefined, rateChange: undefined });

/** Takes out the lines of all ports for which `cut` says so. A call line and a value line are taken from the port that stores it. */
function withoutLines(p: Project, blocks: SoftwareBlock[], cut: (end: string, other: string) => boolean): { blocks: SoftwareBlock[]; gone: Gone[] } {
  const gone: Gone[] = [];
  const next = blocks.map((b) => {
    let touched = false;
    const ports = b.ports.map((port) => {
      let is = port;
      if (port.from !== undefined && cut(port.id, port.from)) is = noLine(is);
      // A mark at a call, which only damaged data has, does not stay without a line.
      if (port.calls !== undefined && cut(port.id, port.calls)) is = is.from === undefined ? noLine(patch(is, { calls: undefined })) : patch(is, { calls: undefined });
      if (is !== port) { touched = true; gone.push(lineGone(p, port)); }
      return is;
    });
    return touched ? { ...b, ports } : b;
  });
  return { blocks: next, gone };
}

/* ---------- Places ---------- */

/** The places without what is gone: the drawing of a removed block, and in the other drawings each removed key. */
function withoutPlaces(p: Project, drawings: ReadonlySet<string>, keys: (drawing: string, key: string) => boolean): Project {
  if (!p.blockPlaces) return p;
  let touched = false;
  const next = p.blockPlaces.flatMap((d): BlockPlaces[] => {
    if (drawings.has(d.id)) { touched = true; return []; }
    const kept = Object.entries(d.at).filter(([key]) => !keys(d.id, key));
    if (kept.length === Object.keys(d.at).length) return [d];
    touched = true;
    return kept.length ? [{ id: d.id, at: Object.fromEntries(kept) }] : [];
  });
  return touched ? withPlaceList(p, next) : p;
}
function withPlaceList(p: Project, places: BlockPlaces[]): Project {
  if (places.length) return { ...p, blockPlaces: sorted(places) };
  const { blockPlaces: _gone, ...rest } = p;
  return rest as Project;
}

/** What can be drawn inside a block: the blocks in it, its own ports, and what its logic diagram or chart has. */
const drawnIn = (p: Project, b: SoftwareBlock): Set<string> => new Set([...childrenOf(p, b.id), ...b.ports, ...(b.logic?.elements ?? []), ...(b.chart?.states ?? [])].map((x) => x.id));

/**
 * Sets where things are drawn inside a block. An entry that is undefined is taken away; all others stay. A place for what is
 * not drawn inside the block is left out.
 */
export function setPlaces(p: Project, parentId: string, places: Record<string, { x: number; y: number } | undefined>): Result {
  const parent = blockById(p, parentId);
  if (!parent) return refuse(NO_BLOCK);
  const drawn = drawnIn(p, parent);
  if (Object.values(places).some((at) => at && !(Number.isFinite(at.x) && Number.isFinite(at.y)))) return refuse('A place needs two numbers.');
  const old = p.blockPlaces?.find((d) => d.id === parentId);
  const at = new Map(Object.entries(old?.at ?? {}));
  for (const [key, value] of Object.entries(places)) {
    if (!value) at.delete(key); else if (drawn.has(key) && !alike(at.get(key), value)) at.set(key, value);
  }
  const next = Object.fromEntries([...at].sort(([a], [b]) => (a < b ? -1 : 1)));
  if (alike(next, old?.at ?? {})) return { project: p };
  const others = (p.blockPlaces ?? []).filter((d) => d !== old);
  return { project: withPlaceList(p, at.size ? [...others, { id: parentId, at: next }] : others) };
}

/* ---------- Blocks ---------- */

export function addBlock(p: Project, { name, kind, parent }: { name: string; kind: BlockKind; parent?: string }, from: Numbers = NUMBERS): Result {
  if (parent !== undefined) {
    const outer = blockById(p, parent);
    if (!outer) return refuse(NO_BLOCK);
    if (outer.kind !== 'parent') return refuse(`Block ${outer.name} is a ${outer.kind} block. Only a parent block holds other blocks.`);
  }
  const why = blockNameRefusal(p, name, parent);
  if (why) return refuse(why);
  const id = blockIds(p, from)('ICD-BLK-');
  return { project: withBlockList(p, [...blocksOf(p), { id, name, kind, ...(parent !== undefined && { parent }), ports: [] }]), id };
}

export function renameBlock(p: Project, blockId: string, name: string): Result {
  const block = blockById(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  if (block.name === name) return { project: p };
  const why = blockNameRefusal(p, name, block.parent, block);
  return why ? refuse(why) : changed(p, block, { ...block, name });
}

/** What makes a block not empty, as words. Its ports stay with another kind, so they do not count. */
function contentsOf(p: Project, block: SoftwareBlock): string | undefined {
  if (childrenOf(p, block.id).length) return 'blocks inside';
  if (block.chart?.states.length || block.chart?.transitions.length) return 'a chart';
  if (block.logic?.elements.length) return 'a logic diagram';
  if (block.source) return 'a source';
  if (block.ports.some((x) => x.passesOn !== undefined)) return 'a port that passes a value on';
  // What feeds an out port, and who does a call that comes in, lies inside, also when the other end is gone.
  if (block.ports.some((x) => (x.direction === 'out' ? x.from : x.calls) !== undefined)) return 'lines inside';
  return undefined;
}

export function setBlockKind(p: Project, blockId: string, kind: BlockKind): Result {
  const block = blockById(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  if (block.kind === kind) return { project: p };
  const holds = contentsOf(p, block);
  if (holds) return refuse(`The kind of block ${block.name} can change only while it is empty. It has ${holds}. Remove that first.`);
  const { chart: _c, logic: _l, source: _s, ...rest } = block;
  return noted(p, { project: replaced(p, new Map([[block, { ...rest, kind }]])) });
}

/**
 * For the edits inside a block (logic/edit.ts): the record of one block as it is after an edit. What was taken out of it is
 * noted, and `drawn` are the things that are not drawn inside it any more.
 */
export function setInside(p: Project, next: SoftwareBlock, { gone, drawn }: { gone?: Gone[]; drawn?: readonly string[] } = {}): Result {
  const block = blockById(p, next.id);
  if (!block) return refuse(NO_BLOCK);
  if (next === block) return { project: p };
  const project = replaced(p, new Map([[block, next]]));
  const without = drawn?.length ? withoutPlaces(project, new Set(), (drawing, key) => drawing === block.id && drawn.includes(key)) : project;
  return noted(p, { project: without, ...(gone?.length && { gone }) });
}

export function setBlock(p: Project, blockId: string, change: { description?: string; lrus?: string[] }): Result {
  const block = blockById(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  const next: Partial<SoftwareBlock> = {};
  if ('description' in change) next.description = change.description || undefined;
  if ('lrus' in change) {
    const lrus = [...new Set(change.lrus ?? [])].sort();
    if (lrus.length && block.parent !== undefined) return refuse(`Only a root block names LRUs. Block ${block.name} is inside another block.`);
    const known = new Set(p.devices.map((d) => d.uid));
    if (lrus.some((x) => !known.has(x) && !block.lrus?.includes(x))) return refuse('That LRU is not there any more.');
    next.lrus = lrus.length ? lrus : undefined;
  }
  return changed(p, block, patch(block, next));
}

/** The block and all blocks inside it. Ends also where wrong data leads round in a circle. */
function withInside(p: Project, block: SoftwareBlock): Map<string, SoftwareBlock> {
  const found = new Map([[block.id, block]]);
  // A Map gives also what is added while it is gone through.
  for (const id of found.keys()) for (const b of childrenOf(p, id)) if (!found.has(b.id)) found.set(b.id, b);
  return found;
}

/** When a block runs first, in seconds after the start. Undefined without the rates that say so. */
function firstRun(p: Project, block: SoftwareBlock): number | undefined {
  let at = 0;
  for (const id of around(p, block)) {
    const b = blockById(p, id)!;
    if (b.parent === undefined || (b.startStep ?? 1) === 1) continue;
    const step = stepTimeOf(p, b.parent);
    if (step === undefined) return undefined;
    at += (b.startStep! - 1) * step;
  }
  return at;
}
/** The block and those around it. Ends where that leads round in a circle. */
function around(p: Project, block: SoftwareBlock): Set<string> {
  const way = new Set<string>();
  for (let at: SoftwareBlock | undefined = block; at && !way.has(at.id); at = at.parent === undefined ? undefined : blockById(p, at.parent)) way.add(at.id);
  return way;
}

const ofStep = (steps: string): string => (steps === '0' ? 'of the same step' : steps === '1' ? 'of the step before' : `of ${steps} steps before`);

/**
 * What a move changes in how the program runs, beside the lines that go: the rate that a block has from its parent, the step at
 * which it runs first, and for lines and calls that stay, which step a value is of and who calls first.
 */
function runsOtherwise(before: Project, after: Project, block: SoftwareBlock, inside: ReadonlyMap<string, SoftwareBlock>): Gone[] {
  const out: Gone[] = [];
  const tell = (text: string) => out.push({ id: block.id, what: 'block', text });
  const moved = blockById(after, block.id)!;
  const [was, is] = [rateOf(before, block.id), rateOf(after, block.id)];
  const ms = (s: number) => `${Number((s * 1000).toPrecision(6))} ms`;
  if (was === undefined ? is !== undefined : is === undefined || ratesDiffer(was, is)) {
    tell(`Block ${block.name} ${is === undefined ? 'has no rate there' : `runs at ${is} Hz there`}, and ${was === undefined ? 'had no rate before' : `ran at ${was} Hz before`}.${inside.size > 1 ? ' So does what is inside it without a rate of its own.' : ''}`);
  }
  const outer = block.rateHz === undefined || moved.parent === undefined ? undefined : rateOf(after, moved.parent);
  if (outer !== undefined && ratioOf(after, block.id) === undefined) tell(`Block ${block.name} cannot run at ${block.rateHz} Hz there: the rate of the block around it, ${outer} Hz, is no whole multiple of that.`);
  const [first, now] = [firstRun(before, block), firstRun(after, moved)];
  if (first !== undefined && now !== undefined && Math.abs(first - now) > 1e-9) tell(`Block ${block.name} runs for the first time ${ms(now)} after the start there, and not ${ms(first)}.`);

  const behaviour = (p: Project) => new Map([...new Set([rootOf(before, block.id)?.id, rootOf(after, block.id)?.id])].flatMap((id) => (id === undefined || !blockById(p, id) ? [] : [...behaviourOf(p, id)])));
  const [old, next] = [behaviour(before), behaviour(after)];
  for (const [key, value] of next) {
    const had = old.get(key);
    if (had === undefined || had === value) continue;
    if (key.startsWith('callers of ')) {
      const both = (list: string, other: string) => list.split(' ').filter((id) => other.split(' ').includes(id)).join(' ');
      if (both(had, value) !== both(value, had)) tell(`The blocks that call ${endText(after, key.slice('callers of '.length))} run in another order.`);
      continue;
    }
    const [[source, steps], [sourceBefore, stepsBefore]] = [value.split(' '), had.split(' ')];
    // Another source, or none, is a line that went, which is named.
    if (source !== sourceBefore || steps === undefined || portById(after, key)?.call) continue;
out.push({ id: key, what: 'port', text: `${endText(after, key)} reads ${endText(after, source)} ${ofStep(steps)} there, and not ${ofStep(stepsBefore)}.` });
  }
  return out;
}

export function moveBlock(p: Project, blockId: string, parentId: string | undefined): Result {
  const block = blockById(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  if (block.parent === parentId) return { project: p };
  const inside = withInside(p, block);
  if (parentId !== undefined) {
    const outer = blockById(p, parentId);
    if (!outer) return refuse(NO_BLOCK);
    if (inside.has(parentId)) return refuse(`Block ${block.name} cannot go into ${outer.name}: it would be inside itself.`);
    if (outer.kind !== 'parent') return refuse(`Block ${outer.name} is a ${outer.kind} block. Only a parent block holds other blocks.`);
  }
  const why = blockNameRefusal(p, block.name, parentId, block);
  if (why) return refuse(why);

  const within = (port: string) => inside.has(blockOfPort(port) ?? '');
  const after = replaced(p, new Map([[block, patch(block, { parent: parentId })]]));
  // Every line that goes over the edge of the block, and each at its own ports that has no meaning at the new place: from itself
  // into a root, or to an old parent that was also inside it. What a line of a logic block comes from is no port.
  const cut = withoutLines(p, blocksOf(p), (end, other) => blockOfPort(other) !== undefined && (within(end) !== within(other)
    || ((blockOfPort(end) === block.id || blockOfPort(other) === block.id) && !misplaced(p, end, other) && misplaced(after, end, other))));
  const gone = cut.gone;
  const moved = cut.blocks.find((b) => b.id === block.id)!;
  let next: SoftwareBlock = patch(moved, { parent: parentId });
  const loses = (text: string) => gone.push({ id: block.id, what: 'block', text });
  if (parentId === undefined) {
    // A root has no neighbours, so no place in an order and no step of a parent.
    if (next.order !== undefined) loses(`Block ${block.name} loses its order ${next.order}.`);
    if (next.startStep !== undefined) loses(`Block ${block.name} loses its start step ${next.startStep}.`);
    next = patch(next, { order: undefined, startStep: undefined });
  } else {
    for (const uid of next.lrus ?? []) loses(`Block ${block.name} loses the LRU ${p.devices.find((d) => d.uid === uid)?.id ?? 'that is gone'}.`);
    const ports = next.ports.map((x) => {
      if (!x.icd) return x;
      gone.push({ id: x.id, what: 'port', text: `Port ${block.name}.${x.name} loses what it is in the ICD.` });
      return patch(x, { icd: undefined, ...(x.from === undefined ? { rateChange: undefined } : {}) });
    });
    next = patch(next, { lrus: undefined, ports });
  }
  const project = replaced(withBlockList(p, cut.blocks), new Map([[moved, next]]));
  const placed = block.parent === undefined ? project : withoutPlaces(project, new Set(), (drawing, key) => drawing === block.parent && key === block.id);
  gone.push(...runsOtherwise(p, project, block, inside));
  return noted(p, { project: placed, ...(gone.length && { gone }) });
}

interface Removal { blocks: SoftwareBlock[]; inside: Map<string, SoftwareBlock>; gone: Gone[] }
function removal(p: Project, block: SoftwareBlock): Removal {
  const inside = withInside(p, block);
  const within = (port: string) => inside.has(blockOfPort(port) ?? '');
  const cut = withoutLines(p, blocksOf(p), (end, other) => within(end) || within(other));
  const gone: Gone[] = [];
  for (const b of inside.values()) {
    gone.push({ id: b.id, what: 'block', text: `Block ${blockPath(p, b.id).join('.') || b.name}.` });
    for (const x of portsInOrder(b)) gone.push({ id: x.id, what: 'port', text: `Port ${b.name}.${x.name}${x.icd ? ', with what it is in the ICD' : ''}.` });
  }
  return { blocks: cut.blocks.filter((b) => !inside.has(b.id)), inside, gone: [...gone, ...cut.gone] };
}

/** What `removeBlock` takes away. Changes nothing. */
export function whatGoesWith(p: Project, blockId: string): Gone[] {
  const block = blockById(p, blockId);
  return block ? removal(p, block).gone : [];
}

export function removeBlock(p: Project, blockId: string): Result {
  const block = blockById(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  const { blocks, inside, gone } = removal(p, block);
  return noted(p, { project: withoutPlaces(withBlockList(p, blocks), new Set(inside.keys()), (_drawing, key) => inside.has(key)), gone });
}

/**
 * When the block runs. Without a rate it has that of its parent, without a start step it starts at step 1. A start step that is
 * left out stays, and one that is handed over as undefined is taken away.
 */
export function setRate(p: Project, blockId: string, rateHz: number | undefined, ...start: [startStep?: number | undefined]): Result {
  const block = blockById(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  if (rateHz !== undefined && !(Number.isFinite(rateHz) && rateHz > 0)) return refuse('A rate is a number above 0, in Hz.');
  const [startStep] = start;
  if (startStep !== undefined && !wholeFrom1(startStep)) return refuse('A start step is a whole number from 1.');
  return changed(p, block, patch(block, { rateHz, ...(start.length && { startStep }) }));
}

export function setOrder(p: Project, blockId: string, order: number | undefined): Result {
  const block = blockById(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  if (order !== undefined && !wholeFrom1(order)) return refuse('An order is a whole number from 1.');
  if (order !== undefined && block.parent === undefined) return refuse(`Block ${block.name} is a root block. It has no neighbours, so it has no order.`);
  return changed(p, block, patch(block, { order }));
}

/** Why this cannot be the source of a code block. */
export function sourceRefusal({ form, path, symbol, target }: BlockSource): string | undefined {
  if (path && (/^([/~]|[A-Za-z]:)/.test(path) || /[\\\n\r]/.test(path) || path.split('/').includes('..'))) return 'A source path starts at the source root and uses "/". It has no ".." and no "\\".';
  if (symbol && form === 'function') return 'A function block has no name of its own: the block header fixes it. Take the name away.';
  if (symbol && !/^[A-Za-z_]\w*(::[A-Za-z_]\w*)*$/.test(symbol)) return 'A class name is written in full, such as nav::Filter.';
  if (target && /\s/.test(target)) return 'A Bazel label has no spaces, such as //src/nav:nav_filter.';
  return undefined;
}

export function setSource(p: Project, blockId: string, source: BlockSource | undefined): Result {
  const block = blockById(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  if (!source) return changed(p, block, patch(block, { source: undefined }));
  if (block.kind !== 'code') return refuse(`Only a code block has a source. Block ${block.name} is a ${block.kind} block.`);
  const { form, path, symbol, target } = source;
  const why = sourceRefusal(source);
  if (why) return refuse(why);
  return changed(p, block, patch(block, { source: { form, ...(path && { path }), ...(symbol && { symbol }), ...(target && { target }) } }));
}

/* ---------- Ports ---------- */

/** The signature as it is stored. A parameter keeps the ID that it has in this port. Any other one gets a new ID. */
function signature(p: Project, block: SoftwareBlock, { id: portId, direction }: Pick<BlockPort, 'id' | 'direction'>, call: CallSignature, ids: (prefix: string) => string, before: CallParameter[] = []): CallSignature | string {
  const names = new Set<string>();
  for (const a of call.parameters) {
    const why = parameterNameRefusal(block, { direction, call }, a.name) ?? typeRefusal(p, a.type);
    if (why) return why;
    if (names.has(a.name)) return `Two parameters have the name ${a.name}. Give one another name.`;
    names.add(a.name);
  }
  const why = call.returns && typeRefusal(p, call.returns);
  if (why) return why;
  const seen = new Set<string>();
  const parameters = call.parameters.map((a): CallParameter => {
    const own = before.some((x) => x.id === a.id) && !seen.has(a.id);
    const id = own ? a.id : ids(`${portId}-A`);
    seen.add(id);
    return own ? a : { ...a, id };
  });
  return { ...call, parameters: sorted(parameters) };
}

export function addPort(p: Project, blockId: string, { name, direction, type, call }: { name: string; direction: 'in' | 'out'; type?: DataType; call?: CallSignature }, from: Numbers = NUMBERS): Result {
  const block = blockById(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  if (call && type) return refuse('A call port has no data type. Its parameters have types.');
  const why = portNameRefusal(block, name, { direction, call }) ?? (type && typeRefusal(p, type));
  if (why) return refuse(why);
  const ids = blockIds(p, from);
  const id = ids(`${blockId}-P`);
  const signed = call && signature(p, block, { id, direction }, call, ids);
  if (typeof signed === 'string') return refuse(signed);
  const place = block.ports.reduce((most, x) => Math.max(most, x.place), 0) + 1;
  const port: BlockPort = { id, name, place, direction, ...(type && { type }), ...(signed && { call: signed }) };
  return changed(p, block, { ...block, ports: sorted([...block.ports, port]) }, id);
}

const hasLine = (p: Project, port: BlockPort): boolean => port.from !== undefined || port.calls !== undefined || blocksOf(p).some((b) => b.ports.some((x) => x.from === port.id || x.calls === port.id));

/** Whether a port beside it, the logic diagram or the chart refers to this port. */
const usedInside = (b: SoftwareBlock, portId: string): boolean => b.ports.some((x) => x.passesOn === portId)
  || !!b.logic?.elements.some((e) => Object.values(e.from ?? {}).includes(portId))
  || !!b.chart && chartWithout(b.chart, portId, () => {}) !== b.chart;

type PortChange = { description?: string; type?: DataType; call?: CallSignature; optional?: true | false; passesOn?: string; initial?: string };

export function setPort(p: Project, portId: string, change: PortChange, from: Numbers = NUMBERS): Result {
  const port = portById(p, portId);
  if (!port) return refuse(NO_PORT);
  const block = blockById(p, blockOfPort(portId)!)!;
  const is: Partial<BlockPort> = {};
  if ('description' in change) is.description = change.description || undefined;
  const call = 'call' in change ? !!change.call : !!port.call;
  if (call !== !!port.call) {
    if (hasLine(p, port)) return refuse(`Remove the lines of port ${port.name} before it becomes another kind of port.`);
    if (call && (port.type || port.initial !== undefined || port.optional || port.passesOn || port.icd)) return refuse(`Take away the data type, first value, "optional", "passes on" and ICD signal of port ${port.name} before it becomes a call port.`);
    if (call && usedInside(block, portId)) return refuse(`Block ${block.name} uses the value of port ${port.name} inside. Take that away before it becomes a call port.`);
    const why = generatedRefusal(block, port.name, { direction: port.direction, call: change.call });
    if (why) return refuse(`Rename port ${port.name} first. ${why}`);
  }
  if ('call' in change) {
    const signed = change.call && signature(p, block, port, change.call, blockIds(p, from), port.call?.parameters);
    if (typeof signed === 'string') return refuse(signed);
    is.call = signed;
  }
  if ('type' in change) {
    if (change.type && call) return refuse('A call port has no data type. Its parameters have types.');
    const why = change.type && typeRefusal(p, change.type);
    if (why) return refuse(why);
    is.type = change.type;
  }
  if ('optional' in change) {
    if (change.optional && (port.direction !== 'in' || call)) return refuse('Only an in port can be optional.');
    is.optional = change.optional || undefined;
    // A first value of an in port is the value without a line, which only an optional port can be without.
    if (!is.optional && port.direction === 'in') is.initial = undefined;
  }
  if ('passesOn' in change) {
    if (change.passesOn !== undefined) {
      const source = block.ports.find((x) => x.id === change.passesOn);
      if (block.kind !== 'code' || port.direction !== 'out' || call) return refuse('Only an out port of a code block passes a value on.');
      if (!source || source.direction !== 'in' || source.call) return refuse(`Choose an in port of block ${block.name} that has a value.`);
      if (port.initial !== undefined && !('initial' in change)) return refuse(`Take away the first value of port ${port.name}. A port that passes a value on has none of its own.`);
    }
    is.passesOn = change.passesOn;
  }
  if ('initial' in change) {
    if (change.initial !== undefined) {
      const optional = 'optional' in is ? is.optional : port.optional;
      if (call || (port.direction === 'in' && !optional)) return refuse('A first value is for an out port, or for an in port that is optional.');
      if (('passesOn' in is ? is.passesOn : port.passesOn) !== undefined) return refuse('A port that passes a value on has no first value of its own.');
      const why = initialRefusal(p, change.initial);
      if (why) return refuse(why);
    }
    is.initial = change.initial;
  }
  return noted(p, { project: replaced(p, new Map([[block, withPort(block, port, patch(port, is))]])), id: portId });
}

/** Rewrites the names in the text of charts, by whole words. */
const renamedIn = (b: SoftwareBlock, renamed: Renamed[]): SoftwareBlock => {
  if (!b.chart || !renamed.length) return b;
  const chart = renameInChart(b.chart, renamed);
  return chart === b.chart ? b : { ...b, chart };
};

export function renamePort(p: Project, portId: string, name: string): Result {
  const port = portById(p, portId);
  if (!port) return refuse(NO_PORT);
  if (port.name === name) return { project: p };
  const block = blockById(p, blockOfPort(portId)!)!;
  const why = portNameRefusal(block, name, port, port);
  if (why) return refuse(why);
  return changed(p, block, renamedIn(withPort(block, port, { ...port, name }), [{ port: port.name, to: name }]), portId);
}

/** Puts a port at this position, counted from 1 over in ports and out ports. Places are numbered anew where they must be. */
export function movePort(p: Project, portId: string, place: number): Result {
  const port = portById(p, portId);
  if (!port) return refuse(NO_PORT);
  if (!wholeFrom1(place)) return refuse('A place is a whole number from 1.');
  const block = blockById(p, blockOfPort(portId)!)!;
  const now = portsInOrder(block);
  const order = now.filter((x) => x !== port);
  order.splice(Math.min(place - 1, order.length), 0, port);
  if (order.every((x, i) => x === now[i])) return { project: p };
  const ports = order.map((x, i) => (x.place === i + 1 ? x : { ...x, place: i + 1 }));
  return changed(p, block, { ...block, ports: sorted(ports) }, portId);
}

/** The chart without the actions that set this port. The text of a condition stays as typed, and Checks finds the name in it. The unit of its numbers goes, as it was that of the port. */
function chartWithout(chart: Chart, portId: string, loses: (state: string, action: string) => void, unitGoes: (transition: ChartTransition) => void = () => {}): Chart {
  const same = <T>(list: T[], next: T[]): T[] => (next.every((x, i) => x === list[i]) ? list : next);
  const states = same(chart.states, chart.states.map((s) => {
    const kept = (list: ChartAction[] | undefined) => {
      const rest = list?.filter((a) => a.port !== portId);
      if (!list || rest!.length === list.length) return list;
      list.filter((a) => a.port === portId).forEach((a) => loses(s.name, a.id));
      return rest!.length ? rest : undefined;
    };
    return patch(s, { entry: kept(s.entry), during: kept(s.during), exit: kept(s.exit) });
  }));
  const transitions = same(chart.transitions, chart.transitions.map((t) => {
    if (!t.units || !Object.hasOwn(t.units, portId)) return t;
    unitGoes(t);
    const { [portId]: _gone, ...units } = t.units;
    return patch(t, { units: Object.keys(units).length ? units : undefined });
  }));
  return states === chart.states && transitions === chart.transitions ? chart : { ...chart, states, transitions };
}

export function removePort(p: Project, portId: string): Result {
  const port = portById(p, portId);
  if (!port) return refuse(NO_PORT);
  const block = blockById(p, blockOfPort(portId)!)!;
  const cut = withoutLines(p, blocksOf(p), (end, other) => end === portId || other === portId);
  const gone: Gone[] = [{ id: portId, what: 'port', text: `Port ${block.name}.${port.name}${port.icd ? ', with what it is in the ICD' : ''}.` }, ...cut.gone];
  const was = cut.blocks.find((b) => b.id === block.id)!;
  const ports = was.ports.filter((x) => x.id !== portId).map((x) => {
    if (x.passesOn !== portId) return x;
    gone.push({ id: x.id, what: 'port', text: `Port ${block.name}.${x.name} no longer passes on ${port.name}.` });
    return patch(x, { passesOn: undefined });
  });
  let next: SoftwareBlock = { ...was, ports };
  // Lines of a logic diagram that start at this port.
  if (was.logic) {
    const elements = was.logic.elements.map((e): LogicElement => {
      const lines = Object.entries(e.from ?? {});
      const kept = lines.filter(([, source]) => source !== portId);
      if (kept.length === lines.length) return e;
      for (const [at] of lines.filter(([, source]) => source === portId)) gone.push({ id: `${e.id}.${at}`, what: 'line', text: `The line from ${block.name}.${port.name} to ${block.name}.${e.name ?? e.kind}.` });
      return patch(e, { from: kept.length ? Object.fromEntries(kept) : undefined });
    });
    if (elements.some((e, i) => e !== was.logic!.elements[i])) next = { ...next, logic: { ...was.logic, elements } };
  }
  if (was.chart) {
    const state = (id: string) => was.chart!.states.find((x) => x.id === id)?.name ?? 'a state that is gone';
    next = { ...next, chart: chartWithout(was.chart, portId,
      (name, action) => gone.push({ id: action, what: 'port', text: `State ${block.name}.${name} no longer sets ${port.name}.` }),
      (t) => gone.push({ id: t.id, what: 'port', text: `The transition from ${state(t.from)} to ${state(t.to)} in ${block.name} loses the unit of ${port.name}.` })) };
  }
  const project = replaced(withBlockList(p, cut.blocks), new Map([[was, next]]));
  return noted(p, { project: withoutPlaces(project, new Set(), (drawing, key) => drawing === block.id && key === portId), gone });
}

/* ---------- Lines ---------- */

/** Why a call line cannot go from the caller to this port. */
export function callRefusal(caller: BlockPort, a: SoftwareBlock, to: BlockPort, b: SoftwareBlock): string | undefined {
  if (!caller.call || !to.call) return 'A call line joins two call ports.';
  if (a === b) return 'A call cannot go from a block to itself.';
  const down = caller.direction === 'in' && to.direction === 'in' && b.parent === a.id;
  const across = caller.direction === 'out' && to.direction === 'in' && a.parent !== undefined && b.parent === a.parent;
  const out = caller.direction === 'out' && to.direction === 'out' && a.parent === b.id;
  if (!down && !across && !out) return 'A call goes to a port that provides it in a neighbour block, or out through a call port of the parent block.';
  if (caller.calls !== undefined && caller.calls !== to.id) return `Port ${a.name}.${caller.name} has a call line already. Remove that line first.`;
  return undefined;
}

/** Why a line with a value cannot go between two ports. */
export function valueRefusal(source: BlockPort, a: SoftwareBlock, to: BlockPort, b: SoftwareBlock): string | undefined {
  const into = `${b.name}.${to.name}`;
  if (to.direction === 'in') {
    const neighbour = source.direction === 'out' && a.parent !== undefined && a.parent === b.parent;
    const fromOutside = source.direction === 'in' && a !== b && b.parent === a.id;
    if (b.parent === undefined) return `Port ${into} is an in port of a root block. It takes no line: its value comes from the ICD.`;
    if (!neighbour && !fromOutside) return a === b ? 'A line cannot join these two ports of one block.' : `A line into ${into} comes from an out port of a neighbour block, or from an in port of the parent block.`;
  } else {
    if (b.kind === 'logic') return `The lines to the out ports of a logic block are drawn in its logic diagram.`;
    if (b.kind !== 'parent') return `Port ${into} is an out port of a ${b.kind} block. It takes no line: the block gives it a value.`;
    const fromInside = source.direction === 'out' && a !== b && a.parent === b.id;
    const through = source.direction === 'in' && a === b;
    if (!fromInside && !through) return a === b ? 'A line cannot join these two ports of one block.' : `A line into ${into} comes from an out port of a block inside ${b.name}, or from an in port of ${b.name}.`;
  }
  if (to.from !== undefined && to.from !== source.id) return `Port ${into} has a line already. An in port has one writer. Remove that line first.`;
  return undefined;
}

/** Whether the line that is stored at the port `end`, from or to `other`, cannot be between these two. */
function misplaced(p: Project, end: string, other: string): boolean {
  const [at, far] = [portById(p, end), portById(p, other)];
  if (!at || !far) return true;
  const [own, farBlock] = [blockById(p, blockOfPort(end)!)!, blockById(p, blockOfPort(other)!)!];
  return !!(at.calls === other ? callRefusal(at, own, far, farBlock) : valueRefusal(far, farBlock, at, own));
}

/**
 * Draws a line. `toId` is the port that receives, and of a call `fromId` is the caller. Of two ports that are joined already it
 * changes the marks: one that is left out stays.
 */
export function joinPorts(p: Project, fromId: string, toId: string, marks: { delayed?: boolean; rateChange?: boolean } = {}): Result {
  const source = portById(p, fromId);
  const to = portById(p, toId);
  if (!source || !to) return refuse(NO_PORT);
  const a = blockById(p, blockOfPort(fromId)!)!;
  const b = blockById(p, blockOfPort(toId)!)!;
  if (source.call || to.call) {
    if (source.from !== undefined) return refuse(`Port ${a.name}.${source.name} has a line with a value already. Remove that line first.`);
    if (marks.delayed || marks.rateChange) return refuse('A call line has no delay and no rate change.');
    const why = callRefusal(source, a, to, b);
    return why ? refuse(why) : setOnPort(p, source, patch(source, { calls: toId }), fromId);
  }
  if (to.calls !== undefined) return refuse(`Port ${b.name}.${to.name} has a call line already. Remove that line first.`);
  const why = valueRefusal(source, a, to, b);
  if (why) return refuse(why);
  const is: Partial<BlockPort> = { from: fromId };
  if ('delayed' in marks) is.delayed = marks.delayed || undefined;
  if ('rateChange' in marks) is.rateChange = marks.rateChange || undefined;
  const next = patch(to, is);
  // A slow block inside can feed a faster parent, so an out port can have a rate change. It cannot have a delay.
  if (to.direction === 'out' && next.delayed) return refuse('Only an in port can have a delay.');
  if (a === b && to.direction === 'in' && !next.delayed) return refuse(`A line from block ${a.name} to itself needs a delay: it reads the value of the last step.`);
  return setOnPort(p, to, next);
}

export function removeLine(p: Project, lineId: string): Result {
  const port = portById(p, lineId);
  if (!port || (port.from === undefined && port.calls === undefined)) return refuse('That line is not there any more.');
  return { ...setOnPort(p, port, patch(noLine(port), { calls: undefined })), gone: [lineGone(p, port)] };
}

/* ---------- Types ---------- */

const ENUM_BASES: Record<string, [bigint, bigint]> = Object.fromEntries([8, 16, 32, 64].flatMap((bits) => {
  const half = 1n << BigInt(bits - 1);
  return [[`int${bits}`, [-half, half - 1n]], [`uint${bits}`, [0n, half * 2n - 1n]]];
}));

export function headerRefusal(header: string): string | undefined {
  const inner = /^<(.*)>$/.exec(header)?.[1] ?? header;
  if (!inner || /["'\\\n\r<>]/.test(inner) || /^([/~]|[A-Za-z]:)/.test(inner) || inner.split('/').includes('..')) return 'A header is a file to include, such as queue/handle.hpp or <array>. It is not an absolute path and has no "..", quotes or "\\".';
  return undefined;
}
/** `initial` is written into the program as it is, so it is one expression and no more. */
export function expressionRefusal(text: string): string | undefined {
  const plain = 'The first value of a type is one C++ expression on one line, at most 200 characters, without ; # \\ quotes or comments.';
  if (text.length > 200 || /[\x00-\x1f\x7f\u2028\u2029;#\\"']|\/\/|\/\*/.test(text)) return plain;
  const open: string[] = [];
  let angles = 0;
  for (const c of text.replace(/->/g, '.')) {
    if ('([{'.includes(c)) open.push(')]}'['([{'.indexOf(c)]);
    else if (')]}'.includes(c)) { if (open.pop() !== c) return 'The brackets of the first value do not match.'; }
    else if (c === '<') angles += 1;
    else if (c === '>') angles -= 1;
    else if (c === ',' && !open.length && angles <= 0) return plain;
  }
  return open.length ? 'The brackets of the first value do not match.' : undefined;
}

function entryNamesRefusal(entries: { name: string; place: number }[], what: string): string | undefined {
  const names = new Set<string>();
  for (const x of entries) {
    const advice = cppNameRefusal(x.name);
    if (advice) return advice;
    if (names.has(x.name)) return `Two ${what}s have the name ${x.name}. Give one another name.`;
    names.add(x.name);
    if (!wholeFrom1(x.place)) return 'A place is a whole number from 1.';
  }
  return undefined;
}

/** Why this cannot be a type, or undefined. `self` is its ID, where it is there already. */
export function typeFault(p: Readable, t: NewType, self: string | undefined): string | undefined {
  const advice = advised(t.name, typeNameFault(t.name));
  if (advice) return advice;
  const twin = p.blockTypes?.find((x) => x.id !== self && x.name.toLowerCase() === t.name.toLowerCase());
  if (twin) return `There is a type ${twin.name} already. Names that differ only in upper and lower case count as one. Give it another name.`;
  if (t.members && t.kind !== 'struct') return 'Only a struct has members.';
  if ((t.values || t.base) && t.kind !== 'enum') return 'Only an enumeration has values and a type below it.';
  const existing = t.kind === 'opaque' || !!t.header || !!t.cppName;
  if (t.kind === 'opaque' && !t.cppName) return 'An opaque type needs its C++ name.';
  if (t.kind !== 'opaque' && !t.header !== !t.cppName) return 'A type that exists in code needs both a header and a C++ name.';
  const header = t.header ? headerRefusal(t.header) : undefined;
  if (header) return header;
  const cppName = t.kind === 'opaque' ? /^(const )?[A-Za-z_][\w:<>, ]*\**$/ : /^(?!const )[A-Za-z_][\w:<>, ]*$/;
  if (t.cppName && !cppName.test(t.cppName)) return 'A C++ name is written in full, without "::" in front and without "&", such as queue::Handle.';
  if (t.target && /\s/.test(t.target)) return 'A Bazel label has no spaces, such as //src/queue:handle.';
  if (t.initial !== undefined) {
    if (!existing || t.kind === 'enum') return 'Only an opaque type or a struct that exists in code has a first value of its own.';
    const why = expressionRefusal(t.initial);
    if (why) return why;
  }
  if (t.kind === 'enum') {
    const range = ENUM_BASES[t.base ?? ''];
    if (!range) return 'An enumeration has a whole number type below it, such as uint8.';
    if (!t.values?.length) return 'An enumeration has at least one value.';
    const why = entryNamesRefusal(t.values, 'value');
    if (why) return why;
    const numbers = new Set<string>();
    for (const v of t.values) {
      if (!/^(0|-?[1-9]\d*)$/.test(v.number) || BigInt(v.number) < range[0] || BigInt(v.number) > range[1]) return `The number of value ${v.name} is a whole number that fits in ${t.base}.`;
      if (numbers.has(v.number)) return `Two values have the number ${v.number}. Give one another number.`;
      numbers.add(v.number);
    }
  }
  if (t.members) {
    const why = entryNamesRefusal(t.members, 'member');
    if (why) return why;
    for (const m of t.members) {
      const type = typeRefusal(p, m.type);
      if (type) return type;
      if (m.initial !== undefined) {
        if (existing) return 'A member of a struct that exists in code has no first value.';
        const initial = initialRefusal(p, m.initial);
        if (initial) return initial;
      }
    }
    // A new type cannot be in a member yet. One that is there is looked at as it would be after the change.
    if (self !== undefined) {
      const after = { ...p, blockTypes: p.blockTypes!.map((x) => (x.id === self ? { ...x, kind: t.kind, members: t.members as BlockTypeMember[] } : x)) };
      if (holdsItself(after, self)) return `Type ${t.name} would hold itself, through its members. Choose other types for them.`;
    }
  }
  return undefined;
}

/** The record as it is stored: members and values by ID, and what is empty left out. One that is in the type keeps its ID, any other one gets a new ID. */
function typeRecord(id: string, t: NewType, ids: (prefix: string) => string, old?: BlockType): BlockType {
  const entries = <T extends { id: string }>(list: New<T>[], letter: string, before: T[]): T[] => {
    const seen = new Set<string>();
    return sorted(list.map((x) => {
      const own = before.some((y) => y.id === x.id) && !seen.has(x.id!);
      const next = { ...x, id: own ? x.id! : ids(`${id}-${letter}`) } as T;
      seen.add(next.id);
      return before.find((y) => y.id === next.id && alike(y, next)) ?? next;
    }));
  };
  const record: Record<string, unknown> = { ...t, id, ...(t.members && { members: entries(t.members, 'M', old?.members ?? []) }), ...(t.values && { values: entries(t.values, 'V', old?.values ?? []) }) };
  for (const [key, value] of Object.entries(record)) if (value === undefined || value === '') delete record[key];
  return record as unknown as BlockType;
}

function withTypeList(p: Project, types: BlockType[]): Project {
  if (types.length) return { ...p, blockTypes: sorted(types) as Project['blockTypes'] };
  const { blockTypes: _gone, ...rest } = p;
  return rest as Project;
}

/** Where a type is named, in words. */
export function usesOfType(p: Project, type: BlockType): string[] {
  const uses: string[] = [];
  const is = (t: DataType | undefined) => t?.base === type.id;
  for (const b of blocksOf(p)) {
    for (const x of b.ports) if (is(x.type) || is(x.call?.returns) || x.call?.parameters.some((a) => is(a.type))) uses.push(`port ${b.name}.${x.name}`);
    if (b.logic?.elements.some((e) => is(e.type))) uses.push(`the logic diagram of ${b.name}`);
    if (b.chart && renameInChart(b.chart, [{ type: type.name, to: '?' }]) !== b.chart) uses.push(`the chart of ${b.name}`);
  }
  for (const t of p.blockTypes ?? []) for (const m of t.members ?? []) if (t.id !== type.id && is(m.type)) uses.push(`member ${t.name}.${m.name}`);
  return uses;
}

function usesOfValue(p: Project, type: BlockType, value: BlockEnumValue): string[] {
  const uses: string[] = [];
  const named = (text: string | undefined) => text !== undefined && renameInText(text, [{ type: type.name, value: value.name, to: '?' }]) !== text;
  for (const b of blocksOf(p)) {
    for (const x of b.ports) if (x.initial === value.id) uses.push(`port ${b.name}.${x.name}`);
    if (b.logic?.elements.some((e) => e.start === value.id || e.value?.includes(value.id))) uses.push(`the logic diagram of ${b.name}`);
    const actions = b.chart?.states.flatMap((s) => [...(s.entry ?? []), ...(s.during ?? []), ...(s.exit ?? [])]) ?? [];
    if (actions.some((a) => named(a.value)) || b.chart?.transitions.some((t) => named(t.condition))) uses.push(`the chart of ${b.name}`);
  }
  for (const t of p.blockTypes ?? []) for (const m of t.members ?? []) if (m.initial === value.id) uses.push(`member ${t.name}.${m.name}`);
  return uses;
}

/** A few of them, so that the sentence stays short. */
const listed = (uses: string[]): string => (uses.length > 5 ? `${uses.slice(0, 5).join(', ')} and ${uses.length - 5} more` : uses.join(', '));

export function addBlockType(p: Project, type: NewType, from: Numbers = NUMBERS): Result {
  const why = typeFault(p, type, undefined);
  if (why) return refuse(why);
  const ids = blockIds(p, from);
  const id = ids('ICD-BTY-');
  return { project: withTypeList(p, [...(p.blockTypes ?? []), typeRecord(id, type, ids)]), id };
}

/**
 * A field that is missing stays, and one that is undefined is taken away. Members and values are whole lists. With another kind,
 * those of the old kind go. A new name of the type or of a value is written into the text of all charts.
 */
export function setBlockType(p: Project, change: ChangedType, from: Numbers = NUMBERS): Result {
  const old = typeById(p, change.id);
  if (!old) return refuse(NO_TYPE);
  const type: ChangedType = { ...old, ...(change.kind !== old.kind && { members: undefined, base: undefined, values: undefined }), ...change };
  const why = typeFault(p, type, old.id);
  if (why) return refuse(why);
  const next = typeRecord(old.id, type, blockIds(p, from), old);
  if (alike(old, next)) return { project: p };
  if (next.kind !== old.kind) {
    const uses = usesOfType(p, old);
    if (uses.length) return refuse(`Type ${old.name} is in use, so its kind cannot change. It is used by ${listed(uses)}.`);
  }
  const renamed: Renamed[] = old.name === next.name ? [] : [{ type: old.name, to: next.name }];
  for (const value of old.values ?? []) {
    const now = next.values?.find((v) => v.id === value.id);
    if (now) { if (now.name !== value.name) renamed.push({ type: old.name, value: value.name, to: now.name }); continue; }
    const uses = usesOfValue(p, old, value);
    if (uses.length) return refuse(`Value ${value.name} is in use, so it cannot be removed. It is used by ${listed(uses)}.`);
  }
  const project = replaced(p, new Map(blocksOf(p).map((b) => [b, renamedIn(b, renamed)])));
  return noted(p, { project: withTypeList(project, p.blockTypes!.map((t) => (t === old ? next : t))), id: old.id });
}

export function removeBlockType(p: Project, typeId: string): Result {
  const old = typeById(p, typeId);
  if (!old) return refuse(NO_TYPE);
  // A first value can still name a value of it where the type of the port is another one by now.
  const uses = [...new Set([...usesOfType(p, old), ...(old.values ?? []).flatMap((v) => usesOfValue(p, old, v))])];
  if (uses.length) return refuse(`Type ${old.name} is in use, so it cannot be removed. It is used by ${listed(uses)}.`);
  return noted(p, { project: withTypeList(p, p.blockTypes!.filter((t) => t !== old)) });
}

/* ---------- A new parent around blocks ---------- */

/** What is read and of which step, and who does a call: for each port of a block that does work, and each out port of a root. */
function behaviourOf(p: Project, rootId: string): Map<string, string> {
  const at = new Map(fullOrder(p, rootId).map((x, i) => [x.block, i]));
  const owner = (portId: string) => blockById(p, blockOfPort(portId) ?? '')!;
  const ran = (a: string, b: string) => ((at.get(owner(a).id) ?? -1) < (at.get(owner(b).id) ?? Infinity) ? 'this step' : 'last step');
  /** Where a block ends in a step: with the last one inside it. */
  const ends = new Map<string, number>();
  for (const [id, i] of at) {
    const seen = new Set<string>();
    for (let b = blockById(p, id); b && !seen.has(b.id); b = b.parent === undefined ? undefined : blockById(p, b.parent)) { seen.add(b.id); ends.set(b.id, Math.max(ends.get(b.id) ?? -1, i + 0.5)); }
  }
  const start = (id: string) => at.get(id) ?? -1;
  const end = (id: string) => (id === rootId ? Infinity : ends.get(id) ?? -1);
  /** The in port of a parent that one of its out ports only hands on, without a delay on the way. That is no work of the parent, so it is read whenever the receiver runs. */
  const handed = (parent: string, from: string | undefined, seen = new Set<string>()): BlockPort | undefined => {
    for (let next = from; next !== undefined && !seen.has(`${parent} ${next}`);) {
      seen.add(`${parent} ${next}`);
      const port = portById(p, next);
      if (!port) return undefined;
      const block = owner(next);
      if (block.id === parent) return port;
      const q = block.kind === 'parent' ? handed(block.id, port.from, seen) : port.passesOn !== undefined ? portById(p, port.passesOn) : undefined;
      if (!q || q.delayed) return undefined;
      next = q.from;
    }
    return undefined;
  };
  /**
   * The port that makes the value that a port gets, and from how many steps before. It goes back from the receiver. `scope` is the
   * parent in which the line lies, and `moment` the place in the step at which the value is taken: an in port of a parent takes
   * it when the parent begins, an out port when it ends, and one with a delay at the end of the step before.
   */
  const made = (sink: BlockPort): string => {
    const own = owner(sink.id);
    let [port, scope, moment, steps]: [BlockPort, string, number, number] = sink.direction === 'in' ? [sink, own.parent ?? own.id, start(own.id), 0] : [sink, own.id, end(own.id), 0];
    const seen = new Set<string>();
    while (port.from !== undefined && !seen.has(`${scope} ${port.id}`)) {
      seen.add(`${scope} ${port.id}`);
      if (port.direction === 'in' && port.delayed) { steps += 1; moment = end(scope); }
      const source = portById(p, port.from);
      if (!source) break;
      const block = owner(source.id);
      if (block.id === scope) {
        if (block.parent === undefined) return `${source.id} ${steps}`;
        [port, scope, moment] = [source, block.parent, start(block.id)];
      } else if (block.kind === 'parent') {
        const q = handed(block.id, source.from);
        if (q) { port = q; continue; }
        if (end(block.id) > moment) steps += 1;
        [port, scope, moment] = [source, block.id, end(block.id)];
      } else if (block.kind === 'code' && source.passesOn !== undefined) {
        const q = portById(p, source.passesOn);
        if (!q) break;
        port = q;
      } else return `${source.id} ${steps + (start(block.id) > moment ? 1 : 0)}`;
    }
    return 'nothing';
  };
  const out = new Map<string, string>();
  const callers = new Map<string, string[]>();
  for (const b of blocksOf(p)) {
    if (rootOf(p, b.id)?.id !== rootId) continue;
    for (const x of b.ports) {
      const sink = x.direction === 'in' ? b.kind !== 'parent' : b.parent === undefined;
      if (sink && !x.call && x.from !== undefined) out.set(x.id, made(x));
      if (b.kind === 'parent' || x.calls === undefined) continue;
      const seen = new Set<string>();
      let to = x.calls;
      for (let next = portById(p, to)?.calls; next !== undefined && !seen.has(next); next = portById(p, next)?.calls) { seen.add(next); to = next; }
      if (!portById(p, to)) continue;
      out.set(x.id, `${to} ${ran(x.id, to)}`);
      callers.set(to, [...(callers.get(to) ?? []), b.id]);
    }
  }
  for (const [to, ids] of callers) out.set(`callers of ${to}`, ids.sort((a, b) => (at.get(a) ?? 0) - (at.get(b) ?? 0)).join(' '));
  return out;
}

/**
 * The first name that nothing else takes: pitch, pitch_2, pitch_3. `taken` asks only whether another one has it: a name that
 * is wrong by itself, as after a Git merge, would be wrong with a number too.
 */
function freeName(name: string, taken: (name: string) => boolean): string {
  let next = name;
  for (let n = 2; taken(next); n++) next = `${name.replace(/_+$/, '')}_${n}`;
  return next;
}

/** The blocks beside the chosen ones that read from them and feed them again, without a delay. */
function between(p: Project, parentId: string, chosen: ReadonlySet<string>): string[] {
  const lines = childrenOf(p, parentId).flatMap((b) => b.ports.filter((x) => x.direction === 'in' && !x.delayed && x.from !== undefined).map((x) => [blockOfPort(x.from!)!, b.id]));
  const reached = (from: 0 | 1) => {
    const found = new Set(chosen);
    for (const id of found) for (const line of lines) if (line[from] === id && line[1 - from] !== parentId) found.add(line[1 - from]);
    return found;
  };
  const [after, before] = [reached(0), reached(1)];
  return [...after].filter((id) => before.has(id) && !chosen.has(id)).map((id) => blockById(p, id)!.name).sort();
}

/**
 * IDs to try for the new block. Of two blocks that nothing puts in an order, the lower ID runs first. So beside any new ID,
 * some that sort among the neighbours where one of the chosen blocks does. All are drawn at random, as every ID is.
 */
function idsFor(p: Project, chosen: SoftwareBlock[], from: Numbers): string[] {
  const taken = new Set(usedIds(p));
  const drawn = Array.from({ length: 200 }, () => { const id = from.take('ICD-BLK-', taken); taken.add(id); return id; });
  const others = childrenOf(p, chosen[0].parent!).filter((b) => !chosen.includes(b)).map((b) => b.id);
  const place = (id: string) => others.filter((x) => x < id).length;
  const beside = [...new Set(chosen.map((b) => place(b.id)))].slice(0, 4).flatMap((at) => drawn.find((id) => place(id) === at) ?? []);
  return [...new Set([drawn[0], ...beside])];
}

/** The new parent with this set order, and all lines led through its ports. */
function wrapped(p: Project, chosen: SoftwareBlock[], name: string, order: number | undefined, id: string, from: Numbers): { project: Project; id: string } {
  const parentId = chosen[0].parent!;
  const ids = new Set(chosen.map((b) => b.id));
  const inChosen = (portId: string) => ids.has(blockOfPort(portId) ?? '');
  const newId = blockIds(p, from);
  let outer: SoftwareBlock = { id, name, kind: 'parent', parent: parentId, ...(order !== undefined && { order }), ports: [] };
  const ports = new Map<string, BlockPort>(blocksOf(p).flatMap((b) => b.ports.map((x) => [x.id, x])));
  const rate = rateOf(p, parentId);
  const rateAt = (portId: string) => (blockOfPort(portId) === id ? rate : rateOf(p, blockOfPort(portId)!));
  const differ = (a: string, b: string) => { const [x, y] = [rateAt(a), rateAt(b)]; return x !== undefined && y !== undefined && ratesDiffer(x, y); };
  const unknown = (a: string, b: string) => rateAt(a) === undefined || rateAt(b) === undefined;
  const set = (x: BlockPort, change: Partial<BlockPort>) => ports.set(x.id, patch(ports.get(x.id)!, change));

  const made = new Map<string, BlockPort>();
  /** A port of the new block, made once for each `key`. */
  const port = (key: string, direction: 'in' | 'out', wanted: string, of: BlockPort, more: Partial<BlockPort>): BlockPort => {
    const held = made.get(key);
    if (held) return held;
    const portId = newId(`${id}-P`);
    const type = of.call ? undefined : typeOfPort(p, of);
    const call = of.call && { ...of.call, parameters: sorted(of.call.parameters.map((a) => ({ ...a, id: newId(`${portId}-A`) }))) };
    const next: BlockPort = {
      id: portId, direction, place: made.size + 1, name: freeName(wanted, (n) => outer.ports.some((x) => x.name === n) || (!!call && (n === 'init' || n === 'step'))),
      ...(type && { type }), ...(call && { call }), ...more,
    };
    made.set(key, next);
    outer = { ...outer, ports: [...outer.ports, next] };
    return next;
  };

  for (const block of blocksOf(p)) {
    for (const x of block.ports) {
      // A value that comes in from beside, or from the parent: one in port for each source, and one for its delayed value.
      if (x.from !== undefined && portById(p, x.from)) {
        const source = portById(p, x.from)!;
        if (ids.has(block.id) && x.direction === 'in' && !inChosen(x.from)) {
          const late = !!x.delayed;
          const through = port(`in ${x.from} ${late}`, 'in', nameOf(p, x.id)?.name ?? source.name, source, { from: x.from, ...(late && { delayed: true }) });
          const outside = differ(x.from, through.id);
          if (outside) made.set(`in ${x.from} ${late}`, { ...through, rateChange: true });
          const inside = differ(through.id, x.id) || (!!x.rateChange && !outside && unknown(through.id, x.id));
          set(x, { from: through.id, delayed: undefined, rateChange: inside || undefined });
          // Only a neighbour and the parent take a line from outside. What is inside a chosen block stays as it is.
        } else if (!ids.has(block.id) && inChosen(x.from) && (block.id === parentId ? x.direction === 'out' : block.parent === parentId && x.direction === 'in')) {
          const through = port(`out ${x.from}`, 'out', source.name, source, { from: x.from });
          if (differ(x.from, through.id)) made.set(`out ${x.from}`, { ...through, rateChange: true });
          const outside = differ(through.id, x.id) || (!!x.rateChange && !differ(x.from, through.id) && unknown(through.id, x.id));
          set(x, { from: through.id, rateChange: outside || undefined });
        }
      }
      if (x.calls !== undefined && portById(p, x.calls)) {
        const to = portById(p, x.calls)!;
        const target = blockById(p, blockOfPort(x.calls)!)!;
        // From a chosen block to a neighbour or out through the parent, and from those into a chosen block.
        if (ids.has(block.id) && x.direction === 'out' && !ids.has(target.id) && (target.id === parentId ? to.direction === 'out' : target.parent === parentId && to.direction === 'in')) {
          set(x, { calls: port(`call out ${x.calls}`, 'out', to.name, x.call ? x : to, { calls: x.calls }).id });
        } else if (!ids.has(block.id) && ids.has(target.id) && to.direction === 'in' && (block.id === parentId ? x.direction === 'in' : block.parent === parentId && x.direction === 'out')) {
          set(x, { calls: port(`call in ${x.calls}`, 'in', to.name, to.call ? to : x, { calls: x.calls }).id });
        }
      }
    }
  }
  // The marks of the outer lines were set after the port was first taken.
  outer = { ...outer, ports: sorted([...made.values()]) };
  const blocks = blocksOf(p).map((b) => {
    const next = b.ports.map((x) => ports.get(x.id) ?? x);
    const held = next.every((x, i) => x === b.ports[i]) ? b : { ...b, ports: next };
    return ids.has(b.id) ? { ...held, parent: id } : held;
  });
  let project = withBlockList(p, [...blocks, outer]);

  // Where the chosen blocks were, the new one stands. Inside it they keep their places to each other.
  const drawing = p.blockPlaces?.find((d) => d.id === parentId);
  const placed = chosen.flatMap((b) => (drawing?.at[b.id] ? [[b.id, drawing.at[b.id]] as const] : []));
  if (placed.length) {
    const [x, y] = [Math.min(...placed.map(([, at]) => at.x)), Math.min(...placed.map(([, at]) => at.y))];
    project = withoutPlaces(project, new Set(), (d, key) => d === parentId && ids.has(key));
    for (const [parent, places] of [[parentId, { [id]: { x, y } }], [id, Object.fromEntries(placed.map(([key, at]) => [key, { x: at.x - x, y: at.y - y }]))]] as const) {
      const r = setPlaces(project, parent, places);
      if (!('refused' in r)) project = r.project;
    }
  }
  return { project, id };
}

/**
 * Puts blocks that are in one parent into a new parent block there. The lines that cross its edge go through ports of the new
 * block, so the signal names stay. Refused where the program would not do the same as before.
 */
export function wrapBlocks(p: Project, blockIdsGiven: readonly string[], name: string, from: Numbers = NUMBERS): Result {
  const chosen = [...new Set(blockIdsGiven)].sort().map((x) => blockById(p, x));
  if (!chosen.length || chosen.some((b) => !b)) return refuse(chosen.length ? NO_BLOCK : 'Select one or more blocks first.');
  const blocks = chosen as SoftwareBlock[];
  const parentId = blocks[0].parent;
  if (blocks.some((b) => b.parent !== parentId)) return refuse('Select blocks of one parent block.');
  const parent = parentId === undefined ? undefined : blockById(p, parentId);
  if (!parent) return refuse('Select blocks inside a parent block. Root blocks are separate programs.');
  if (parent.kind !== 'parent') return refuse(`Block ${parent.name} is a ${parent.kind} block. Only a parent block holds other blocks.`);
  const why = blockNameRefusal(p, name, parentId);
  if (why) return refuse(why);
  const root = rootOf(p, parentId!);
  if (!root) return refuse(`Block ${parent.name} has no root block. Move it to where it belongs first.`);

  const before = behaviourOf(p, root.id);
  /** Lines that lead round in a circle, and lines against the data: the new block must add neither. */
  const wrong = (q: Project) => {
    const parents = blocksOf(q).filter((b) => b.kind === 'parent' && rootOf(q, b.id)?.id === root.id);
    return [parents.reduce((n, b) => n + loops(q, b.id).length, 0), parents.reduce((n, b) => n + resolvedOrder(q, b.id).against.length, 0)];
  };
  const had = wrong(p);
  const orders = blocks.flatMap((b) => b.order ?? []);
  // Without a set order first. One of the chosen blocks can be needed to keep a block before or after the new one.
  const tries = orders.length ? [undefined, Math.min(...orders), Math.max(...orders)] : [undefined];
  let refused = '';
  const ids = idsFor(p, blocks, from);
  for (const [order, id] of tries.flatMap((order) => ids.map((id) => [order, id] as const))) {
    const next = wrapped(p, blocks, name, order, id, from);
    const worse = wrong(next.project).some((n, i) => n > had[i]);
    const after = worse ? before : behaviourOf(next.project, root.id);
    const differs = [...new Set([...before.keys(), ...after.keys()])].find((key) => before.get(key) !== after.get(key));
    if (!worse && differs === undefined) return noted(p, next);
    const loop = between(p, parentId!, new Set(blocks.map((b) => b.id)));
    refused ||= loop.length ? `${listed(loop)} ${loop.length === 1 ? 'reads' : 'read'} from the selected blocks and ${loop.length === 1 ? 'feeds' : 'feed'} them. Select ${loop.length === 1 ? 'it' : 'them'} too.`
      : worse ? 'The new block would lead the lines round in a circle, or against the data. Select the blocks on the way too.'
        : `The new block would change the order in which the program runs, at ${endText(p, differs!.replace('callers of ', ''))}. Select the blocks between them too, or change the set orders.`;
  }
  return refuse(refused);
}

/* ---------- Copies ---------- */

/** What is copied: blocks of the project as it was when they were copied, and the parent that gets them. */
export interface Copied { from: Project; ids: readonly string[]; parent?: string }

/**
 * Puts copies of blocks, with all inside them, into a parent or beside the root blocks. All IDs are new, and a name that is
 * taken gets a number. Lines among the copied blocks are kept. `gone` names what the copies do not have.
 */
export function pasteBlocks(p: Project, { from, ids, parent }: Copied, numbers: Numbers = NUMBERS): Result & { ids?: string[] } {
  if (parent !== undefined) {
    const outer = blockById(p, parent);
    if (!outer) return refuse(NO_BLOCK);
    if (outer.kind !== 'parent') return refuse(`Block ${outer.name} is a ${outer.kind} block. Only a parent block holds other blocks.`);
  }
  const given = ids.flatMap((x) => blockById(from, x) ?? []);
  const inner = new Set(given.flatMap((b) => [...withInside(from, b).keys()].slice(1)));
  const tops = given.filter((b) => !inner.has(b.id));
  if (!tops.length) return refuse('There is nothing to paste. Copy one or more blocks first.');
  const all = new Map(tops.flatMap((b) => [...withInside(from, b)]));

  // The types can have changed since the blocks were copied. The text of charts has names, so it gets the new ones.
  const renamed: Renamed[] = [];
  const lostNames: Renamed[] = [];
  for (const t of from.blockTypes ?? []) {
    const now = typeById(p, t.id);
    if (!now) { lostNames.push({ type: t.name, to: '?' }); continue; }
    if (now.name !== t.name) renamed.push({ type: t.name, to: now.name });
    for (const v of t.values ?? []) {
      const is = now.values?.find((x) => x.id === v.id);
      if (!is) lostNames.push({ type: t.name, value: v.name, to: '?' }); else if (is.name !== v.name) renamed.push({ type: t.name, value: v.name, to: is.name });
    }
  }
  const typed = (t: DataType | undefined) => !t || basic(t.base) || !!typeById(p, t.base);
  const valued = (text: string | undefined) => !text?.startsWith('ICD-') || !!p.blockTypes?.some((t) => t.values?.some((v) => v.id === text));
  const whole = (b: SoftwareBlock) => b.ports.every((x) => typed(x.type) && valued(x.initial) && typed(x.call?.returns) && (x.call?.parameters ?? []).every((a) => typed(a.type)))
    && (b.logic?.elements ?? []).every((e) => typed(e.type) && valued(e.start) && (e.value ?? []).every(valued))
    && renamedIn(b, lostNames) === b;
  if (![...all.values()].every(whole)) return refuse('A type, or a value of an enumeration, that the copied blocks use is not there any more. Copy them again.');

  const newId = blockIds(p, numbers);
  const map = new Map<string, string>();
  const give = (old: string, prefix: string) => { map.set(old, newId(prefix)); };
  for (const b of all.values()) {
    give(b.id, 'ICD-BLK-');
    const own = map.get(b.id)!;
    for (const x of b.ports) give(x.id, `${own}-P`);
    for (const e of b.logic?.elements ?? []) give(e.id, `${own}-E`);
    for (const s of b.chart?.states ?? []) { give(s.id, `${own}-S`); for (const a of [...(s.entry ?? []), ...(s.during ?? []), ...(s.exit ?? [])]) give(a.id, `${map.get(s.id)}-A`); }
    for (const t of b.chart?.transitions ?? []) give(t.id, `${own}-T`);
  }
  const to = (old: string) => map.get(old) ?? old;

  const gone: Gone[] = [];
  const names = new Map<string, string>();
  const orders = new Set((parent === undefined ? [] : childrenOf(p, parent)).flatMap((b) => b.order ?? []));
  const copies = [...all.values()].map((b): SoftwareBlock => {
    const top = tops.includes(b);
    const path = blockPath(from, b.id).join('.') || b.name;
    const lost = (what: 'block' | 'port' | 'line', text: string, id = b.id) => gone.push({ id, what, text });
    const ports = b.ports.map((x): BlockPort => {
      const out = { ...x, id: to(x.id) };
      // A root block has no neighbours: nothing comes into it by a line, and it calls nobody beside it.
      const alone = top && parent === undefined;
      if (out.from !== undefined) {
        if (map.has(out.from) && !(alone && x.direction === 'in')) out.from = to(out.from);
        else { lost('line', lineGone(from, x).text, x.id); delete out.from; delete out.delayed; delete out.rateChange; }
      }
      if (out.calls !== undefined) {
        if (map.has(out.calls) && !(alone && x.direction === 'out')) out.calls = to(out.calls);
        else { lost('line', lineGone(from, x).text, x.id); delete out.calls; }
      }
      if (out.passesOn !== undefined) out.passesOn = to(out.passesOn);
      if (out.call) out.call = { ...out.call, parameters: sorted(out.call.parameters.map((a) => ({ ...a, id: newId(`${out.id}-A`) }))) };
      if (out.icd) { lost('port', `The copy of port ${path}.${x.name} is not bound in the ICD.`, x.id); delete out.icd; }
      return out;
    });
    const next: SoftwareBlock = { ...renamedIn(b, renamed), id: to(b.id), ports: sorted(ports) };
    if (top) {
      if (parent === undefined) delete next.parent; else next.parent = parent;
      const beside = [...childrenOf(p, parent).map((x) => x.name), ...names.values()].map((x) => x.toLowerCase());
      next.name = freeName(b.name, (n) => beside.includes(n.toLowerCase()));
      names.set(b.id, next.name);
      if (next.order !== undefined && (parent === undefined || orders.has(next.order))) { lost('block', `The copy of ${path} has no set order.`); delete next.order; }
      if (parent === undefined) delete next.startStep;
      if (next.order !== undefined) orders.add(next.order);
    } else next.parent = to(b.parent!);
    if (next.lrus) { lost('block', `The copy of ${path} runs on no LRU.`); delete next.lrus; }
    if (next.lowLevel?.length) {
      lost('block', `The copy of ${path} does not own ${listed(next.lowLevel.map((r) => r.id))}. Each low-level requirement has one owner.`);
      delete next.lowLevel;
    }
    if (next.source && (next.source.path || next.source.symbol || next.source.target)) {
      lost('block', `The copy of ${path} has no source yet. One block is one piece of code.`);
      next.source = { form: next.source.form };
    }
    if (next.logic) next.logic = { ...next.logic, elements: sorted(next.logic.elements.map((e) => ({ ...e, id: to(e.id), ...(e.from && { from: Object.fromEntries(Object.entries(e.from).map(([k, v]) => [k, to(v)])) }) }))) };
    if (next.chart) {
      const actions = (list: ChartAction[] | undefined) => list && sorted(list.map((a) => ({ ...a, id: to(a.id), port: to(a.port) })));
      next.chart = {
        ...next.chart, ...(next.chart.start !== undefined && { start: to(next.chart.start) }),
        states: sorted(next.chart.states.map((s) => ({
          ...s, id: to(s.id), ...(s.outer !== undefined && { outer: to(s.outer) }), ...(s.start !== undefined && { start: to(s.start) }),
          ...(s.entry && { entry: actions(s.entry) }), ...(s.during && { during: actions(s.during) }), ...(s.exit && { exit: actions(s.exit) }),
        }))),
        transitions: sorted(next.chart.transitions.map((t) => ({ ...t, id: to(t.id), from: to(t.from), to: to(t.to), ...(t.units && { units: Object.fromEntries(Object.entries(t.units).map(([k, v]) => [to(k), v])) }) }))),
      };
    }
    return next;
  });
  // What goes from a copied block to one that is not copied.
  for (const b of blocksOf(from)) {
    if (all.has(b.id)) continue;
    for (const x of b.ports) if ((x.from !== undefined && map.has(x.from)) || (x.calls !== undefined && map.has(x.calls))) gone.push({ id: x.id, what: 'line', text: lineGone(from, x).text });
  }
  let project = withBlockList(p, [...blocksOf(p), ...copies]);

  // The places, inside the copies and beside them.
  const drawings = (from.blockPlaces ?? []).filter((d) => all.has(d.id)).map((d) => ({ id: to(d.id), at: Object.fromEntries(Object.entries(d.at).map(([k, v]) => [to(k), v]).sort(([a], [b]) => (a < b ? -1 : 1))) }));
  if (drawings.length) project = withPlaceList(project, [...(project.blockPlaces ?? []), ...drawings]);
  if (parent !== undefined) {
    const beside: Record<string, { x: number; y: number }> = {};
    const placed = tops.flatMap((b) => {
      const at = b.parent === undefined ? undefined : from.blockPlaces?.find((d) => d.id === b.parent)?.at[b.id];
      return at ? [{ b, at }] : [];
    });
    // Copies beside their originals go below all that has a place there, so that none lies on another.
    const there = Object.values(p.blockPlaces?.find((d) => d.id === parent)?.at ?? {}).map((at) => at.y);
    const down = placed.some(({ b }) => b.parent === parent) && there.length ? Math.max(...there) - Math.min(...placed.map(({ at }) => at.y)) + 160 : 0;
    for (const { b, at } of placed) beside[to(b.id)] = { x: at.x, y: at.y + down };
    const r = setPlaces(project, parent, beside);
    if (!('refused' in r)) project = r.project;
  }
  const made = tops.map((b) => to(b.id));
  return { project, id: made[0], ids: made, ...(gone.length && { gone }) };
}
