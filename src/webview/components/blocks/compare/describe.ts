import { blockById, blockOfPort, blocksOf, childrenOf, linesOf, portById } from '../../../../core/blocks/find';
import { blocksWrongTogether, deed, ended, errorsApart, executionChanges, inQuotes, naming, orderOfTheOther, runs, turned } from '../../../../core/blocks/merged';
import { rateOf, resolvedOrder } from '../../../../core/blocks/order';
import { isSoftware } from '../../../../core/blocks/words';
import { inWords } from '../../../../core/changeWords';
import { conflictId, diff, same, valueAt, type Conflict } from '../../../../core/diff';
import { labelled, textOf } from '../../../../core/fieldWords';
import { designOfStored, kept } from '../../../../core/stored/records';
import type { Project, SoftwareBlock } from '../../../../core/model/types';
import { shownTogether } from '../../../../core/together';
import { faceWith } from '../../logic/drawing';
import { endName } from '../words';
import { kindInside, linesInside } from './inside';
import { changedParents, marksIn, TOP } from './versions';

/**
 * What two versions of the blocks differ in, and what each answer to a question does, in words (issue 463). No React. What
 * a merge does comes from the rules of blocks/merged.ts and from nothing here.
 */

const blockId = (id: string) => /^ICD-BLK-\d+/.exec(id)?.[0];
const name = (versions: Project[], id: string) => versions.map((p) => blockById(p, id)?.name).find(Boolean) ?? 'a block that is gone';
/** A port at the end of a line, in the first version that has it. */
const end = (versions: Project[], id: string) => endName(versions.find((p) => portById(p, id)) ?? versions[0], id);
const small = (text: string) => (/^\p{Lu}\p{Ll}/u.test(text) ? text[0].toLowerCase() + text.slice(1) : text);
export const sentence = (texts: string[]) => ended(texts.join('; '));
/** The same inside brackets, where no full stop stands. */
const within = (texts: string[]) => texts.join('; ');

/** IDs in a text as names: those of blocks and types, and what they name of the ICD, such as the LRUs that run a program. */
function namesOf(versions: Project[]): (text: string) => string {
  const software = naming(...versions);
  let others: ((text: string) => string) | undefined;
  return (text) => {
    const out = software(text);
    if (!/ICD-[A-Z]+-/.test(out)) return out;
    // A baseline can name an LRU or a signal that the project does not have any more.
    return (others ??= inWords(versions.map((p) => designOfStored(kept(p)))))(out).replace(/ICD-(DEV|SIG)-\d+/g, (_, kind) => (kind === 'DEV' ? 'an LRU that is gone' : 'a signal that is gone'));
  };
}

/** "Blocks in exec", or "Programs" for the top. */
export const parentName = (versions: Project[], parent: string) => (parent === TOP ? 'Programs' : `${kindInside(versions, parent) ? 'Inside' : 'Blocks in'} ${name(versions, parent)}`);

/** Changes of one record as what was done to it, in names. `paths`: only those that touch one of these. */
function deeds(from: Project, to: Project, collection: string, id: string, paths: string[][] | undefined, say: (text: string) => string, keep: (path: string[]) => boolean = () => true): string[] {
  const of = (p: Project) => (p[collection as 'blocks'] as { id: string }[] | undefined)?.find((x) => x.id === id);
  const [a, b] = [of(from), of(to)];
  if (a === b) return [];
  const touches = (x: string[], y: string[]) => x.slice(0, Math.min(x.length, y.length)).every((s, i) => s === y[i]);
  return diff(a, b, [collection, id]).filter((c) => keep(c.path) && (!paths || paths.some((p) => touches(c.path, p)))).map((c) => say(deed(c)));
}

export interface Difference {
  /** Only this one has it: a port and the line to it are one item in the diagram, and two things that differ. */
  key: string;
  /** What is chosen in the diagram: a block, a port or the port that a line feeds. */
  item: string;
  parent: string;
  text: string;
}

const drawnInside = (path: string[]) => path[0] === 'blocks' && (path[2] === 'chart' || path[2] === 'logic');

/** A state, transition, element, port or line inside a chart or a logic block, as a person calls it. */
function insideName(versions: Project[], say: (text: string) => string, block: string, key: string): string {
  const line = key.startsWith('line ');
  const id = line ? key.slice(5) : key;
  const b = versions.map((p) => blockById(p, block)).find((x) => x && (x.chart?.states.some((s) => s.id === id) || x.chart?.transitions.some((t) => t.id === id) || x.logic?.elements.some((e) => e.id === id)));
  if (line) {
    const port = versions.map((p) => portById(p, id)).find(Boolean);
    return port ? `Line to ${port.name}` : `Line to ${say(id.replace(/\.\d+$/, ''))}`;
  }
  if (b?.chart?.states.some((s) => s.id === id)) return `State ${say(id)}`;
  if (b?.chart) return `Transition ${say(id)}`;
  return b ? `Element ${say(id)}` : `Port ${say(id)}`;
}

/** All that differs between two versions, for the list beside the diagram. */
export function differences(before: Project, after: Project): Difference[] {
  const versions = [after, before];
  const say = namesOf([after, before]);
  const out: Difference[] = [];
  for (const parent of changedParents([before, after])) {
    const inside = kindInside(versions, parent);
    for (const [key, mark] of marksIn(before, after, parent)) {
      if (inside) {
        const id = key.replace(/^line /, '');
        const done = mark.word === 'changed' && !key.startsWith('line ') ? deeds(before, after, 'blocks', parent, undefined, say, (path) => path.includes(id)) : [];
        out.push({ key: `${parent} ${key}`, item: id, parent, text: `${insideName(versions, say, parent, key)}: ${mark.word}${done.length ? ` (${within(done)})` : ''}.` });
        continue;
      }
      const line = key.startsWith('line ');
      const id = line ? key.slice(5) : key;
      const what = line ? `Line to ${end(versions, id)}` : blockOfPort(id) ? `Port ${end(versions, id)}` : `Block ${name(versions, id)}`;
      const block = !line && !blockOfPort(id);
      // What is drawn inside a chart or a logic block is said one by one, in its own diagram.
      const more = block && mark.word === 'changed' ? deeds(before, after, 'blocks', id, undefined, say, (path) => !drawnInside(path)) : [];
      out.push({ key: `${parent} ${key}`, item: id, parent, text: `${what}: ${mark.word}${more.length ? ` (${within(more)})` : ''}.` });
    }
  }
  for (const id of new Set([...(before.blockTypes ?? []), ...(after.blockTypes ?? [])].map((x) => x.id))) {
    const done = deeds(before, after, 'blockTypes', id, undefined, say);
    if (done.length) out.push({ key: `type ${id}`, item: id, parent: TOP, text: `Type: ${sentence(done)}` });
  }
  return out;
}

export interface Question {
  /** Stays as long as the same thing is asked: an answer holds only for what was read. */
  key: string;
  /** For `resolve`. */
  id: string;
  title: string;
  /** What each person did. */
  mine: string[];
  theirs: string[];
  /** Blocks that it is about, in any version. */
  blocks: string[];
  /** The values that it is about. */
  paths: string[][];
  /** Where it is shown. */
  parent: string;
  item: string;
}

export const questionKey = (c: Conflict) => JSON.stringify([c.path, c.base, c.local, c.disk, c.also]);

const parts = (c: Conflict) => [c, ...(c.also ?? [])];

/** What a path is about: a block, a type, a part of one, or a requirement, which has the ID of its own tool. `all`: all of it, and not one field. */
function partAt(path: string[]): { owner: string; all: boolean } {
  const at = path.reduce((last, x, i) => (x.startsWith('ICD-') ? i : last), -1);
  if (path[0] === 'blocks' && (path[2] === 'lowLevel' || path[2] === 'highLevel') && path[3] !== undefined) return { owner: `requirement ${path[3]} of ${path[1]}`, all: path.length === 4 };
  return { owner: path[at] ?? path[1], all: at === path.length - 1 };
}

function titleOf(c: Conflict, say: (text: string) => string): string {
  const [collection] = c.path;
  const { owner, all } = partAt(c.path);
  // All of a block, a type, or a part of one.
  if (all) return c.local === undefined || c.disk === undefined ? `Keep ${say(owner)}, or remove it?` : `${say(owner)}: which version?`;
  const field = c.path.at(-1)!;
  if (collection === 'blocks' && ['from', 'delayed', 'rateChange'].includes(field)) return `${say(owner)}: which line?`;
  if (collection === 'blocks' && field === 'lrus') return `Which LRUs run ${say(owner)}?`;
  return `${say(owner)}: which ${fieldOf(c.path)}?`;
}

/** What the last field of a path is called within a sentence. The way to it is said by the name of the part that has it. */
function fieldOf(path: string[]): string {
  if (path.includes('from') && path.includes('logic')) return 'line';
  return small(labelled(path).label.split(' › ').at(-1)! || 'version');
}

/**
 * What the value that is asked about is with this answer. Every answer begins with it, so that none says nothing. `side` is
 * whose version it is.
 */
function valueSaid(merged: Project, path: string[], side: 'local' | 'disk'): string {
  const { owner, all } = partAt(path);
  const v = valueAt({ blocks: merged.blocks, blockTypes: merged.blockTypes }, path);
  if (all) return v === undefined ? `${owner} is not there.` : `${owner} is there, ${side === 'local' ? 'as you have it' : 'as it is stored'}.`;
  const label = fieldOf(path);
  const field = path.at(-1)!;
  if (field === 'parent') return v === undefined ? `${owner} is a root block.` : `${owner} is inside ${String(v)}.`;
  if (field === 'lrus') return `${owner} runs on ${Array.isArray(v) && v.length ? v.join(', ') : 'no LRU'}.`;
  if (v === undefined) return `${owner} has no ${label}.`;
  if (v === true) return `${owner}: ${label}.`;
  const { word } = labelled(path);
  const time = field === 'time' ? (v as { value: number; unit: string }) : undefined;
  return ended(`The ${label} of ${owner} is ${time ? `${time.value} ${time.unit}` : inQuotes(field, v) ? `"${String(v)}"` : textOf(word, v, field).split('\n').map((x) => x.trim()).join(', ')}`);
}

/** Where a question is about what is drawn inside a chart or a logic block: that block, and the thing in it. */
function insideOf(versions: Project[], c: Conflict): { parent: string; item: string } | undefined {
  const [collection, block, part, list, id, field, at] = c.path;
  if (collection !== 'blocks') return undefined;
  // So is the line to an out port of a parent.
  if (part === 'ports' && ['from', 'delayed', 'rateChange'].includes(id) && versions.some((p) => linesOf(p, block).some((l) => l.id === list))) return { parent: block, item: list };
  if (!kindInside(versions, block)) return undefined;
  if (part === 'chart') return { parent: block, item: id ?? '' };
  if (part === 'logic') return list === 'elements' && id ? { parent: block, item: field === 'from' && at ? `${id}.${at}` : id } : { parent: block, item: '' };
  // The line to an out port of a logic block is drawn inside it.
  const out = part === 'ports' && id === 'from' && kindInside(versions, block) === 'logic' && versions.some((p) => portById(p, list)?.direction === 'out');
  return out ? { parent: block, item: list } : undefined;
}

/** The first block that uses a type, by itself or through another type. */
function userOf(versions: Project[], type: string): string | undefined {
  const types = new Set([type]);
  const uses = (x: unknown) => (JSON.stringify(x).match(/ICD-BTY-\d+/g) ?? []).some((id) => types.has(id));
  const all = versions.flatMap((p) => p.blockTypes ?? []);
  for (let had = 0; had !== types.size;) { had = types.size; for (const t of all) if (uses(t.members ?? [])) types.add(t.id); }
  return versions.flatMap((p) => blocksOf(p)).find(uses)?.id;
}

/** Each question about the blocks, in the order of the blocks. */
export function questionsOf(base: Project, mine: Project, theirs: Project, conflicts: Conflict[]): Question[] {
  const versions = [mine, theirs, base];
  const say = namesOf(versions);
  const out = conflicts.filter(isSoftware).map((c): Question => {
    const records = [...new Map(parts(c).map((x) => [`${x.path[0]}/${x.path[1]}`, x.path])).values()];
    const done = (to: Project) => {
      const all = records.flatMap(([collection, id]) => deeds(base, to, collection, id, parts(c).map((x) => x.path), say));
      return all.length ? all : ['left it as it was'];
    };
    const ids = parts(c).flatMap((x) => x.path.slice(1)).filter((x) => x.startsWith('ICD-'));
    const owners = [...new Set(ids.map(blockId).filter((x): x is string => !!x))];
    const port = ids.find((x) => blockOfPort(x));
    // A type is shown at the first block that uses it.
    const user = owners[0] ?? userOf(versions, c.path[1]);
    // A line is shown where it lies, also when the block stands in another parent in a version without it.
    const has = port && c.path.at(-1) !== port ? versions.find((p) => portById(p, port)?.from !== undefined) : undefined;
    const held = user === undefined ? undefined : [...(has ? [has] : []), ...versions].map((p) => blockById(p, user)).find(Boolean);
    const inside = insideOf(versions, c);
    return { key: questionKey(c), id: conflictId(c), title: titleOf(c, say), mine: done(mine), theirs: done(theirs), blocks: owners.length ? owners : user ? [user] : [], paths: parts(c).map((x) => x.path), parent: inside?.parent ?? held?.parent ?? TOP, item: inside?.item ?? port ?? user ?? c.path[1] };
  });
  const place = (q: Question) => {
    const p = versions.find((x) => blockById(x, q.blocks[0] ?? '')) ?? mine;
    const at = q.parent === TOP || q.parent === q.blocks[0] ? -1 : resolvedOrder(p, q.parent).order.indexOf(q.blocks[0]);
    return [q.parent === TOP ? '' : name(versions, q.parent), String(at + 1).padStart(6, '0'), q.item].join('\n');
  };
  return out.map((q) => [place(q), q] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, q]) => q);
}

const requirements = (b: SoftwareBlock | undefined) => [...(b?.lowLevel ?? []), ...(b?.highLevel ?? [])].map((r) => r.id);
/** More blocks than this are not all said in an order. */
const ALL_NAMED = 8;

/** What is so with one answer: what is asked about, its lines, rate and requirements. */
function soWith(merged: Project, side: 'local' | 'disk', q: Question, { base, mine, theirs }: Record<'base' | 'mine' | 'theirs', Project>): string[] {
  const versions = [merged, mine, theirs, base];
  const out: string[] = [];
  const about = new Set(q.blocks);
  const ports = new Set<string>();
  /** Two people can each have added something with one name. Then the name alone does not say which it is. */
  const from = (id: string, text: string) => {
    const has = (p: Project) => JSON.stringify(blockById(p, blockId(id) ?? '') ?? '').includes(`"id":"${id}"`);
    return has(base) ? text : `${text}, ${has(mine) ? 'which you added' : 'which the other person added'}`;
  };
  // A line is said with all that belongs to it, below. A block that is gone too.
  const line = (path: string[]) => path[0] === 'blocks' && (path[2] === 'ports' && ['from', 'delayed', 'rateChange'].includes(path[4]) || path[2] === 'logic' && path[5] === 'from');
  for (const path of q.paths) if (!line(path) && !(path.length === 2 && path[0] === 'blocks' && !blockById(merged, path[1]))) out.push(valueSaid(merged, path, side));

  const asksLine = q.paths.some(line);
  if (kindInside(versions, q.parent)) {
    if (asksLine) {
      const b = blockById(merged, q.parent);
      const source = b?.logic?.elements.find((e) => `${e.id}.` === q.item.replace(/\d+$/, ''))?.from?.[/\d+$/.exec(q.item)?.[0] ?? ''] ?? b?.ports.find((x) => x.id === q.item)?.from;
      out.push(source === undefined ? 'There is no line.' : `The line comes from ${from(source, source)}.`);
    } else if (q.paths.some((x) => x[2] === 'logic') && blockById(merged, q.parent)?.logic?.elements.some((e) => e.id === q.item)) out.push(`${q.item} does: ${faceWith(merged, q.parent, q.item)}.`);
  } else if (blockOfPort(q.item)) ports.add(q.item);
  for (const id of about) {
    const own = new Set(versions.flatMap((p) => blockById(p, id)?.ports.map((x) => x.id) ?? []));
    if (q.paths.some((x) => x.length === 2)) for (const port of own) ports.add(port);
    // What a block fed is said at the ports that it fed.
    for (const p of versions) for (const b of blocksOf(p)) for (const x of b.ports) if (x.from !== undefined && own.has(x.from) && (!blockOfPort(q.item) || x.from === q.item)) ports.add(x.id);
  }
  for (const id of ports) {
    const held = portById(merged, id);
    // What lies inside a logic block is said there.
    if (held && blockById(merged, blockOfPort(id)!)?.kind === 'logic' && held.direction === 'out') continue;
    if (!held) { if (versions.some((p) => portById(p, id)?.from !== undefined)) out.push(`${end(versions, id)} is gone, with its line.`); continue; }
    if (held.from === undefined) { if (held.direction === 'in' && !held.call) out.push(`${end([merged], id)} has no line.`); continue; }
    out.push(`${end([merged], id)} is fed by ${from(held.from, end(versions, held.from))}.`);
    // By themselves, so that what both answers have is not said at all.
    out.push(held.delayed ? `${end([merged], id)} reads the value of the last step.` : `${end([merged], id)} reads the value of this step.`, held.rateChange ? `The line to ${end([merged], id)} is a rate change.` : `The line to ${end([merged], id)} is no rate change.`);
  }
  for (const id of about) {
    const b = blockById(merged, id);
    if (!b) {
      const gone = [...new Set(versions.flatMap((p) => requirements(blockById(p, id))))];
      out.push(`${name(versions, id)} is removed${gone.length ? `, and its requirements ${gone.join(', ')} with it` : ''}.`);
      continue;
    }
    const rate = rateOf(merged, id);
    if (b.parent !== undefined) out.push(`${b.name} runs at ${rate === undefined ? 'no rate' : `${rate} Hz`}${b.startStep && b.startStep > 1 ? `, from step ${b.startStep}` : ''}.`);
    const need = requirements(b);
    if (need.length) out.push(`Requirements of ${b.name}: ${need.join(', ')}.`);
  }
  // Against the version that both began with. Order and lines are said by themselves.
  for (const x of executionChanges(base, merged)) if ((x.what === 'initial value' || x.what === 'transition order' || x.what === 'call') && x.blocks.some((id) => about.has(id))) out.push(x.text);
  return out;
}

/** The order of each parent that runs its blocks in another order with the other answer. */
function orderWith(merged: Project, other: Project): string[] {
  return [...new Set(blocksOf(merged).flatMap((b) => b.parent ?? []))].filter((id) => blockById(merged, id) && blockById(other, id)).flatMap((parent) => {
    const [order, others] = [merged, other].map((p) => resolvedOrder(p, parent).order);
    if (same(order, others)) return [];
    const called = name([merged], parent);
    if (order.length <= ALL_NAMED) return [`Order in ${called}: ${order.map((id, i) => `${i + 1} ${name([merged], id)}`).join(', ')}.`];
    const [there, here] = [new Set(others), new Set(order)];
    const pairs = turned(others.filter((id) => here.has(id)), order.filter((id) => there.has(id)));
    return pairs.length ? [`Order in ${called}: ${runs(pairs).replaceAll(' now runs', ' runs')}.`] : [];
  });
}

export interface Answer {
  /** What becomes wrong by it, and not by the other answer. */
  wrong: string[];
  /** What else is so, and not with the other answer. */
  so: string[];
}
export interface Consequences { local: Answer; disk: Answer; /** What does not fit together, whichever is kept. */ both: string[] }

/** What each of the two answers does, without what both do. With `choices` for the other questions: one that is open counts as the stored one. */
export function effects(base: Project, mine: Project, theirs: Project, q: Question, choices: Record<string, 'local' | 'disk'>): Consequences {
  const versions = { base, mine, theirs };
  const say = namesOf([mine, theirs, base]);
  const [a, b] = (['local', 'disk'] as const).map((side) => shownTogether(base, mine, theirs, { ...choices, [q.id]: side }).merged);
  const [x, y] = [a, b].map((p) => new Map(blocksWrongTogether(mine, theirs, p).map((w) => [w.key, w.text])));
  const apart = errorsApart(a, b);
  const wrong = (i: 0 | 1, own: Map<string, string>, other: Map<string, string>) => {
    // What the merge says of it also names who did what.
    const keys = new Set([...apart[i].map((w) => w.key), ...[...own.keys()].filter((k) => k.startsWith('order/') && !other.has(k))]);
    return [...keys].map((k) => own.get(k) ?? apart[i].find((w) => w.key === k)!.text);
  };
  const [l, d] = [[...soWith(a, 'local', q, versions), ...orderWith(a, b)], [...soWith(b, 'disk', q, versions), ...orderWith(b, a)]].map((xs) => [...new Set(xs.map(say))]);
  const only = (own: string[], other: string[], else_: string) => { const out = own.filter((t) => !other.includes(t)); return out.length ? out : [else_]; };
  const [wrongA, wrongB] = [wrong(0, x, y), wrong(1, y, x)];
  return {
    local: { wrong: wrongA, so: only(l, d, 'It is as you have it.') },
    disk: { wrong: wrongB, so: only(d, l, 'It is as it is stored.') },
    both: [...x].filter(([k]) => y.has(k)).map(([, text]) => text).filter((t) => !wrongA.includes(t) && !wrongB.includes(t)),
  };
}

export interface Result {
  merged: Project;
  /** How the program runs, against what is stored now. */
  runs: string[];
  /** What does not fit together, and every other error that the stored version does not have. */
  wrong: string[];
}

export function resultOf(base: Project, mine: Project, theirs: Project, choices: Record<string, 'local' | 'disk'>): Result {
  const merged = shownTogether(base, mine, theirs, choices).merged;
  const together = blocksWrongTogether(mine, theirs, merged);
  return {
    merged,
    runs: [...new Set([...orderOfTheOther(mine, theirs, merged), ...executionChanges(theirs, merged).map((x) => x.text)])],
    wrong: [...together, ...errorsApart(merged, theirs)[0].filter((x) => !together.some((y) => y.key === x.key))].map((x) => x.text),
  };
}

/** Where a question waits in this parent: by block, port, and "line " and the line. */
export function asking(versions: Project[], open: Question[], parent: string): Set<string> {
  const out = new Set<string>();
  const lines = new Set(versions.flatMap((p) => (parent === TOP ? [] : linesOf(p, parent).map((l) => l.id))));
  const blocks = new Set(versions.flatMap((p) => childrenOf(p, parent === TOP ? undefined : parent).map((b) => b.id)));
  for (const q of open.filter((x) => x.parent === parent)) {
    if (kindInside(versions, parent)) out.add(versions.some((p) => linesInside(p, parent).has(q.item)) ? `line ${q.item}` : q.item);
    else if (lines.has(q.item)) out.add(`line ${q.item}`);
    else if (blocks.has(q.item) || blockOfPort(q.item) === parent) out.add(q.item);
    else for (const b of q.blocks) out.add(b);
  }
  return out;
}
