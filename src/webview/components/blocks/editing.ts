import { joinPorts, moveBlock, removeBlock, removePort, setPlaces, type Gone, type Result } from '../../../core/blocks/edit';
import { blockById, blockOfPort, blockPath, blocksOf, childrenOf, portById, portsInOrder } from '../../../core/blocks/find';
import { disagreement, typeOfPort } from '../../../core/blocks/types';
import type { BlockPlaces, Project } from '../../../core/model/types';
import { draw, drawingOf } from './drawing';
import { typeWords } from './words';

/** What the screen does with the edits of core/blocks/edit.ts: the places of blocks, what can be joined and what is removed. */

type Places = BlockPlaces['at'];

const parentOf = (p: Project, id: string | undefined) => {
  const b = id === undefined ? undefined : blockById(p, id);
  return b?.kind === 'parent' ? b : undefined;
};
const drawnPlaces = (p: Project, parentId: string): Places => Object.fromEntries(drawingOf(p, parentId).boxes.map((b) => [b.id, { x: b.x, y: b.y }]));
const placed = (p: Project, parentId: string, places: Places): Project => {
  const r = setPlaces(p, parentId, places);
  return 'refused' in r ? p : r.project;
};

/**
 * The first edit inside a parent stores the places of all its blocks, as they are drawn (section 4 of the design page).
 * So a new block does not move the others.
 */
export function withPlaces(p: Project, parentId: string | undefined): Project {
  const parent = parentOf(p, parentId);
  if (!parent || !childrenOf(p, parent.id).length) return p;
  const stored = p.blockPlaces?.find((x) => x.id === parent.id)?.at ?? {};
  const missing = Object.entries(drawnPlaces(p, parent.id)).filter(([id]) => !stored[id]);
  return missing.length ? placed(p, parent.id, Object.fromEntries(missing)) : p;
}

/** The places of the blocks of a parent after these were moved. */
export function movedPlaces(p: Project, parentId: string, ids: readonly string[], dx: number, dy: number): Places {
  const all = drawnPlaces(p, parentId);
  for (const id of ids) if (all[id]) all[id] = { x: all[id].x + dx, y: all[id].y + dy };
  return all;
}
export const moved = (p: Project, parentId: string, ids: readonly string[], dx: number, dy: number): Project => placed(p, parentId, movedPlaces(p, parentId, ids, dx, dy));

/** All blocks of a parent where the arrangement puts them, or only these, the others staying where they are. */
export function arranged(p: Project, parentId: string, only?: readonly string[]): Project {
  const now = drawnPlaces(p, parentId);
  const fixed = Object.fromEntries(Object.entries(now).filter(([id]) => only && !only.includes(id)));
  const others = (p.blockPlaces ?? []).filter((x) => x.id !== parentId);
  const free: Project = { ...p, blockPlaces: Object.keys(fixed).length ? [...others, { id: parentId, at: fixed }] : others };
  const found = Object.fromEntries(draw(free, parentId).boxes.filter((b) => !only || only.includes(b.id)).map((b) => [b.id, { x: b.x, y: b.y }]));
  return placed(p, parentId, { ...now, ...found });
}

/* ---------- Removal ---------- */

export interface Removal {
  /** The question, the word on the button, and what is said when it is done. */
  title: string;
  button: string;
  said: string;
  edit: (p: Project) => Result;
  /** What goes with it, to show before. */
  gone: Gone[];
  /** The IDs of the blocks that are removed, if any, to say what requirements lose. */
  blocks?: string[];
  /** The same for another version of the project. Undefined: nothing of it is there any more. */
  again: (p: Project) => Removal | undefined;
}

const chain = (p: Project, edits: ((p: Project) => Result)[]): Result => {
  let now = p;
  const gone: Gone[] = [];
  for (const edit of edits) {
    const r = edit(now);
    if ('refused' in r) continue;
    now = r.project;
    gone.push(...(r.gone ?? []).filter((g) => !gone.some((x) => x.id === g.id && x.what === g.what)));
  }
  return { project: now, gone };
};

/** What would be removed for these IDs: blocks, or else one port or one line. */
export function removalOf(p: Project, ids: readonly string[]): Removal | undefined {
  const blocks = ids.flatMap((id) => blockById(p, id) ?? []);
  const edit = blocks.length
    // A block inside one that is removed has gone with it, and is skipped.
    ? (q: Project) => chain(q, blocks.map((b) => (r: Project) => removeBlock(r, b.id)))
    : portById(p, ids[0]) ? (q: Project) => removePort(q, ids[0]) : undefined;
  if (!edit) return undefined;
  const r = edit(p);
  const what = blocks.length > 1 ? `${blocks.length} blocks` : blocks.length ? `block ${blocks[0].name}` : `port ${portById(p, ids[0])!.name}`;
  return { title: `Remove ${what}?`, button: 'Remove', said: `Removed ${what}`, edit, gone: 'refused' in r ? [] : r.gone ?? [], blocks: blocks.map((b) => b.id), again: (q) => removalOf(q, ids) };
}

/** A block out of its parent, into the one around that. Its lines go, as they join neighbours. */
export function takenOut(p: Project, id: string): Removal | { refused: string } {
  const block = blockById(p, id);
  const parent = parentOf(p, block?.parent);
  const to = parentOf(p, parent?.parent)?.id;
  if (!block || !parent || to === undefined) return { refused: 'That block is not inside two parents any more.' };
  // The places around it are stored too, so that it does not move the others there.
  const edit = (q: Project) => moveBlock(withPlaces(q, to), id, to);
  const r = edit(p);
  if ('refused' in r) return r;
  return {
    title: `Take block ${block.name} out of ${parent.name}?`, button: 'Take out', said: `Took block ${block.name} out of ${parent.name}`, edit, gone: r.gone ?? [], blocks: [],
    again: (q) => { const now = takenOut(q, id); return 'refused' in now ? undefined : now; },
  };
}

/* ---------- Where a block can go ---------- */

/** Each place that this block can move to: the parents that are not it or inside it, and beside the root blocks. */
export function destinations(p: Project, blockId: string): { id: string; text: string }[] {
  const block = blockById(p, blockId);
  if (!block) return [];
  const inside = new Set([blockId]);
  for (const id of inside) for (const b of childrenOf(p, id)) inside.add(b.id);
  return [
    ...(block.parent === undefined ? [] : [{ id: '', text: 'Root blocks: a program of its own' }]),
    ...blocksOf(p).filter((b) => b.kind === 'parent' && !inside.has(b.id) && b.id !== block.parent)
      .map((b) => ({ id: b.id, text: blockPath(p, b.id).join(' › ') || b.name }))
      .sort((a, b) => a.text.localeCompare(b.text)),
  ];
}

/* ---------- Lines ---------- */

const endOf = (p: Project, id: string) => `${blockById(p, blockOfPort(id)!)!.name}.${portById(p, id)!.name}`;

/** The two ends of a line, whichever was taken first: from the one that makes the value, or that calls. */
export function ends(p: Project, parentId: string, a: string, b: string): [string, string] {
  const port = portById(p, a);
  const inside = blockOfPort(a) !== parentId;
  // A line ends at an in port of a block inside, or at an out port of the parent.
  const isEnd = !!port && (port.direction === 'in') === inside;
  return isEnd ? [b, a] : [a, b];
}

/** The ports from which a line can start in this parent. */
export function starts(p: Project, parentId: string): { id: string; text: string }[] {
  const parent = blockById(p, parentId);
  if (!parent) return [];
  return [
    ...portsInOrder(parent).filter((x) => x.direction === 'in'),
    ...childrenOf(p, parentId).flatMap((b) => portsInOrder(b).filter((x) => x.direction === 'out')),
  ].map((x) => ({ id: x.id, text: endOf(p, x.id) }));
}

export interface Candidate {
  id: string;
  /** "monitor.value". */
  text: string;
  type: string;
  /** Why it does not fit. */
  why?: string;
  /** How it can be joined all the same. */
  anyway?: { label: string; delayed?: boolean };
}

/** Each port at which a line from this one could end, and whether it fits. `only`: this one port. */
export function candidates(p: Project, parentId: string, from: string, only?: string): Candidate[] {
  const parent = blockById(p, parentId);
  if (!parent || !portById(p, from)) return [];
  const targets = [
    ...childrenOf(p, parentId).flatMap((b) => portsInOrder(b).filter((x) => x.direction === 'in')),
    ...portsInOrder(parent).filter((x) => x.direction === 'out' || (x.call && portById(p, from)!.call)),
  ].filter((x) => x.id !== from && (only === undefined || x.id === only));
  return targets.map((to): Candidate => {
    const base = { id: to.id, text: endOf(p, to.id), type: to.call ? 'function call' : typeWords(p, typeOfPort(p, to)) };
    const r = joinPorts(p, from, to.id);
    if ('refused' in r) {
      const late = joinPorts(p, from, to.id, { delayed: true });
      return { ...base, why: r.refused, ...('refused' in late ? {} : { anyway: { label: 'Join with a delay', delayed: true } }) };
    }
    if (r.project === p) return { ...base, why: 'These two are joined already.' };
    const wrong = disagreement(r.project, portById(p, from)!.call ? from : to.id);
    // Without a type on one side it is not known that they differ.
    if (wrong && !wrong.includes('cannot be checked')) return { ...base, why: wrong, anyway: { label: 'Join all the same' } };
    return base;
  });
}


