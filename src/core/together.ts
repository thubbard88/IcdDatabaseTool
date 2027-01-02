import { inWords } from './changeWords';
import { mergeNoted, missingFrom, type ProjectMerge } from './commits';
import { allTargets, BUILT_IN_TARGETS, tidied } from './bindings/data';
import { conflictId, diff, keyOf, overlapping, pairsOf, same, valueAt, type Change, type Conflict } from './diff';
import { labelled } from './fieldWords';
import { SPEC } from './editSignal';
import { stillWrong } from './blocks/merged';
import { wrongTogether } from './instances/beside';
import { mended, withoutDescription } from './instances/mend';
import { asksAbout, newlyDangling } from './instances/references';
import type { InstanceDesign } from './instances/types';
import type { NoteKind } from './mergeNotes';
import type { Project } from './model/types';
import { plainName } from './newSignal';
import { list } from './routing';
import { withFreeCodes } from './stored/requirementCodes';
import { designOfStored, kept, opened } from './stored/records';
import type { StoredProject } from './stored/storedProject';

/**
 * Whether a save goes through on top of what somebody else stored meanwhile, or a person has to look first. The rules of
 * merging are in `mergeProjects`, and only there. Here its answer is sorted: see "On top of somebody else's save" in
 * docs/design/change-sets.md.
 */
export type Together =
  /** To be stored. `notes` are for the person who saved. */
  | { project: Project; notes: string[] }
  /** Nothing may be stored. `asks` has what there is to choose, and `why` what does not fit with nothing to choose. One of the two can be empty. */
  | { asks: Conflict[]; why: string[] };

/**
 * What does not fit, with nothing to choose. Nothing is stored until a person has read it, once: they mend it, or store it as
 * it is. Plain data, as the host keeps those that nobody has read yet with the unsaved edits.
 */
export interface Unfit {
  text: string;
  /** The records that have one name. Nothing is left to ask once one of them has another. */
  twice?: { key: string; ids: string[] };
  /** Something leads nowhere, or breaks a rule. Nothing is left to ask once nothing does. */
  unfit?: true;
  /** Something in the software blocks is wrong: the key of blocks/merged.ts. Nothing is left to ask once it is not so any more. */
  block?: string;
}
/** What is said with them, before each. */
export const DOES_NOT_FIT = 'because the two versions do not fit together. Mend what is named here, or save again to store it as it is.';

/** Those of the questions that still hold for the edits, `stored` being the version below them. */
export function stillAsked(questions: readonly Unfit[] | undefined, edits: Project, stored: Project | undefined): Unfit[] {
  if (!questions?.length) return [];
  const now = kept(edits);
  let names: Map<string, { ids: Set<string> }>[] | undefined;
  const twice = ({ key, ids }: NonNullable<Unfit['twice']>) => (names ??= NAMES.map(([, , of]) => shared(of(now)))).some((x) => ids.filter((id) => x.get(key)?.ids.has(id)).length > 1);
  let unfit: boolean | undefined;
  const faulty = () => {
    if (!stored) return true;
    const [d, was] = [now, kept(stored)].map(designOfStored);
    return newlyDangling(d, was).some(asksAbout) || wrongTogether(was, was, d, was).length > 0 || (now.committed !== kept(stored).committed && newlyDangling(now.committed, d, was, kept(stored).committed).some(asksAbout));
  };
  const keys = questions.flatMap((q) => q.block ?? []);
  const blocks = keys.length ? stillWrong(edits, keys) : undefined;
  return questions.filter((q) => (q.block !== undefined ? blocks!.has(q.block) : q.twice ? twice(q.twice) : !q.unfit || (unfit ??= faulty())));
}

/** What each kind of note means for a save. A new kind does not compile until somebody has said it. */
const OUTCOME: Record<NoteKind, 'asks' | 'goes through'> = {
  'new ID': 'goes through', 'new label': 'goes through', 'new code': 'goes through', 'new checksum': 'goes through',
  // The edits are all there, in a revision of their own.
  'edits moved': 'goes through',
  // Removed by one and changed by the other, or one thing released in two ways: the same thing.
  'removal undone': 'asks', 'released twice': 'asks',
  // Whoever took them out did so in their own save.
  'history gone': 'goes through',
  'commit differs': 'goes through', 'release differs': 'goes through', answer: 'goes through', 'left behind': 'goes through',
  // An edit that would be gone.
  'value lost': 'asks', 'names lost': 'asks', 'integration lost': 'asks',
  unfit: 'asks', 'unfit committed': 'asks', 'blocks unfit': 'asks', 'blocks unfit committed': 'asks',
  'block order': 'goes through',
};

export function together(base: Project, mine: Project, theirs: Project): Together {
  const quick = shortWay(kept(base), kept(mine), kept(theirs));
  if (quick) return { project: opened(quick), notes: committedMeanwhile(kept(base), kept(mine), kept(theirs)) };

  const { merged, conflicts, notes, own } = mergeNoted(base, mine, theirs);
  if (conflicts.length) return { asks: conflicts, why: [] };
  const [was, stored, now] = [base, theirs, merged].map(kept);
  // With `caused`, only that counts: a fault that one of the versions had by itself never holds up a save.
  const told = notes.flatMap((n) => (n.caused ?? [n.text]).map((text) => ({ text, asks: OUTCOME[n.kind] === 'asks' })));
  const why = [...told.filter((x) => x.asks).map((x) => x.text), ...oneNameTwice(own, stored, now).map((q) => q.text)];
  if (why.length) return { asks: [], why };
  return { project: merged, notes: [...told.map((x) => x.text), ...bothEdited(was, own, stored, now), ...committedMeanwhile(was, own, stored)] };
}

/**
 * The same merge where the result stays on the screen as unsaved edits: `mergeProjects`, with what a save would have said or
 * asked. The next save rests on the stored version already, so the page has to ask by itself: `asks`. `twice`: names that two
 * records have now. `both`: records that both edited. `lost`: an edit had no place any more, and is not in it.
 */
export function shownTogether(base: Project, mine: Project, theirs: Project, choose: Record<string, 'local' | 'disk'> = {}): ProjectMerge & { twice: string[]; both: string[]; lost: boolean; asks: Unfit[] } {
  const { merged, conflicts, notes, own } = mergeNoted(base, mine, theirs, choose);
  const shown = { merged, conflicts, notes: notes.filter((n) => !n.unsaid).map((n) => n.text), lost: notes.some((n) => n.kind === 'value lost' || n.kind === 'names lost' || n.kind === 'integration lost') };
  if (conflicts.some((c) => !choose[conflictId(c)])) return { ...shown, twice: [], both: [], asks: [] };
  const [was, stored, now] = [base, theirs, merged].map(kept);
  const twice = oneNameTwice(own, stored, now);
  // What an answer to a conflict took away is what that person chose.
  const chosen = conflicts.length > 0;
  const unfit = notes.filter((n) => OUTCOME[n.kind] === 'asks').flatMap((n) => {
    if (n.block !== undefined) return [{ text: n.text, block: n.block }];
    const mendable = n.kind === 'unfit' || n.kind === 'unfit committed';
    return chosen && !mendable ? [] : (n.caused ?? [n.text]).map((text): Unfit => ({ text, ...(mendable ? { unfit: true } : {}) }));
  });
  return { ...shown, asks: [...unfit, ...twice], twice: twice.map((q) => q.text), both: [...bothEdited(was, own, stored, now, 'kept'), ...committedMeanwhile(was, own, stored)] };
}

// ---------------------------------------------------------------------------
// Two records with one name

interface Named { id: string; names: { key: string; text: string }[] }
const named = (id: string, ...texts: (string | undefined)[]): Named => ({ id, names: texts.flatMap((text) => (text && plainName(text) ? [{ key: plainName(text), text }] : [])) });
/** The records that people know by a name, with every name that each has. A replaced signal leaves its name to the one that takes its place. */
const NAMES: [what: string, many: string, of: (p: StoredProject) => Named[], from: (keyof StoredProject)[], how?: string][] = [
  ['signal', 'signals', (p) => p.signals.filter((x) => !x.retiredBy).map((x) => named(x.id, x.name)), ['signals']],
  ['LRU', 'LRUs', (p) => p.devices.map((x) => named(x.id, x.name)), ['devices']],
  ['bus', 'buses', (p) => p.buses.map((x) => named(x.id, x.name)), ['buses']],
  ['message', 'messages', (p) => p.definitions.map((x) => named(x.id, ...x.revisions.map((r) => r.name))), ['definitions']],
  ['message', 'messages', sentTwice, ['messages', 'definitions', 'devices']],
  ['description', 'descriptions', (p) => p.interfaces.map((x) => named(x.id, ...x.revisions.map((r) => r.name))), ['interfaces']],
  ['LRU type', 'LRU types', (p) => (p.deviceTypes ?? []).map((x) => named(x.id, x.name)), ['deviceTypes']],
  ['subsystem', 'subsystems', (p) => p.subsystems.map((x) => named(x.id, x.name)), ['subsystems']],
  ['connector type', 'connector types', (p) => p.connectorTypes.map((x) => named(x.id, x.label)), ['connectorTypes']],
  ['sampling method', 'sampling methods', (p) => (p.samplingMethods ?? []).map((x) => named(x.id, x.label)), ['samplingMethods']],
  ['software endpoint', 'software endpoints', (p) => (p.targets ?? []).map((x) => named(x.id, x.name)), ['targets']],
  // A file with names says by its key which endpoint each of them is for.
  ['software endpoint', 'software endpoints', (p) => (p.targets ?? []).flatMap((x) => (x.key ? [{ id: x.id, names: [{ key: x.key.toLowerCase(), text: x.key }] }] : [])), ['targets'], 'have the key'],
  ['recorder channel', 'recorder channels', channels, ['signalBindings', 'targets', 'devices']],
  ['variable', 'variables', variables, ['signalBindings', 'mappings', 'targets', 'messages', 'definitions', 'subscriptions', 'devices']],
  ['configuration', 'configurations', (p) => (p.configurations ?? []).map((x) => named(x.id, x.name)), ['configurations']],
];
/** A message as one LRU sends it is called by both, "ADC-L.AirData". Two people who let one LRU send it, or who add an LRU that is the same one, each make a record of it. */
function sentTwice(p: StoredProject): Named[] {
  const owners = new Map(p.definitions.flatMap((x) => x.revisions.map((r) => [r.id, { id: x.id, name: r.name }] as const)));
  const devices = new Map(p.devices.map((x) => [x.id, x.name]));
  return p.messages.flatMap((m) => {
    const of = owners.get(m.definition);
    return !of || m.publisher === undefined ? [] : [{ id: m.id, names: [{ key: `${m.publisher} ${of.id}`, text: `${devices.get(m.publisher) ?? m.publisher}.${of.name}` }] }];
  });
}

/** Each name of a recorder is one channel of the recording. The signal bindings page has the same rule: `channel-twice`. */
function channels(p: StoredProject): Named[] {
  const recorders = new Map(allTargets(p).filter((t) => t.kind === 'observer').map((t) => [t.id, t.name]));
  return (p.signalBindings ?? []).filter((b) => recorders.has(b.target)).map((b) => ({ id: b.id, names: [b.path, ...(b.alternates ?? [])].filter((n) => n.trim()).map((n) => ({ key: JSON.stringify([b.target, n]), text: `${n} (${recorders.get(b.target)})` })) }));
}
/** What an LRU receives is written into its variable, so that two values in one are a fault: `written-twice`. What it sends is only read, and two can share that. */
function variables(p: StoredProject): Named[] {
  const devices = new Map(p.devices.map((x) => [x.id, x.name]));
  const targets = new Map(allTargets(p).filter((t) => t.kind !== 'observer').map((t) => [t.id, t]));
  const carries = new Map(p.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r.signalIds] as const)));
  const sent = new Set(p.messages.flatMap((m) => (carries.get(m.definition) ?? []).map((s) => `${m.publisher} ${s}`)));
  const [flight, simulation] = BUILT_IN_TARGETS;
  const uses = [
    ...p.mappings.flatMap((m) => { const id = `${m.device}/${m.signalId}/${m.subscriptionId ?? ''}`; return [{ ...m, id, target: flight.id, path: m.variable }, { ...m, id, target: simulation.id, path: m.simulation }]; }),
    ...(p.signalBindings ?? []),
  ];
  return uses.flatMap((b) => {
    const t = targets.get(b.target);
    if (!t || !b.path?.trim() || !b.signalId || (b.subscriptionId === undefined && sent.has(`${b.device} ${b.signalId}`))) return [];
    return [{ id: b.id, names: [{ key: JSON.stringify([t.id, t.names === 'target' ? '' : b.device, b.path]), text: `${b.path} (${devices.get(b.device) ?? b.device}, ${t.name})` }] }];
  });
}

/** The records behind each name that several have. */
function shared(records: Named[]): Map<string, { name: string; ids: Set<string> }> {
  const by = new Map<string, { name: string; ids: Set<string> }>();
  for (const { id, names } of records) for (const { key, text } of names) {
    const had = by.get(key);
    if (had) had.ids.add(id); else by.set(key, { name: text, ids: new Set([id]) });
  }
  for (const [key, x] of by) if (x.ids.size < 2) by.delete(key);
  return by;
}

/**
 * Two people each made something new with one name, or gave one name to two things. By the decision of the owner of
 * 2026-12-27 that asks: whoever saves second knows best whether it is the same thing, and generated code cannot have
 * both. Two records that had one name in one of the two versions already are no matter of this save.
 */
function oneNameTwice(mine: StoredProject, theirs: StoredProject, merged: StoredProject): Unfit[] {
  const told = new Set<string>();
  return NAMES.flatMap(([what, many, of, from, how]) => {
    // Nothing of ours is in there, so nothing can have come together.
    if (from.every((k) => merged[k] === theirs[k])) return [];
    const now = shared(of(merged));
    if (!now.size) return [];
    const before = [mine, theirs].map((p) => shared(of(p)));
    return [...now].flatMap(([key, { name, ids }]) => {
      const all = [...ids];
      const known = (a: string, b: string) => before.some((x) => { const had = x.get(key)?.ids; return !!had?.has(a) && had.has(b); });
      if (!all.some((a, i) => all.slice(i + 1).some((b) => !known(a, b)))) return [];
      // One key usually comes with one name, and that was said.
      const pair = `${what} ${all.sort().join(' ')}`;
      if (told.has(pair)) return [];
      told.add(pair);
      return [{ twice: { key, ids: all }, text: `Two ${many} ${how ?? 'are called'} ${name} now: one is yours, and one was stored by someone else. If they are the same ${what}, keep one of them. If not, give one another ${how ? 'key' : 'name'}.` }];
    });
  });
}

// ---------------------------------------------------------------------------
// Different fields of one record

/** What a record is called before its name. What is not here is a single value, or has no fields that two people could share. */
const WORD: Record<string, string> = {
  signals: 'signal', devices: 'LRU', buses: 'bus', definitions: 'message', interfaces: 'description', deviceTypes: 'LRU type', subsystems: 'subsystem', messages: 'message', realizations: 'message', blocks: 'block', blockTypes: 'type of blocks',
  subscriptions: 'receiver', sourceNeeds: 'need for sources', mappings: 'variable', discreteLinks: 'discrete link', connectors: 'connector', connectorTypes: 'connector type', samplingMethods: 'sampling method', busTypes: 'bus type',
  targets: 'software endpoint', signalBindings: 'name', configurations: 'configuration', symbolLists: 'list of names', dispositions: 'accepted warning',
};
/** How many fields of one person are named. */
const FIELDS_NAMED = 4;

type Obj = Record<string, unknown>;
const listOf = (p: StoredProject, collection: string): Obj[] => { const x = (p as unknown as Obj)[collection]; return Array.isArray(x) ? (x as Obj[]) : []; };
const byKey = (collection: string, xs: Obj[]) => new Map(xs.map((x) => [keyOf(collection, x) ?? '', x]));

function nameOf(collection: string, x: Obj, id: string, say: (text: string) => string): string {
  const text = (k: string) => (typeof x[k] === 'string' && x[k] !== '' ? x[k] as string : undefined);
  switch (collection) {
    case 'mappings': return `${text('variable') ?? 'without a name'} of ${say(text('device') ?? '')}`;
    case 'signalBindings': return `${text('path') ?? id} of ${say(text('device') ?? '')}`;
    case 'connectors': return `${text('ref') ?? id} of ${say(text('dev') ?? '')}`;
    case 'sourceNeeds': return `of ${say(text('signalId') ?? '')} at ${say(text('receiver') ?? '')}`;
    case 'dispositions': return `of ${text('item') ?? id}`;
    case 'discreteLinks': return say(text('bus') ?? id);
    default: return text('name') ?? text('label') ?? say(id);
  }
}

/** "description" for "Description", and "ID" and "LRU" as they are. */
const small = (label: string) => (/^\p{Lu}\p{Ll}/u.test(label) ? label[0].toLowerCase() + label.slice(1) : label);

/** One note for each record in which both changed something, and not the same: two fields can belong together, so it is said. */
function bothEdited(base: StoredProject, mine: StoredProject, theirs: StoredProject, merged: StoredProject, are: 'stored' | 'kept' = 'stored'): string[] {
  let words: ((text: string) => string) | undefined;
  const say = (text: string) => (words ??= inWords([mine, theirs, base].map(designOfStored)))(text);
  return Object.keys(WORD).flatMap((collection) => {
    const [was, own, other] = [base, mine, theirs].map((p) => listOf(p, collection));
    if (was === own || was === other || !was.length) return [];
    const [ours, stored] = [own, other].map((xs) => byKey(collection, xs));
    // A variable that got its path stands under another key.
    const [toOurs, toStored] = collection === 'mappings' ? [pairsOf(was, own), pairsOf(was, other)] : [new Map<string, string>(), new Map<string, string>()];
    return [...byKey(collection, was)].flatMap(([key, before]) => {
      const [a, b] = [ours.get(toOurs.get(key) ?? key), stored.get(toStored.get(key) ?? key)];
      if (!a || !b || a === before || b === before) return [];
      const [yours, others] = [diff(before, a), diff(before, b)];
      const only = (xs: Change[], ys: Change[]) => xs.filter((x) => !ys.some((y) => same(x.path, y.path) && same(x.after, y.after)));
      const fields = (xs: Change[]) => {
        const all = [...new Set(xs.map((c) => {
          const inside = c.path[0] === 'revisions' && c.path.length > 2 ? c.path.slice(2) : c.path;
          const { label } = labelled(c.path[0] === 'revisions' && c.path.length > 2 ? [collection, '', 'revisions', '', ...inside] : [collection, '', ...inside]);
          return small(say(label.replace(/^Revisions?\s*›?\s*/, '').replace(/^(?:Revision)?\s*›\s*/, '')));
        }))];
        return list(all.length > FIELDS_NAMED ? [...all.slice(0, FIELDS_NAMED), `${all.length - FIELDS_NAMED} more`] : all);
      };
      const [my, changed] = [only(yours, others), only(others, yours)];
      // Ours can be in a new revision, as the other person released this one. That has a note of its own.
      const held = listOf(merged, collection).find((x) => { const k = keyOf(collection, x); return k === keyOf(collection, b) || k === keyOf(collection, a); });
      const has = (c: Change) => same(valueAt(held, c.path), c.after);
      // Of a field that both changed, one was chosen. The other is not kept.
      const their = changed.filter((c) => has(c) || !my.some((x) => overlapping(x, c)));
      if (!my.length || !their.length || !my.every(has)) return [];
      const id = keyOf(collection, b) ?? key;
      const by = theirs.lastChanged?.[`${collection}/${id}`];
      const who = by && !same(by, base.lastChanged?.[`${collection}/${key}`]) ? by.by : 'someone else';
      return [`You and ${who} both edited the ${WORD[collection]} ${nameOf(collection, a, key, say)}. Both edits are ${are}: yours of ${fields(my)}, and the one by ${who} of ${fields(their)}.`];
    });
  });
}

/**
 * What a signal is cannot be changed in place once it is committed: another one takes its place then. Somebody committed a
 * new signal while we changed it, so that the one ID says two things now, and the form offers no way back.
 */
function committedMeanwhile(base: StoredProject, mine: StoredProject, theirs: StoredProject): string[] {
  if (base.signals === mine.signals || base.committed.signals === theirs.committed.signals) return [];
  const [early, was, fixed] = [base.committed.signals, base.signals, theirs.committed.signals].map((xs) => new Map(xs.map((s) => [s.id, s])));
  return mine.signals.flatMap((s) => {
    const [before, committed] = [was.get(s.id), fixed.get(s.id)];
    if (!before || before === s || !committed || early.has(s.id)) return [];
    const fields = SPEC.filter((k) => !same(before[k], s[k]) && !same(committed[k], s[k]));
    if (!fields.length) return [];
    return [`The signal ${s.name} was committed meanwhile, without your edit of ${list(fields.map((k) => small(labelled(['signals', '', k]).label)))}. Your edit is a pending change of a committed signal now. Look at it on Changes: commit it if nobody uses the committed values yet, or discard it there and replace the signal.`];
  });
}

// ---------------------------------------------------------------------------
// The short way

/**
 * Fields that a save may change without the full merge: nothing refers to them, no name or ID is in them, and no rule that
 * the merge asks holds them against another record. A field that is not here takes the full merge, which is slower and
 * never wrong. So one that is new in the model is not plain until somebody puts it here.
 */
export const PLAIN: { readonly [K in keyof InstanceDesign]?: InstanceDesign[K] extends readonly (infer X)[] | undefined ? readonly (keyof X)[] : never } = {
  // Not the type, the unit and the values of an enumeration: what a receiver expects is held against them.
  signals: ['description', 'range', 'resolution', 'min', 'max', 'rateHz', 'onChange', 'latencyMs', 'endToEndMs', 'accuracy', 'bandwidthHz', 'maxRate', 'owner', 'validWhen', 'staleAfter', 'valueOnLoss', 'positiveDirection'],
  subsystems: ['collapsed'],
  devices: ['title', 'supplier', 'hardwarePart', 'softwarePart', 'assuranceLevel', 'power', 'diagram'],
  buses: ['kind', 'bitRate', 'loadLimitPct', 'draft', 'color', 'fill', 'diagram'],
  deviceTypes: ['manufacturer', 'partNumber', 'revision'],
  realizations: ['note', 'rateNote'],
};
/** Single values that are as plain. */
const PLAIN_VALUES: ReadonlySet<string> = new Set(['commitDraft'] satisfies (keyof Project)[]);
/** Marks are made by the host on what is stored, so those of the page do not count, as in the full merge. */
const NOT_OURS: ReadonlySet<string> = new Set(['lastChanged'] satisfies (keyof Project)[]);

/** A record by its place: "signals/ICD-SIG-0611". */
type At = string;
interface Edits {
  records: Map<string, Map<string, { before: Obj; after: Obj }>>;
  values: Map<string, unknown>;
}

/** What `mine` changed, if all of it is plain. It adds, removes and moves nothing then. */
function plainEdits(base: StoredProject, mine: StoredProject): Edits | undefined {
  const edits: Edits = { records: new Map(), values: new Map() };
  const [a, b] = [base, mine] as unknown as [Obj, Obj];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[k] === b[k] || NOT_OURS.has(k)) continue;
    const [was, now] = [a[k], b[k]];
    const plain = PLAIN[k as keyof typeof PLAIN] as readonly string[] | undefined;
    if (!plain || !Array.isArray(was) || !Array.isArray(now)) {
      if (same(was, now)) continue;
      if (!PLAIN_VALUES.has(k)) return undefined;
      edits.values.set(k, now);
      continue;
    }
    if (was.length !== now.length) return undefined;
    const changed = new Map<string, { before: Obj; after: Obj }>();
    for (let i = 0; i < was.length; i++) {
      const [before, after] = [was[i], now[i]] as [Obj, Obj];
      if (before === after) continue;
      const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((f) => !same(before[f], after[f]));
      if (!fields.length) continue;
      const key = keyOf(k, before);
      if (key === undefined || changed.has(key) || !fields.every((f) => plain.includes(f))) return undefined;
      changed.set(key, { before, after });
    }
    if (changed.size) edits.records.set(k, changed);
  }
  return edits;
}

/** The records that these edits rest on: those changed, and those that they name. Each has to be in the version they are put on. */
export function needs(edits: Pick<Edits, 'records'>): Set<At> {
  const out = new Set<At>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') { const kind = /^ICD-(SIG|DEV|BUS|LRU|MSG)-\d+$/.exec(v)?.[1]; if (kind) out.add(`${OF_ID[kind]}/${v}`); } else if (typeof v === 'object' && v !== null) Object.values(v).forEach(walk);
  };
  for (const [collection, records] of edits.records) for (const [key, { after }] of records) { out.add(`${collection}/${key}`); walk(after); }
  return out;
}
const OF_ID: Record<string, string> = { SIG: 'signals', DEV: 'devices', BUS: 'buses', LRU: 'deviceTypes', MSG: 'messages' };

/**
 * The edits of `mine` put into `theirs`, where that is all that the full merge would do. Undefined where it may do or ask
 * anything else. It is no second rule: test/togetherShort.test.ts holds the two against each other.
 */
export function shortWay(base: StoredProject, mine: StoredProject, theirs: StoredProject): StoredProject | undefined {
  // Of a newer version, nothing is known about what it holds.
  if (theirs.integrationNewer !== undefined || base.integrationNewer !== theirs.integrationNewer) return undefined;
  const edits = plainEdits(base, mine);
  if (!edits) return undefined;
  const next = { ...theirs } as unknown as Obj;
  const [before, stored] = [base, theirs] as unknown as [Obj, Obj];
  for (const [k, value] of edits.values) {
    if (!same(before[k], stored[k])) return undefined;
    if (value === undefined) delete next[k]; else next[k] = value;
  }
  const there = new Map<string, Set<string | undefined>>();
  const keysIn = (collection: string) => { const had = there.get(collection) ?? new Set(listOf(theirs, collection).map((x) => keyOf(collection, x))); there.set(collection, had); return had; };
  for (const [collection, changed] of edits.records) {
    const [was, held] = [listOf(base, collection), listOf(theirs, collection)];
    // Two records with one key cannot be told apart, and the merge takes such a list as one value.
    if (new Set(was.map((x) => keyOf(collection, x))).size !== was.length || keysIn(collection).size !== held.length) return undefined;
    let put = 0;
    let differs = false;
    next[collection] = held.map((x) => {
      const edit = changed.get(keyOf(collection, x) ?? '');
      if (!edit) return x;
      put += 1;
      differs ||= x !== edit.before && !same(x, edit.before);
      return edit.after;
    });
    if (differs || put !== changed.size) return undefined;
  }
  // What `mine` names and had is gone there. What it names and never had is no fault of this save.
  const had = new Map<string, Set<string | undefined>>();
  for (const at of needs(edits)) {
    const [collection, key] = [at.slice(0, at.indexOf('/')), at.slice(at.indexOf('/') + 1)];
    if (keysIn(collection).has(key)) continue;
    const own = had.get(collection) ?? new Set(listOf(base, collection).map((x) => keyOf(collection, x)));
    had.set(collection, own);
    if (own.has(key)) return undefined;
  }
  // Of a damaged project with two messages of one ID the merge can say more.
  if (new Set(base.messages.map((m) => m.id)).size !== base.messages.length) return undefined;
  // What the full merge puts right or tells of in the stored version by itself is left to it.
  if (base.history !== theirs.history && missingFrom(base.history, theirs.history).length) return undefined;
  const project = next as unknown as StoredProject;
  const design = designOfStored(project);
  if (withoutDescription(mended(design), [designOfStored(mine), designOfStored(theirs)]) !== design) return undefined;
  if (withFreeCodes(base, theirs, project).notes.length) return undefined;
  return tidied(project);
}
