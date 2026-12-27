import type { Design, Frame } from '../../../core/model/types';
import { frameCodeName } from '../codegen';
import { canonical } from '../sha256';
import { edit } from './edit';
import { toMessages } from './form';
import { revisionUses } from './revisions';
import { codeFor, noteReaders } from './settle';
import type { DefinitionRevision, Edited, Encoding, EncodingFrame, FrameAssignment, InstanceDesign, NewId, Note, PublishedMessage, Setting, Transmission } from './types';
import { configurable, definitionRevision, deviceName, deviceOf, effectiveFrame, fieldsOf, messageLabel, messageOf, setHere, SETTINGS, sharedFrame } from './values';

/**
 * Lets messages that say the same share one definition, and gives one of them a definition of its own again.
 *
 * A person picks the messages; a name never does. What differs is set on the installation where that is permitted, and
 * otherwise stands in the way and says why. What the calculations of today read is the same before and after, apart from
 * the names that the comparison lists. That is not left to the rules here: both forms are worked out and compared.
 */

/** Stands for an encoding: keep the one that this transmission has, and add it to the shared definition. */
export const KEEP_ENCODING = 'keep';
export interface Consolidation {
  /** The message whose definition the others take over. */
  into: string;
  messages: string[];
  /** The encoding of the shared definition for a transmission, by its ID, or KEEP_ENCODING. Needed where there is not exactly one way. */
  encodings?: Record<string, string>;
  /** What the interface lets each of them set, where it is known which one they get. */
  permitted?: Setting[];
}

export interface Difference {
  /** The message that is to share the definition. */
  message: string;
  /** The message, transmission or frame it is about. */
  record: string;
  /** "signals", "encoding", or a value such as "address". */
  what: string;
  own?: unknown;
  shared?: unknown;
  outcome: 'set here' | 'renamed' | 'encoding added' | 'in the way';
  text: string;
}
export interface Renamed {
  /** The message, the frame, or the transmission on an analog link. */
  record: string;
  before: string;
  after: string;
}
export interface Comparison {
  differences: Difference[];
  /** Every name that changes, in the workbench and in generated code. */
  names: Renamed[];
  /** Why it cannot be done as it stands. Empty when it can. */
  problems: string[];
}

const same = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null);
/** What a definition says beside its name, which may differ, and its encodings, which are compared one by one. */
const WORDS: Record<string, string> = { signalIds: 'signals', subsystemId: 'subsystem', aside: 'older values' };
const contentOf = (r: DefinitionRevision): Record<string, unknown> => {
  const { id: _id, label: _label, state: _state, released: _released, basedOn: _basedOn, origin: _origin, name: _name, encodings: _encodings, ...rest } = r;
  return rest;
};
/** The name in code is a name, and not part of the layout. */
const valueFor = (f: Frame, k: string): unknown => {
  if (k !== 'code' || !f.code) return (f as unknown as Record<string, unknown>)[k];
  const { name: _name, ...rest } = f.code;
  return rest;
};

/** Which shared frame each frame is, or undefined when that cannot be told: one to one, by label, by address, or by what they carry. */
function pairs(own: Frame[], shared: EncodingFrame[]): EncodingFrame[] | undefined {
  if (own.length !== shared.length || !own.length) return undefined;
  if (own.length === 1) return [shared[0]];
  for (const key of [(f: Frame) => f.label, (f: Frame) => f.address, (f: Frame) => (f.signalIds || f.layout ? canonical([f.signalIds ?? null, f.layout ?? null]) : undefined)]) {
    const [a, b] = [own.map(key), shared.map(key)];
    if (a.every((x) => x !== undefined && b.includes(x)) && new Set(a).size === a.length) return a.map((x) => shared[b.indexOf(x)]);
  }
  return undefined;
}

/** The encodings that a transmission could use: those sent on the same kind of bus whose frames can be told. The one that says exactly the same goes first. */
function encodingsFor(d: InstanceDesign, bus: string, own: Frame[], to: DefinitionRevision): Encoding[] {
  const protocol = (id: string) => d.buses.find((b) => b.id === id)?.protocol;
  const users = new Set(d.messages.filter((m) => m.definition === to.id).map((m) => m.id));
  const fits = to.encodings.filter((e) => pairs(own, e.frames) && d.realizations.some((r) => users.has(r.messageId) && r.encodingId === e.id && protocol(r.bus) === protocol(bus)));
  const bare = (f: Frame) => ({ ...f, id: '' });
  const exact = fits.filter((e) => same(own.map(bare), pairs(own, e.frames)!.map(bare)));
  return exact.length === 1 ? exact : fits;
}

/** The name of every message, and of every frame and analog link that has one in code, by ID. With the bus, on which names in code have to differ. */
function namesOf(design: Design, d: InstanceDesign): Map<string, { name: string; bus?: string }> {
  const out = new Map<string, { name: string; bus?: string }>();
  for (const m of design.messages) if (!out.has(m.id)) out.set(m.id, { name: m.name });
  // An analog link names its struct after the message, and ends it in the code of the instance.
  for (const r of design.realizations) if (r.channels?.length) { const code = messageOf(d, r.messageId)?.code; out.set(r.id, { name: (out.get(r.messageId)?.name ?? r.messageId) + (code ? `_${code}` : ''), bus: r.bus }); }
  for (const r of design.realizations) for (const f of r.frames) if (f.code) out.set(f.id, { name: frameCodeName(r, f, out.get(r.messageId)?.name ?? r.messageId), bus: r.bus });
  return out;
}
/** The design without the names of the given messages and of their frames in code. */
const unnamed = (design: Design, ids: Set<string>): string => canonical({
  ...design,
  messages: design.messages.map((m) => (ids.has(m.id) ? { ...m, name: '' } : m)),
  realizations: design.realizations.map((r) => (ids.has(r.messageId) ? { ...r, frames: r.frames.map((f) => (f.code ? { ...f, code: { ...f.code, name: '' } } : f)) } : r)),
});

/** Working revisions that nothing uses any more go, and with the last one the definition. */
function removeUnused(d: InstanceDesign, revisions: string[]): void {
  const gone = new Set(revisions.filter((id) => definitionRevision(d, id)?.state === 'working' && !revisionUses(d, id).length));
  for (const x of d.definitions) x.revisions = x.revisions.filter((r) => !gone.has(r.id));
  d.definitions = d.definitions.filter((x) => x.revisions.length);
}

/** Changes `d`, and says everything that differs. With a problem `d` is of no use afterwards. */
function work(d: InstanceDesign, x: Consolidation, newId: NewId, notes: Note[]): Comparison {
  const differences: Difference[] = [];
  const problems: string[] = [];
  const base = messageOf(d, x.into);
  const to = base && definitionRevision(d, base.definition);
  if (!base || !to) return { differences, names: [], problems: [`There is no message ${x.into} with a definition.`] };
  const ids = [...new Set(x.messages)].filter((id) => id !== x.into);
  if (!ids.length) return { differences, names: [], problems: ['Choose at least two messages.'] };
  const before = toMessages(d);
  const was = namesOf(before, d);
  const left: string[] = [];

  const share = (m: PublishedMessage, from: DefinitionRevision) => {
    const label = messageLabel(d, m);
    const device = deviceOf(d, m.publisher)!;
    const say = (difference: Omit<Difference, 'message'>) => {
      differences.push({ message: m.id, ...difference });
      if (difference.outcome === 'in the way') problems.push(difference.text);
    };

    if (from.name !== to.name) say({ record: m.id, what: 'name', own: from.name, shared: to.name, outcome: 'renamed', text: `${label} gets the name ${to.name}.` });
    const [own, shared] = [contentOf(from), contentOf(to)];
    for (const k of new Set([...Object.keys(own), ...Object.keys(shared)])) {
      const what = Object.hasOwn(WORDS, k) ? WORDS[k] : k;
      if (!same(own[k], shared[k])) say({ record: m.id, what, own: own[k], shared: shared[k], outcome: 'in the way', text: `${label} and ${messageLabel(d, base)} differ in ${what}. Make them the same first.` });
    }

    const sent = d.realizations.filter((r) => r.messageId === m.id && r.frames.length);
    const frames = new Map(sent.map((r) => [r.id, r.frames.map((f) => effectiveFrame(d, r, f))]));
    m.definition = to.id;
    left.push(from.id);
    const permitted = x.permitted ?? configurable(d, m);
    let renamed = from.name !== to.name;

    const put = (r: Transmission, now: Frame[], encoding: Encoding) => {
      const pair = pairs(now, encoding.frames);
      if (!pair) { say({ record: r.id, what: 'encoding', own: now, shared: encoding.frames, outcome: 'in the way', text: `The frames of ${r.id} cannot be told from those of ${encoding.id}. Choose another encoding, or keep its own.` }); return; }
      r.encodingId = encoding.id;
      r.frames = now.map((f, i): FrameAssignment => {
        const other = pair[i];
        const out: FrameAssignment = { id: f.id, of: other.id };
        if (f.code?.name !== other.code?.name) renamed = true;
        const settable = new Set<string>(SETTINGS.flatMap((s) => fieldsOf(s)));
        for (const k of new Set([...Object.keys(f), ...Object.keys(other)])) {
          if (k === 'id' || settable.has(k) || same(valueFor(f, k), valueFor(other, k))) continue;
          say({ record: f.id, what: k, own: valueFor(f, k), shared: valueFor(other, k), outcome: 'in the way', text: `${f.id} differs in ${k}, which no LRU can set for itself. Make it the same first, or keep its own encoding.` });
        }
        for (const s of SETTINGS) {
          const fields = fieldsOf(s);
          const differ = fields.filter((k) => !same(valueFor(f, k), valueFor(other, k)));
          if (!differ.length) continue;
          // A value can be replaced by another one here, but not by none.
          const none = fields.filter((k) => f[k] === undefined && other[k] !== undefined);
          const outcome = none.length || !permitted.includes(s) ? 'in the way' : 'set here';
          for (const k of differ) {
            const text = outcome === 'set here' ? `${f.id} keeps its own ${k}.`
              : none.length ? `${f.id} has no ${none.join(' and ')}, and ${encoding.id} has one. State it first, or keep its own encoding.`
                : `${f.id} has its own ${s}. ${configurable(d, m).includes(s) ? OTHER_PERMITS : whyNot(d, device.id, s, to)}`;
            say({ record: f.id, what: k, own: valueFor(f, k), shared: valueFor(other, k), outcome, text });
          }
          // A layout is taken whole. Of the others only what differs, so that the rest goes on following the definition.
          if (outcome === 'set here') Object.assign(out, Object.fromEntries((s === 'layout' ? fields : differ).filter((k) => f[k] !== undefined).map((k) => [k, f[k]])));
        }
        return out;
      });
    };

    for (const r of sent) {
      const now = frames.get(r.id)!;
      if (now.some((f) => !f)) { say({ record: r.id, what: 'encoding', outcome: 'in the way', text: `${r.id} uses an encoding that its definition does not have. Choose another first.` }); continue; }
      const known = now as Frame[];
      const choice = x.encodings && Object.hasOwn(x.encodings, r.id) ? x.encodings[r.id] : undefined;
      if (choice === KEEP_ENCODING) {
        if (to.state === 'released') { say({ record: r.id, what: 'encoding', own: known, outcome: 'in the way', text: `${to.name} ${to.label} is released, so no encoding can be added to it. Make a new revision first.` }); continue; }
        const id = newId('encoding', d.definitions.find((y) => y.revisions.includes(to))!.id);
        const added = { id, frames: known.map((f) => ({ ...structuredClone(f), id: newId('encodingFrame', id) })) };
        to.encodings.push(added);
        r.encodingId = id;
        r.frames = known.map((f, i) => ({ id: f.id, of: added.frames[i].id }));
        say({ record: r.id, what: 'encoding', own: id, outcome: 'encoding added', text: `${r.id} keeps its encoding, which is added to ${to.name} ${to.label}.` });
        continue;
      }
      const ways = choice === undefined ? encodingsFor(d, r.bus, known, to) : to.encodings.filter((e) => e.id === choice);
      if (ways.length === 1) put(r, known, ways[0]);
      else say({ record: r.id, what: 'encoding', own: known, shared: ways.map((e) => e.id), outcome: 'in the way', text: ways.length ? `${r.id} could use ${ways.map((e) => e.id).join(' or ')}. Choose which.` : `${to.name} ${to.label} has no encoding that fits ${r.id}. Choose one, or keep its own.` });
    }
    // Its names change in any case, so they now say whose they are. Otherwise all of them stay.
    if (renamed && m.code === undefined) m.code = codeFor(d, device);
  };

  const publishers = new Set([base.publisher]);
  if (base.publisher === undefined) problems.push(`${messageLabel(d, base)} has no publisher. Choose one first.`);
  for (const id of ids) {
    const m = messageOf(d, id);
    const from = m && definitionRevision(d, m.definition);
    if (!m || !from) { problems.push(`There is no message ${id} with a definition.`); continue; }
    const label = messageLabel(d, m);
    if (m.publisher === undefined || !deviceOf(d, m.publisher)) problems.push(`${label} has no publisher. Choose one first.`);
    else if (publishers.has(m.publisher)) problems.push(`${deviceName(d, m.publisher)} publishes two of these messages. Each LRU can publish one of them.`);
    else if (from === to) problems.push(`${label} shares the definition already.`);
    else if (deviceOf(d, m.publisher)!.interfaceRevision !== undefined) problems.push(`The description of ${deviceName(d, m.publisher)} says which definition ${label} has. Change the description, or take it off first.`);
    else share(m, from);
    publishers.add(m.publisher);
  }

  const names: Renamed[] = [];
  if (!problems.length) {
    removeUnused(d, left);
    noteReaders(d, d.subscriptions.filter((s) => ids.includes(s.messageId)), notes);
    const after = toMessages(d);
    const is = namesOf(after, d);
    for (const [record, { name }] of is) if (was.has(record) && was.get(record)!.name !== name) names.push({ record, before: was.get(record)!.name, after: name });
    const twins = (all: typeof was) => { const seen = new Map<string, string[]>(); for (const [id, n] of all) if (n.bus !== undefined) { const k = JSON.stringify([n.bus, n.name]); seen.set(k, [...(seen.get(k) ?? []), id]); } return [...seen.values()].filter((v) => v.length > 1).flat(); };
    const had = new Set(twins(was));
    const clash = twins(is).filter((id) => !had.has(id));
    if (clash.length) problems.push(`${clash.join(' and ')} would have one name in code on one bus.`);
    // The rules above are to make this true. If one of them misses something, nothing is changed.
    if (unnamed(before, new Set(ids)) !== unnamed(after, new Set(ids))) problems.push('This would change more than names, so it is not done.');
  }
  return { differences, names, problems };
}

const OTHER_PERMITS = 'Another description permits that, and the one that they are to share does not.';
/** The values that an LRU has of its own where it follows this definition already, as one whose interface was taken off. */
export const ownValues = (d: InstanceDesign, m: PublishedMessage, permitted: Setting[]): Difference[] => d.realizations.filter((r) => r.messageId === m.id).flatMap((r) => r.frames.flatMap((f) => setHere(f).flatMap((s) => {
  const outcome = permitted.includes(s) ? 'set here' : 'in the way';
  return fieldsOf(s).filter((k) => f[k] !== undefined).map((k): Difference => ({
    message: m.id, record: f.id, what: k, own: f[k], shared: sharedFrame(d, r, f)?.[k], outcome,
    text: outcome === 'set here' ? `${f.id} keeps its own ${k}.` : `${f.id} has its own ${s}. The description that they are to share does not permit that.`,
  }));
})));

/** What to do so that an LRU may set a value of its own, in words. */
function whyNot(d: InstanceDesign, id: string, s: Setting, to: DefinitionRevision): string {
  const name = deviceName(d, id);
  if (deviceOf(d, id)?.typeId === undefined) return `${name} has no LRU type, so no description can permit it. Choose its hardware first.`;
  return `No description for the hardware of ${name} lets an LRU set the ${s} of ${to.name} ${to.label}. Make one, or permit it there.`;
}

/** Everything that differs, and what would become of it. For the person to see before anything is done. */
export function compareForConsolidation(d: InstanceDesign, x: Consolidation): Comparison {
  let n = 0;
  return work(structuredClone(d), x, (kind) => `new ${kind} ${++n}`, []);
}
/** The messages then share the definition of the first. They keep their IDs, transmissions, frame IDs and subscriptions. */
export const consolidate = (d: InstanceDesign, x: Consolidation, newId: NewId): Edited => edit(d, (next, notes) => work(next, x, newId, notes).problems);

/** Gives one message a definition of its own again, with the values that it has now. Nothing else changes, no name either. */
export const separate = (d: InstanceDesign, messageId: string, newId: NewId): Edited => edit(d, (next, notes) => {
  const m = messageOf(next, messageId);
  const from = m && definitionRevision(next, m.definition);
  if (!m || !from) return [`There is no message ${messageId} with a definition.`];
  if (m.output !== undefined || deviceOf(next, m.publisher)?.interfaceRevision !== undefined) return [`The description of ${deviceName(next, m.publisher ?? '')} says which definition ${messageLabel(next, m)} has. Take the description off first.`];
  if (!next.messages.some((x) => x !== m && x.definition === from.id) && revisionUses(next, from.id).length === 1) return [`${messageLabel(next, m)} has a definition of its own already.`];
  const before = canonical(toMessages(next));

  const id = newId('definition');
  const encodings: Encoding[] = [];
  for (const r of next.realizations.filter((x) => x.messageId === m.id && x.frames.length)) {
    const now = r.frames.map((f) => effectiveFrame(next, r, f));
    if (now.some((f) => !f)) return [`${r.id} uses an encoding that its definition does not have. Choose another first.`];
    const encoding = newId('encoding', id);
    const frames = (now as Frame[]).map((f) => ({ ...structuredClone(f), id: newId('encodingFrame', encoding) }));
    encodings.push({ id: encoding, frames });
    r.encodingId = encoding;
    r.frames = r.frames.map((f, i) => ({ id: f.id, of: frames[i].id }));
  }
  const revision = newId('revision', id);
  next.definitions.push({ id, revisions: [{ ...structuredClone(contentOf(from)), name: from.name, id: revision, label: '1', state: 'working', encodings } as DefinitionRevision] });
  m.definition = revision;
  noteReaders(next, next.subscriptions.filter((s) => s.messageId === m.id), notes);
  return canonical(toMessages(next)) === before ? [] : ['This would change what is sent, so it is not done.'];
});
