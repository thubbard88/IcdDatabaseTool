import { blockById, blockOfPort, blocksOf, childrenOf, linesOf, portById } from '../../../../core/blocks/find';
import { blocksWrongTogether, deed, executionChanges, naming, orderOfTheOther } from '../../../../core/blocks/merged';
import { rateOf, resolvedOrder } from '../../../../core/blocks/order';
import { isSoftware } from '../../../../core/blocks/words';
import { conflictId, diff, same, type Conflict } from '../../../../core/diff';
import { labelled } from '../../../../core/fieldWords';
import type { Project, SoftwareBlock } from '../../../../core/model/types';
import { shownTogether } from '../../../../core/together';
import { endName } from '../words';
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
/** What a person typed can end in a full stop of its own. */
export const sentence = (texts: string[]) => `${texts.join('; ').replace(/\.+$/, '')}.`;

/** "Blocks in exec", or "Programs" for the top. */
export const parentName = (versions: Project[], parent: string) => (parent === TOP ? 'Programs' : `Blocks in ${name(versions, parent)}`);

/** Changes of one record as what was done to it, in names. `paths`: only those that touch one of these. */
function deeds(from: Project, to: Project, collection: string, id: string, paths: string[][] | undefined, say: (text: string) => string): string[] {
  const of = (p: Project) => (p[collection as 'blocks'] as { id: string }[] | undefined)?.find((x) => x.id === id);
  const [a, b] = [of(from), of(to)];
  if (a === b) return [];
  const touches = (x: string[], y: string[]) => x.slice(0, Math.min(x.length, y.length)).every((s, i) => s === y[i]);
  return diff(a, b, [collection, id]).filter((c) => !paths || paths.some((p) => touches(c.path, p))).map((c) => say(deed(c)));
}

export interface Difference {
  /** What is chosen in the diagram: a block, a port or the port that a line feeds. */
  item: string;
  parent: string;
  text: string;
}

const inner = (b: SoftwareBlock | undefined) => b?.chart ?? b?.logic;

/** All that differs between two versions, for the list beside the diagram. */
export function differences(before: Project, after: Project): Difference[] {
  const versions = [after, before];
  const say = naming(after, before);
  const out: Difference[] = [];
  for (const parent of changedParents([before, after])) {
    for (const [key, mark] of marksIn(before, after, parent)) {
      const line = key.startsWith('line ');
      const id = line ? key.slice(5) : key;
      const what = line ? `Line to ${end(versions, id)}` : blockOfPort(id) ? `Port ${end(versions, id)}` : `Block ${name(versions, id)}`;
      const block = !line && !blockOfPort(id);
      const more = block && mark.word === 'changed' ? deeds(before, after, 'blocks', id, undefined, say) : [];
      const drawn = more.length > 0 && !same(inner(blockById(before, id)), inner(blockById(after, id)));
      out.push({ item: id, parent, text: `${what}: ${mark.word}${more.length ? ` (${sentence(more).slice(0, -1)})` : ''}.${drawn ? ' What is inside it is not drawn here yet.' : ''}` });
    }
  }
  for (const id of new Set([...(before.blockTypes ?? []), ...(after.blockTypes ?? [])].map((x) => x.id))) {
    const done = deeds(before, after, 'blockTypes', id, undefined, say);
    if (done.length) out.push({ item: id, parent: TOP, text: `Type: ${sentence(done)}` });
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
  /** Where it is shown. */
  parent: string;
  item: string;
}

export const questionKey = (c: Conflict) => JSON.stringify([c.path, c.base, c.local, c.disk, c.also]);

const parts = (c: Conflict) => [c, ...(c.also ?? [])];

function titleOf(versions: Project[], c: Conflict, say: (text: string) => string): string {
  const [collection, id] = c.path;
  const owner = [...c.path].reverse().find((x) => x.startsWith('ICD-')) ?? id;
  if (c.path.length === 2 && (c.local === undefined || c.disk === undefined)) return `Keep ${say(owner)}, or remove it?`;
  const field = c.path.at(-1)!;
  if (collection === 'blocks' && ['from', 'delayed', 'rateChange'].includes(field)) return `${say(owner)}: which line?`;
  return `${say(owner)}: which ${small(labelled(c.path).label || 'version')}?`;
}

/** Each question about the blocks, in the order of the blocks. */
export function questionsOf(base: Project, mine: Project, theirs: Project, conflicts: Conflict[]): Question[] {
  const versions = [mine, theirs, base];
  const say = naming(...versions);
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
    const user = owners[0] ?? versions.flatMap((p) => blocksOf(p)).find((b) => JSON.stringify(b.ports).includes(`"${c.path[1]}"`))?.id;
    const held = user === undefined ? undefined : versions.map((p) => blockById(p, user)).find(Boolean);
    return { key: questionKey(c), id: conflictId(c), title: titleOf(versions, c, say), mine: done(mine), theirs: done(theirs), blocks: owners.length ? owners : user ? [user] : [], parent: held?.parent ?? TOP, item: port ?? user ?? c.path[1] };
  });
  const place = (q: Question) => {
    const p = versions.find((x) => blockById(x, q.blocks[0] ?? '')) ?? mine;
    const at = q.parent === TOP ? -1 : resolvedOrder(p, q.parent).order.indexOf(q.blocks[0]);
    return [q.parent === TOP ? '' : name(versions, q.parent), String(at + 1).padStart(6, '0'), q.item].join('\n');
  };
  return out.map((q) => [place(q), q] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, q]) => q);
}

const requirements = (b: SoftwareBlock | undefined) => [...(b?.lowLevel ?? []), ...(b?.highLevel ?? [])].map((r) => r.id);
/** More blocks than this are not all said in an order. */
const ALL_NAMED = 8;

/** What is so when the questions have these answers, as far as it has to do with this one: lines, order, rate, requirements, and what does not fit. */
export function effects(base: Project, mine: Project, theirs: Project, q: Question, choices: Record<string, 'local' | 'disk'>): string[] {
  const merged = shownTogether(base, mine, theirs, choices).merged;
  const versions = [merged, mine, theirs, base];
  const say = naming(...versions);
  const out: string[] = [];
  const about = new Set(q.blocks);
  const ports = new Set<string>();
  if (blockOfPort(q.item)) ports.add(q.item);
  else {
    for (const id of about) {
      const own = new Set(versions.flatMap((p) => blockById(p, id)?.ports.map((x) => x.id) ?? []));
      for (const port of own) ports.add(port);
      // What a block fed is said at the ports that it fed.
      for (const p of versions) for (const b of blocksOf(p)) for (const x of b.ports) if (x.from !== undefined && own.has(x.from)) ports.add(x.id);
    }
  }
  for (const id of ports) {
    const held = portById(merged, id);
    const from = versions.map((p) => portById(p, id)?.from);
    // Lines that are the same in all versions say nothing of the question, but for the port that is asked about.
    if (q.item !== id && from.every((x) => x === from[0])) continue;
    if (!held) { if (from.some((x) => x !== undefined)) out.push(`${end(versions, id)} is gone, with its line.`); continue; }
    if (held.from === undefined) { if (held.direction === 'in' || from.some((x) => x !== undefined)) out.push(`${end([merged], id)} has no line.`); continue; }
    out.push(`${end([merged], id)} is fed by ${end(versions, held.from)}${held.delayed ? ', with the value of the last step' : ''}${held.rateChange ? ', as a rate change' : ''}.`);
  }
  const parents = new Set([...about].map((id) => versions.map((p) => blockById(p, id)?.parent).find(Boolean)).filter((x): x is string => !!x));
  for (const parent of parents) {
    if (!blockById(merged, parent)) continue;
    const called = name([merged], parent);
    const order = resolvedOrder(merged, parent).order;
    const all = order.map((id, i) => `${i + 1} ${name([merged], id)}`);
    const here = order.flatMap((id, i) => (about.has(id) ? [`${name([merged], id)} runs as ${i + 1} of ${order.length}`] : []));
    out.push(order.length <= ALL_NAMED ? `Order in ${called}: ${all.join(', ')}.` : `Order in ${called}: ${here.join(', ') || 'none of these blocks runs there'}.`);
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
  // Against the version that both began with.
  for (const x of executionChanges(base, merged)) if (x.what !== 'order' && x.what !== 'rate' && x.blocks.some((id) => about.has(id))) out.push(x.text);
  for (const w of blocksWrongTogether(mine, theirs, merged)) if (w.about.some((id) => about.has(blockId(id) ?? id))) out.push(`Does not fit together: ${w.text}`);
  return out.map(say);
}

export interface Result {
  merged: Project;
  /** How the program runs, against what is stored now. */
  runs: string[];
  /** What does not fit together. */
  wrong: string[];
}

export function resultOf(base: Project, mine: Project, theirs: Project, choices: Record<string, 'local' | 'disk'>): Result {
  const merged = shownTogether(base, mine, theirs, choices).merged;
  return {
    merged,
    runs: [...new Set([...orderOfTheOther(mine, theirs, merged), ...executionChanges(theirs, merged).map((x) => x.text)])],
    wrong: blocksWrongTogether(mine, theirs, merged).map((x) => x.text),
  };
}

/** Where a question waits in this parent: by block, port, and "line " and the line. */
export function asking(versions: Project[], open: Question[], parent: string): Set<string> {
  const out = new Set<string>();
  const lines = new Set(versions.flatMap((p) => (parent === TOP ? [] : linesOf(p, parent).map((l) => l.id))));
  const blocks = new Set(versions.flatMap((p) => childrenOf(p, parent === TOP ? undefined : parent).map((b) => b.id)));
  for (const q of open.filter((x) => x.parent === parent)) {
    if (lines.has(q.item)) out.add(`line ${q.item}`);
    else if (blocks.has(q.item) || blockOfPort(q.item) === parent) out.add(q.item);
    else for (const b of q.blocks) out.add(b);
  }
  return out;
}
