import { diff, same, type Change } from '../diff';
import { labelled } from '../fieldWords';
import type { BlockPort, ChartTransition, Design, Project, SoftwareBlock } from '../model/types';
import { list } from '../routing';
import { kept, opened } from '../stored/records';
import { isInner, stateTree } from './chart/tree';
import { callOrders } from './calls';
import { blockById, blocksOf, childrenOf, portById } from './find';
import { faultsOf } from './faults';
import { faultsInChart, faultsInLogic, isChartWarning, ofKind } from './inside';
import { rateOf, resolvedOrder } from './order';
import { typeById } from './types';
import { namesOfSoftware } from './words';

/**
 * What a merge of two versions did to the software model, where each edit by itself is right. "Two people change one model" in
 * docs/design/software-blocks.md has the rules. This is no second merge: it only reads what `mergeProjects` made. What is
 * wrong comes from the same faults as in Checks, so a question at a save and the finding after a Git merge are about the same thing.
 */

type Software = Pick<Design, 'blocks' | 'blockTypes'>;

/** Something that two versions make together and that neither has by itself. */
export interface WrongTogether {
  /** Which it is, for `stillWrong`. It stays the same when something gets another name. */
  key: string;
  /** What is wrong, what each of the two did, and with names in place of every ID. */
  text: string;
  blocks: string[];
  /** By the ID of the port that they feed. */
  lines: string[];
  /** Every ID that the text was about. */
  about: string[];
}

/** So many of one person's changes are said. */
const SAID = 3;
const some = (texts: string[]): string => list(texts.length > SAID ? [...texts.slice(0, SAID), `${texts.length - SAID} more`] : texts);
const ANY_ID = /ICD-(?:BLK|BTY)-\d+(?:-[A-Z]\d+)*/g;
const idsIn = (text: string): string[] => [...new Set(text.match(ANY_ID) ?? [])];
/** The block or type that a part is of. */
const ownerOf = (id: string): string => /^ICD-(?:BLK|BTY)-\d+/.exec(id)?.[0] ?? id;

const GONE = 'something that is gone';
/** IDs in a text as names. The first version that has a part names it. */
export function naming(...versions: Software[]): (text: string) => string {
  let known: Map<string, string>[] | undefined;
  return (text) => text.replace(ANY_ID, (id) => {
    known ??= versions.map((d) => new Map([...namesOfSoftware(d)].map(([x, { full }]) => [x, full])));
    // A transition is called by its states, and in one of the versions they can be gone.
    const names = known.flatMap((x) => x.get(id) ?? []);
    return names.find((x) => !x.includes(GONE)) ?? names[0] ?? GONE;
  });
}

// ---------------------------------------------------------------------------
// What is wrong

interface Fault { rule: string; id: string; text: string }
/** The errors of Checks, each by the ID that it has there. A warning is no question: the program has a clear meaning with it. */
function errorsOf(p: Project): Map<string, Fault> {
  const out = new Map<string, Fault>();
  const add = (rule: string, about: string, text: string) => {
    const id = `${rule}:${about}`;
    const had = out.get(id);
    out.set(id, { rule, id, text: had ? `${had.text} ${text}` : text });
  };
  for (const f of faultsOf(p)) if (f.level === 'Error') add(f.rule, f.about, f.text);
  for (const b of ofKind(p, 'chart')) for (const f of faultsInChart(p, b)) if (!isChartWarning(f)) add('chart', [b.id, f.kind, ...f.about].join('/'), f.text);
  for (const b of ofKind(p, 'logic')) for (const f of faultsInLogic(p, b)) add('logic', [b.id, f.kind, ...f.about].join('/'), f.text);
  return out;
}

const sameSoftware = (a: Software, b: Software): boolean => same(a.blocks, b.blocks) && same(a.blockTypes, b.blockTypes);

/** The blocks inside a parent that all of these versions have there, in the order in which the first one runs them. */
function orders(parent: string, ...versions: Software[]): string[][] {
  const inside = versions.map((d) => new Set(childrenOf(d, parent).map((b) => b.id)));
  return versions.map((d) => resolvedOrder(d, parent).order.filter((id) => inside.every((x) => x.has(id))));
}
/** Two neighbours of the new order that ran the other way round before. There is one whenever the orders differ. */
export function turned(was: string[], now: string[]): [first: string, second: string][] {
  const at = new Map(was.map((id, i) => [id, i]));
  return now.flatMap((id, i): [string, string][] => (i && at.get(now[i - 1])! > at.get(id)! ? [[now[i - 1], id]] : []));
}
/** Two blocks that run in an order that neither of the two versions had. Those that run one right after the other, where there are any. */
function neverSeen(now: string[], own: string[], other: string[]): [first: string, second: string][] {
  if (same(now, own) || same(now, other)) return [];
  const [x, y] = [own, other].map((order) => { const at = new Map(order.map((id, i) => [id, i])); return now.map((id) => at.get(id)!); });
  const isNew = (i: number, j: number) => x[i] > x[j] && y[i] > y[j];
  const near = now.flatMap((id, i): [string, string][] => (i && isNew(i - 1, i) ? [[now[i - 1], id]] : []));
  return near.length ? near : now.flatMap((id, i) => now.slice(i + 1).flatMap((next, k): [string, string][] => (isNew(i, i + 1 + k) ? [[id, next]] : [])));
}
export const runs = (pairs: [string, string][]): string => some(pairs.map(([a, b]) => `${a} now runs before ${b}`));

/** Faults that do not come from what is typed in an element: a line of it is missing, or leads from something that is gone. */
const OF_LINES: readonly string[] = ['no-line', 'line-end'];
/** The numbers and conditions that are typed in an element, a transition or a state. `kind` is that of the fault. */
function typedAt(d: Software, id: string, kind: string): unknown {
  const b = blockById(d, ownerOf(id));
  const element = b?.logic?.elements.find((x) => x.id === id);
  if (element) return OF_LINES.includes(kind) ? undefined : [element.op, element.value, element.tolerance, element.type, element.start];
  const transition = b?.chart?.transitions.find((x) => x.id === id);
  if (transition) return [transition.condition, transition.units, ...(kind === 'transition-end' ? [transition.from, transition.to] : [])];
  const state = b?.chart?.states.find((x) => x.id === id);
  return state && [state.entry, state.during, state.exit];
}

/** Which fields a rule is about, so that the question names the edits that led to it and no others. */
const ABOUT: Record<string, readonly string[]> = {
  'block-parent': ['parent'],
  'block-name': ['name', 'from', 'passesOn', 'parent', 'delayed'],
  'block-loop': ['from', 'delayed', 'parent'],
  'block-order': ['order', 'from', 'delayed', 'parent'],
  'block-rate': ['rateHz', 'startStep', 'rateChange', 'from', 'parent'],
  'block-line-type': ['type', 'from', 'calls', 'call', 'members', 'passesOn'],
  'block-line-place': ['from', 'calls', 'call', 'parent', 'kind', 'direction', 'passesOn'],
  'block-port-line': ['from', 'optional', 'direction', 'parent', 'kind'],
  'block-kind': ['kind', 'parent', 'chart', 'logic', 'source', 'passesOn'],
  'block-type': ['type', 'initial', 'call', 'members', 'values', 'name', 'base', 'kind', 'optional'],
  chart: ['chart', 'name', 'type', 'direction', 'values', 'rateHz'],
  logic: ['logic', 'type', 'direction', 'from', 'values', 'rateHz'],
};

const small = (label: string) => (/^\p{Lu}\p{Ll}/u.test(label) ? label[0].toLowerCase() + label.slice(1) : label);
const isPart = (v: unknown) => typeof v === 'object' && v !== null;
/** Fields with a text in the words of a person. It stands in quotes within a sentence, so that it is seen where it begins and ends. */
const TYPED: ReadonlySet<string> = new Set(['description', 'title', 'condition']);
export const inQuotes = (field: string | undefined, v: unknown): boolean => typeof v === 'string' && (TYPED.has(field ?? '') || /\s|[.!?;,]$/.test(v) || v === '');
/** With a full stop, and not with a second one where a text in quotes ends in its own. */
export const ended = (text: string): string => (/[.!?]"?$/.test(text) ? text : `${text}.`);
const plainList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
/** One change as what a person did: "moved modes into monitor". IDs are still in it. */
export function deed({ path, before, after }: Change): string {
  const [collection, id, ...rest] = path;
  const field = rest.at(-1);
  const owner = [...path].reverse().find((x) => x.startsWith('ICD-')) ?? id;
  const what = collection === 'blocks' ? 'block' : 'type';
  if (!rest.length) return `${after === undefined ? 'removed' : 'added'} the ${what} ${id}`;
  if (field === 'parent') return after === undefined ? `made ${id} a root block` : `moved ${id} into ${String(after)}`;
  if (field === 'name' && before !== undefined && after !== undefined) return `gave ${String(before)}${owner === id ? '' : ` of ${id}`} the name ${String(after)}`;
  if (field === 'delayed') return after ? `let ${owner} read the value of the last step` : `took away the delay of ${owner}`;
  if (field === 'rateChange') return after ? `marked the line to ${owner} as a rate change` : `took away the rate change of the line to ${owner}`;
  if (field === 'from' && rest[0] === 'ports') return after === undefined ? `took away the line to ${owner}` : `joined ${String(after)} to ${owner}`;
  if (field === 'lrus' && plainList(after)) return `let ${id} run on ${after.length ? after.join(', ') : 'no LRU'}`;
  const { label: words, word } = labelled(path);
  const own = small(words);
  const shown = (v: unknown) => `${Array.isArray(v) ? v.join(', ') : inQuotes(field, v) ? `"${String(v)}"` : String(v)}${typeof v === 'number' && word?.unit ? ` ${word.unit}` : ''}`;
  const plain = (v: unknown) => !isPart(v) || (Array.isArray(v) && !v.some(isPart));
  // A field of the block itself does not say of which block it is.
  const label = rest.length === 1 ? `the ${own} of ${id}` : own;
  if (after === undefined) return `removed ${label}`;
  if (!plain(after) || after === true) return before === undefined ? `${after === true ? 'set' : 'added'} ${label}` : `changed ${label}`;
  return before === undefined || !plain(before) ? `set ${label} to ${shown(after)}` : `changed ${label} from ${shown(before)} to ${shown(after)}`;
}

/**
 * Who did what, as far as it has to do with a fault. What is in the result and not in the stored version is ours, and what is
 * not in ours is of the other person. So nothing else is needed to tell.
 */
function deeds(rule: string, ids: string[], mine: Software, theirs: Software, merged: Software): string {
  const fields = ABOUT[rule] ?? [];
  // What is drawn inside a logic block or a chart has lines and an order too. They say nothing of how the blocks run.
  const inside = ([, id, part, portId]: string[]) => (rule === 'block-order' || rule === 'block-loop')
    && (part === 'logic' || part === 'chart' || (part === 'ports' && [merged, mine, theirs].some((d) => blockById(d, id)?.kind === 'logic' && portById(d, portId)?.direction === 'out')));
  const records = new Set<string>();
  for (const d of [merged, mine, theirs]) for (const id of ids) {
    const owner = ownerOf(id);
    records.add(owner);
    const block = blockById(d, owner);
    if (!block) continue;
    if (rule === 'block-rate' && block.parent !== undefined) records.add(block.parent);
    if (rule === 'block-parent' && block.parent !== undefined) records.add(block.parent);
    // A set order of one block is wrong, or not, by the set orders of those that feed it.
    if (rule === 'block-order') for (const x of block.ports) if (x.from !== undefined) records.add(ownerOf(x.from));
    // What feeds a port that the fault is about, and every type that the block uses, can have been changed or removed.
    const ports = block.ports.filter((x) => ids.includes(x.id));
    for (const x of ports) for (const y of [x.from, x.calls]) if (y !== undefined) {
      records.add(ownerOf(y));
      for (const t of idsIn(JSON.stringify(portById(d, y)?.type ?? ''))) records.add(t);
    }
    if (fields.includes('type')) for (const t of idsIn(JSON.stringify(ports.length ? ports : block))) if (t.startsWith('ICD-BTY-')) records.add(ownerOf(t));
  }
  const did = (from: Software, within: Iterable<string> = records): string[] => {
    const found = [...within].flatMap((id) => {
      const [collection, a, b] = id.startsWith('ICD-BLK-') ? ['blocks', blockById(from, id), blockById(merged, id)] as const : ['blockTypes', typeById(from, id), typeById(merged, id)] as const;
      return a === b ? [] : diff(a, b, [collection, id]);
    }).filter(({ path, before, after }) => !inside(path) && (path.length === 2 || path.slice(2).some((x) => fields.includes(x))
      // A whole port, element or state that came or went.
      || Object.keys((after ?? before ?? {}) as object).some((k) => fields.includes(k))));
    // What touches the very thing that is wrong says more than the rest.
    const parts = ids.filter((id) => id !== ownerOf(id));
    const near = found.filter(({ path }) => (parts.length ? parts : ids).some((id) => path.includes(id)));
    // Who removed the parent of a block did not touch the block itself.
    const parents = rule === 'block-parent' ? found.filter(({ path, after }) => path.length === 2 && after === undefined && !near.some((x) => x.path === path)) : [];
    return (near.length ? [...near, ...parents] : found).sort((x, y) => x.path.length - y.path.length).map(deed);
  };
  // What made a block wait can also lie further up, so then all its neighbours are looked at.
  const around = (found: string[], from: Software) => (found.length || rule !== 'block-order' ? found : did(from, new Set(ids.flatMap((id) => childrenOf(merged, blockById(merged, ownerOf(id))?.parent).map((x) => x.id)))));
  const [ours, others] = [around(did(theirs), theirs), around(did(mine), mine)];
  return [...(ours.length ? [` ${ended(`You ${some(ours)}`)}`] : []), ...(others.length ? [` ${ended(`The other person ${some(others)}`)}`] : [])].join('');
}

/**
 * Faults of the result that neither version has by itself, and two blocks of one parent that run in an order that neither had.
 * They are asked as "does not fit together". What was wrong in the same way in one of the two before is no matter of the merge.
 */
export function blocksWrongTogether(mine: Project, theirs: Project, merged: Project): WrongTogether[] {
  if (!blocksOf(merged).length && !merged.blockTypes?.length) return [];
  if (sameSoftware(merged, mine) || sameSoftware(merged, theirs)) return [];
  const say = naming(merged, mine, theirs);
  const found = [...errorsOf(merged).values()];
  const before = found.length ? [mine, theirs].map(errorsOf) : [];
  let names: Set<string> | undefined;
  /** Without names: what is wrong, and not of what it is called now. Another number is another fault. */
  const bare = ({ rule, text }: Fault) => {
    names ??= new Set([merged, mine, theirs].flatMap((d) => [...namesOfSoftware(d).values()].map((x) => x.own)));
    // An element without a name is called by its face, such as "on 2 s", which changes with its options. `written` is for those.
    return (rule === 'logic' ? text.replace(/"[^"]*"/g, '"*"') : text).replace(/[\p{L}_][\p{L}\p{N}_]*/gu, (x) => (names!.has(x) ? '*' : x));
  };
  // The blocks of a loop are in its ID already, and the same blocks with one line more are the same loop.
  const had = (f: Fault) => before.some((x, i) => { const y = x.get(f.id); return !!y && !written(f, [mine, theirs][i]) && (f.rule === 'block-loop' || y.text === f.text || bare(y) === bare(f)); });
  /**
   * Whether the other person wrote another number or condition at the very place that was wrong: one of the two changed the
   * unit of a port, and the other typed a new number in the old one. That number is not the one that was wrong before.
   */
  function written(f: Fault, was: Software): boolean {
    const kind = f.id.split('/')[1];
    return (f.rule === 'chart' || f.rule === 'logic') && idsIn(f.id).some((id) => id !== ownerOf(id) && !same(typedAt(was, id, kind), typedAt(merged, id, kind)));
  }
  const fresh = found.filter((f) => !had(f));
  const out = fresh.map((f): WrongTogether => {
    const ids = idsIn(f.id);
    const twins = f.rule === 'block-name' && ids.length > 1 && ids.every((id) => id === ownerOf(id)) ? ' If they are the same thing, keep one of them.' : '';
    // What is said of a chart or a logic block by itself does not name it.
    const where = f.rule === 'chart' || f.rule === 'logic' ? `In ${ids[0]}: ` : '';
    return wrong(f.id, `${where}${f.text}${deeds(f.rule, ids, mine, theirs, merged)}${twins}`, ids, f.rule === 'block-parent' ? ids.flatMap((id) => idsIn(JSON.stringify(blockById(merged, id) ?? ''))) : []);
  });
  /** `beside`: what else it names. In a block without its parent, every line from there leads nowhere, and that is the same cause. */
  function wrong(key: string, text: string, ids: string[], beside: string[] = []): WrongTogether {
    const about = [...new Set([...ids, ...beside, ...idsIn(text)])];
    return { key, text: say(text), about, blocks: [...new Set(ids.map(ownerOf).filter((x) => blockById(merged, x)))], lines: ids.filter((id) => portById(merged, id)?.from !== undefined) };
  }

  // Where a loop or a set order is asked about already, the order is that same question.
  const asked = new Set(fresh.filter((f) => f.rule === 'block-loop' || f.rule === 'block-order' || f.rule === 'block-parent').flatMap((f) => idsIn(f.id)).flatMap((id) => [ownerOf(id), blockById(merged, ownerOf(id))?.parent ?? '']));
  for (const parent of parentsIn(merged)) {
    if (asked.has(parent)) continue;
    const [now, own, other] = orders(parent, merged, mine, theirs);
    const pairs = neverSeen(now, own, other);
    if (!pairs.length) continue;
    out.push({
      ...wrong(['order', parent, ...pairs.slice(0, SAID).map((x) => x.join('<'))].join('/'),
        `In ${parent}, blocks run in an order now that neither of you had: ${runs(pairs)}.${deeds('block-order', childrenOf(merged, parent).map((x) => x.id), mine, theirs, merged)} If this order is not right, set the order of these blocks.`,
        [parent]),
      blocks: [...new Set([parent, ...pairs.flat()])],
    });
  }
  return out;
}
const parentsIn = (d: Software): string[] => [...new Set(blocksOf(d).flatMap((b) => (b.parent === undefined ? [] : [b.parent])))].sort();

/** The errors of each of two versions that the other does not have, in names. For a choice between the two: what becomes wrong by it. */
export function errorsApart(a: Project, b: Project): [WrongTogether[], WrongTogether[]] {
  const say = naming(a, b);
  const names = new Set([a, b].flatMap((d) => [...namesOfSoftware(d).values()].map((x) => x.own)));
  // What is only called otherwise is the same error.
  const bare = (f: Fault) => f.text.replace(/[\p{L}_][\p{L}\p{N}_]*/gu, (x) => (names.has(x) ? '*' : x));
  const [x, y] = [errorsOf(a), errorsOf(b)];
  const only = (d: Project, own: Map<string, Fault>, other: Map<string, Fault>) => [...own.values()].flatMap((f): WrongTogether[] => {
    const had = other.get(f.id);
    if (had && (had.text === f.text || bare(had) === bare(f))) return [];
    const ids = idsIn(f.id);
    return [{ key: f.id, text: say(`${f.rule === 'chart' || f.rule === 'logic' ? `In ${ids[0]}: ` : ''}${f.text}`), about: [...new Set([...ids, ...idsIn(f.text)])], blocks: [...new Set(ids.map(ownerOf).filter((id) => blockById(d, id)))], lines: ids.filter((id) => portById(d, id)?.from !== undefined) }];
  });
  return [only(a, x, y), only(b, y, x)];
}

/** Before the key of what is wrong in the committed design. */
export const IN_COMMITTED = 'committed/';

/** Which of these, by `key`, are still so in a later version. */
export function stillWrong(p: Project, keys: readonly string[]): Set<string> {
  const early = keys.filter((key) => key.startsWith(IN_COMMITTED));
  if (early.length) {
    const open = stillWrong(opened({ ...kept(p), ...kept(p).committed }), early.map((key) => key.slice(IN_COMMITTED.length)));
    return new Set([...stillWrong(p, keys.filter((key) => !early.includes(key))), ...[...open].map((key) => IN_COMMITTED + key)]);
  }
  let errors: Map<string, Fault> | undefined;
  return new Set(keys.filter((key) => {
    if (!key.startsWith('order/')) return (errors ??= errorsOf(p)).has(key);
    const [, parent, ...pairs] = key.split('/');
    const at = new Map(resolvedOrder(p, parent).order.map((id, i) => [id, i]));
    return pairs.some((pair) => { const [a, b] = pair.split('<').map((id) => at.get(id)); return a !== undefined && b !== undefined && a < b; });
  }));
}

/** For each parent that now runs some of its blocks as the other person had them, and not as we did: a sentence. Not where that is asked about. */
export function orderOfTheOther(mine: Project, theirs: Project, merged: Project): string[] {
  const say = naming(merged);
  return parentsIn(merged).flatMap((parent) => {
    const [now, own, other] = orders(parent, merged, mine, theirs);
    if (same(now, own) || neverSeen(now, own, other).length) return [];
    const set = now.some((id) => blockById(mine, id)!.order !== blockById(merged, id)!.order);
    return [say(`The other person${set ? '' : "'s lines"} changed the order in ${parent}: ${runs(turned(own, now))}.`)];
  });
}

// ---------------------------------------------------------------------------
// How the program runs

export interface ExecutionChange {
  /** The block around it. For a root block, the block itself. */
  parent: string;
  /** 'rate' includes the start step. */
  what: 'order' | 'rate' | 'delay' | 'rate change' | 'initial value' | 'transition order' | 'call';
  text: string;
  blocks: string[];
}

/** Structs in structs can have more members than anybody reads. */
const MEMBERS = 500;
/** The value that a port, or each member of its struct, has before the first step. Ends also where a type holds itself. */
function firstValues(d: Software, port: BlockPort): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>([['', port.initial]]);
  const left = [{ base: port.type?.base, at: '', way: [] as string[] }];
  while (left.length && out.size < MEMBERS) {
    const { base, at, way } = left.pop()!;
    const type = base === undefined || way.includes(base) ? undefined : typeById(d, base);
    for (const m of type?.members ?? []) { out.set(`${at}.${m.id}`, m.initial); left.push({ base: m.type.base, at: `${at}.${m.id}`, way: [...way, base!] }); }
  }
  return out;
}

/** The transitions that leave each state, in the order in which they are tried. Those that lead into the state itself are tried after the others. */
function tried(b: SoftwareBlock): Map<string, ChartTransition[]> {
  const out = new Map<string, ChartTransition[]>();
  if (!b.chart) return out;
  const tree = stateTree({ ...b.chart, ports: [] });
  const sorted = [...b.chart.transitions].sort((x, y) => x.order - y.order || (x.id < y.id ? -1 : 1));
  for (const t of sorted) { const key = `${t.from}${isInner(tree, t) ? ' inner' : ''}`; out.set(key, [...(out.get(key) ?? []), t]); }
  return out;
}

/** What is different in how the program runs. Nothing that is only drawn, named or described otherwise is in it. By parent, and then by block. */
export function executionChanges(before: Software, after: Software): ExecutionChange[] {
  if (same(before.blocks, after.blocks) && same(before.blockTypes, after.blockTypes)) return [];
  const say = naming(after, before);
  const out: ExecutionChange[] = [];
  const add = (parent: string, what: ExecutionChange['what'], text: string, blocks: string[]) => { out.push({ parent, what, text: say(text), blocks }); };
  const value = (v: string | undefined) => (v === undefined ? 'none of its own' : v);

  // A root block has no neighbours, so it is said by itself that it came or went, and not of each block in it.
  for (const b of childrenOf(after)) if (!blockById(before, b.id)) add(b.id, 'order', `${b.id} is a new program.`, [b.id]);
  for (const b of childrenOf(before)) if (!blockById(after, b.id)) add(b.id, 'order', `${b.id} does not run any more.`, [b.id]);
  for (const parent of [...new Set([...parentsIn(before), ...parentsIn(after)])].sort()) {
    // A parent that is new or gone is said by its own place among the others.
    if (!blockById(before, parent) || !blockById(after, parent)) continue;
    const [now, was] = orders(parent, after, before);
    const pairs = turned(was, now);
    if (pairs.length) add(parent, 'order', `In ${parent}, ${runs(pairs)}.`, [...new Set(pairs.flat())]);
    const [inNow, inWas] = [after, before].map((d) => resolvedOrder(d, parent).order);
    const [there, were] = [new Set(inNow), new Set(inWas)];
    inNow.forEach((id, i) => { if (!were.has(id)) add(parent, 'order', `${id} is new in ${parent}. It runs ${i ? `after ${inNow[i - 1]}` : inNow.length > 1 ? `first, before ${inNow[1]}` : 'there alone'}.`, [id]); });
    for (const id of inWas) if (!there.has(id)) add(parent, 'order', `${id} does not run in ${parent} any more.`, [id]);
  }

  // A new call is no change of how one runs that was there. Checks says of each whether it comes first.
  const calls = new Map(callOrders(before).map((x) => [`${x.call.from.id} ${x.call.provider.id}`, x.when]));
  for (const { call: { caller, from, provider }, parent, when } of callOrders(after)) {
    const had = calls.get(`${from.id} ${provider.id}`);
    if (had === undefined || (had === 'before') === (when === 'before')) continue;
    add(parent, 'call', when === 'before' ? `${from.id} now calls ${provider.id} before that has run in the same step, so it can read what is from before this step.`
      : `${from.id} does not call ${provider.id} before that has run in the same step any more.`, [caller.id, provider.id]);
  }

  for (const b of blocksOf(after)) {
    const a = blockById(before, b.id);
    if (!a || blockById(after, b.id) !== b) continue;
    const parent = b.parent ?? b.id;
    const [was, now] = [rateOf(before, b.id), rateOf(after, b.id)];
    // A block without a rate of its own follows the block around it, where it is said.
    const follows = a.rateHz === undefined && b.rateHz === undefined && a.parent === b.parent;
    const step = (x: SoftwareBlock) => x.startStep ?? 1;
    const hz = (x: number | undefined) => (x === undefined ? 'no rate' : `${x} Hz`);
    const parts = [...(was !== now && !follows ? [`runs at ${hz(now)} now, before at ${hz(was)}`] : []), ...(step(a) !== step(b) ? [`starts at step ${step(b)} now, before at step ${step(a)}`] : [])];
    if (parts.length) add(parent, 'rate', `${b.id} ${parts.join(', and ')}.`, [b.id]);

    const had = new Map(a.ports.map((x) => [x.id, x]));
    for (const x of b.ports) {
      const y = had.get(x.id);
      if (!y) continue;
      // Of a line that is gone, nothing runs in another way.
      const line = x.from !== undefined;
      if (line && !!x.delayed !== !!y.delayed) add(parent, 'delay', x.delayed ? `${x.id} reads the value of the last step now.` : `${x.id} does not read the value of the last step any more.`, [b.id]);
      if (line && !!x.rateChange !== !!y.rateChange) add(parent, 'rate change', x.rateChange ? `The line to ${x.id} changes the rate now.` : `The line to ${x.id} does not change the rate any more.`, [b.id]);
      const first = firstValues(before, y);
      for (const [member, v] of firstValues(after, x)) {
        if (first.has(member) && first.get(member) !== v) add(parent, 'initial value', `${x.id}${member ? `, member ${member.split('.').at(-1)},` : ''} starts with ${value(v)} now, before with ${value(first.get(member))}.`, [b.id]);
      }
    }
    const elements = new Map((a.logic?.elements ?? []).map((e) => [e.id, e as { start?: unknown }]));
    for (const e of b.logic?.elements ?? []) {
      const y = elements.get(e.id);
      const [from, to] = [y?.start, (e as { start?: unknown }).start];
      if (y && !same(from, to)) add(parent, 'initial value', `${e.id} starts with ${value(to as string | undefined)} now, before with ${value(from as string | undefined)}.`, [b.id]);
    }
    const old = tried(a);
    for (const [from, list] of tried(b)) {
      const [x, y] = [list.map((t) => t.id), (old.get(from) ?? []).map((t) => t.id)];
      const pairs = turned(y.filter((id) => x.includes(id)), x.filter((id) => y.includes(id)));
      if (pairs.length) add(parent, 'transition order', `In ${b.id}, ${some(pairs.map(([p, q]) => `the transition ${p} is tried before ${q} now`))}.`, [b.id]);
    }
  }
  return out.sort((x, y) => (x.parent < y.parent ? -1 : x.parent > y.parent ? 1 : 0));
}
