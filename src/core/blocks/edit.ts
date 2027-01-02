import { nameAdvice } from '../codeNames';
import { BASIC_TYPES } from '../model/types';
import type { BlockEnumValue, BlockKind, BlockPlaces, BlockPort, BlockSource, BlockType, BlockTypeMember, CallParameter, CallSignature, Chart, ChartAction, ChartTransition, DataType, Design, LogicElement, Project, SoftwareBlock } from '../model/types';
import { NUMBERS, type Numbers } from '../newNumbers';
import { alike } from '../stored/names';
import { blockIds, keepRemoved } from '../usedIds';
import { renameInChart, renameInText, type Renamed } from './chart/rename';
import { blockById, blockOfPort, blockPath, blocksOf, childrenOf, portById, portsInOrder } from './find';
import { holdsItself, typeById } from './types';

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

/** Names that generated code uses itself, so no block can have them (section 6). */
const OURS = new Set(['std', 'icd_blocks', 'types', 'calls', 'Block', 'In', 'Out', 'Inputs', 'Outputs', 'Parts', 'Signals', 'Last', 'Counters', 'Children']);

/** Why C++ does not take this name. Beside what is refused for the headers of the buses, whose names stay as they are: what belongs to the compiler. */
export const cppNameRefusal = (name: string): string | undefined =>
  nameAdvice(name) ?? (/^_[_A-Z]/.test(name) ? `${name} begins like the names of the compiler. Begin with a letter.` : undefined);

/** Why no block can have this name, whatever the other blocks are called. */
export function ownNameRefusal(name: string): string | undefined {
  return cppNameRefusal(name) ?? (OURS.has(name) ? `${name} is used by the generated code. Give the block another name.` : undefined);
}

function blockNameRefusal(p: Project, name: string, parent: string | undefined, self?: SoftwareBlock): string | undefined {
  const own = ownNameRefusal(name);
  if (own) return own;
  const twin = (parent === undefined ? childrenOf(p) : childrenOf(p, parent)).find((b) => b !== self && b.name.toLowerCase() === name.toLowerCase());
  return twin && `There is a block ${twin.name} in the same place already. Names that differ only in upper and lower case count as one. Give it another name.`;
}

export function portNameRefusal(block: SoftwareBlock, name: string, call: boolean, self?: BlockPort): string | undefined {
  const advice = cppNameRefusal(name);
  if (advice) return advice;
  if (call && (name === 'init' || name === 'step')) return `A call port cannot be named ${name}, as each block has a function of that name.`;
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
      if (port.calls !== undefined && cut(port.id, port.calls)) is = patch(is, { calls: undefined });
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
      return patch(x, { icd: undefined });
    });
    next = patch(next, { lrus: undefined, ports });
  }
  const project = replaced(withBlockList(p, cut.blocks), new Map([[moved, next]]));
  const placed = block.parent === undefined ? project : withoutPlaces(project, new Set(), (drawing, key) => drawing === block.parent && key === block.id);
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
function signature(p: Project, portId: string, call: CallSignature, ids: (prefix: string) => string, before: CallParameter[] = []): CallSignature | string {
  const names = new Set<string>();
  for (const a of call.parameters) {
    const why = cppNameRefusal(a.name) ?? typeRefusal(p, a.type);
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
  const why = portNameRefusal(block, name, !!call) ?? (type && typeRefusal(p, type));
  if (why) return refuse(why);
  const ids = blockIds(p, from);
  const id = ids(`${blockId}-P`);
  const signed = call && signature(p, id, call, ids);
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

type PortChange = { type?: DataType; call?: CallSignature; optional?: true | false; passesOn?: string; initial?: string };

export function setPort(p: Project, portId: string, change: PortChange, from: Numbers = NUMBERS): Result {
  const port = portById(p, portId);
  if (!port) return refuse(NO_PORT);
  const block = blockById(p, blockOfPort(portId)!)!;
  const is: Partial<BlockPort> = {};
  const call = 'call' in change ? !!change.call : !!port.call;
  if (call !== !!port.call) {
    if (hasLine(p, port)) return refuse(`Remove the lines of port ${port.name} before it becomes another kind of port.`);
    if (call && (port.type || port.initial !== undefined || port.optional || port.passesOn || port.icd)) return refuse(`Take away the data type, first value, "optional", "passes on" and ICD signal of port ${port.name} before it becomes a call port.`);
    if (call && usedInside(block, portId)) return refuse(`Block ${block.name} uses the value of port ${port.name} inside. Take that away before it becomes a call port.`);
    if (call && (port.name === 'init' || port.name === 'step')) return refuse(`A call port cannot be named ${port.name}. Rename it first.`);
  }
  if ('call' in change) {
    const signed = change.call && signature(p, portId, change.call, blockIds(p, from), port.call?.parameters);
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
  const why = portNameRefusal(block, name, !!port.call, port);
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
  const advice = cppNameRefusal(t.name);
  if (advice) return advice;
  if (t.name === 'std' || t.name === 'icd_blocks') return `${t.name} is used by the generated code. Give the type another name.`;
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
function usesOfType(p: Project, type: BlockType): string[] {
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
