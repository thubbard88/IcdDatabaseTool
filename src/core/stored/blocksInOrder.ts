import type { BlockPlaces, BlockSettings, BlockType, Chart, Design, Project, SoftwareBlock } from '../model/types';

/**
 * Every list of a software model is kept by ID, and its place in the list says nothing. An edit keeps it so. A merge puts
 * what came at the place of the one before it, and Git puts lines where it likes, so what comes from there passes through here.
 * IDs go by the codes of their characters, so that it is the same on every computer.
 */

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** The very same list when it is in order already, as nearly every one is. */
function sorted<T extends { id: string }>(xs: T[], of: (x: T) => T = (x) => x): T[] {
  const next = xs.map(of);
  const inOrder = next.every((x, i) => i === 0 || byId(next[i - 1], x) <= 0);
  return inOrder && next.every((x, i) => x === xs[i]) ? xs : inOrder ? next : next.sort(byId);
}
/** The same object with these values, and itself where they are the ones it has. */
function having<T extends object>(x: T, values: Partial<T>): T {
  const changed = (Object.keys(values) as (keyof T)[]).filter((k) => values[k] !== x[k]);
  return changed.length ? { ...x, ...Object.fromEntries(changed.map((k) => [k, values[k]])) } : x;
}
const some = <T extends { id: string }>(xs: T[] | undefined, of?: (x: T) => T) => xs && sorted(xs, of);

const chartInOrder = (c: Chart): Chart => having(c, {
  states: sorted(c.states, (s) => having(s, { entry: some(s.entry), during: some(s.during), exit: some(s.exit) })), transitions: sorted(c.transitions),
});
const blockInOrder = (b: SoftwareBlock): SoftwareBlock => having(b, {
  ports: sorted(b.ports, (x) => having(x, { icd: some(x.icd), call: x.call && having(x.call, { parameters: sorted(x.call.parameters) }) })),
  chart: b.chart && chartInOrder(b.chart), logic: b.logic && having(b.logic, { elements: sorted(b.logic.elements) }),
  lowLevel: some(b.lowLevel), highLevel: some(b.highLevel),
  lrus: b.lrus && (b.lrus.every((x, i) => i === 0 || b.lrus![i - 1] <= x) ? b.lrus : [...b.lrus].sort((x, y) => (x < y ? -1 : 1))),
});
const typeInOrder = (t: BlockType): BlockType => having(t, { members: some(t.members), values: some(t.values) });
/** One without any place in it says nothing. */
const placesInOrder = (xs: BlockPlaces[]): BlockPlaces[] => { const held = xs.filter((x) => Object.keys(x.at).length); return sorted(held.length === xs.length ? xs : held); };

type Held = Partial<Pick<Design, 'blocks' | 'blockTypes'> & Pick<Project, 'blockPlaces' | 'blockSettings'>>;
/** Settings that say nothing. */
const isNone = (x: BlockSettings | undefined) => !!x && !Object.values(x).some((v) => v !== undefined);
/** Without a list that is empty: such a design has none. */
function inOrder<T extends Held>(d: T): T {
  if (!d.blocks && !d.blockTypes && !d.blockPlaces && !isNone(d.blockSettings)) return d;
  const next = having<Held>(d, { blocks: some(d.blocks, blockInOrder), blockTypes: some(d.blockTypes, typeInOrder), blockPlaces: d.blockPlaces && placesInOrder(d.blockPlaces) });
  const empty: string[] = (['blocks', 'blockTypes', 'blockPlaces'] as const).filter((k) => next[k]?.length === 0);
  if (isNone(next.blockSettings)) empty.push('blockSettings');
  return (empty.length ? Object.fromEntries(Object.entries(next).filter(([k]) => !empty.includes(k))) : next) as T;
}
/** A project, or a design, with its software in order. The very same object when it is. Releases and commits are never touched. */
export function blocksInOrder<T extends Held & { committed?: Held }>(p: T): T {
  const next = inOrder(p);
  const committed = next.committed && inOrder(next.committed);
  return committed === next.committed ? next : { ...next, committed };
}
