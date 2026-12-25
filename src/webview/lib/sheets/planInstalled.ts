import { carried } from '../bindings/follow';
import { recordsBehind } from '../../../storage/records';
import type { Bus, Frame, Message, Realization } from '../../model/types';
import { same } from '../diff';
import type { FrameAssignment, Note, PublishedMessage, Transmission } from '../instances/types';
import { moveFrames } from '../instances/settle';
import { plainName } from '../newSignal';
import { frameAddress } from '../frames';
import { addressNormal, addressProblem } from '../protocols';
import { list } from '../routing';
import { columnOf, sheetOf, type SheetKey } from './columns';
import { heldOf, heldText, revisionName, type Held } from './held';
import { formed, type Planner, type Rec, type Table } from './planner';
import { bareLayout, codeCells, layoutCells } from './planPhysical';

/**
 * What the rows about one LRU say where it shares definitions with others: which revision its messages are sent with,
 * which input takes what, from which port and in which encoding, and what it has set for itself. An import puts in what
 * the file says and nothing beside it. What then does not fit is for Checks to say, as with every other edit.
 */

const quiet = (r: Rec, sheet: SheetKey, key: string, was: string | undefined, to: string | undefined) => { r.details.push({ text: `${columnOf(sheet, key).heading}: ${was ?? 'nothing'} → ${to ?? 'nothing'}` }); };
const stays = (was: string | undefined) => (was === undefined ? 'It is not set.' : `It stays ${was}.`);

/** One cell that names a record or a part of one. Undefined when it says nothing new, or cannot be used, which is then told. */
function named(pl: Planner, r: Rec, key: string, was: string | undefined, find: (text: string) => { is: string } | { problem: string }, shown = was): { to: string | undefined } | undefined {
  const got = r.cells.get(key);
  if (!got) return undefined;
  const cannot = (why: string) => { pl.unread(r, columnOf(r.sheet, key), got.text, why.replace(/\.$/, ''), stays(shown)); return undefined; };
  if ('bad' in got) return cannot(got.bad);
  if ('none' in got) { if (was === undefined) return undefined; quiet(r, r.sheet, key, shown, undefined); return { to: undefined }; }
  if (got.value === was) return undefined;
  const hit = find(String(got.value));
  if ('problem' in hit) return cannot(hit.problem);
  if (hit.is === was) return undefined;
  quiet(r, r.sheet, key, shown, got.text.trim());
  return { to: hit.is };
}

// ---------------------------------------------------------------------------
// Messages

/** The messages of the file that are sent with a definition that has rows of its own. */
export class Published {
  readonly held: Held;
  /** New ones, which have no definition to be made for them. */
  readonly made = new Set<string>();
  private readonly to = new Map<string, Partial<Pick<PublishedMessage, 'definition' | 'code'>>>();
  constructor(private readonly pl: Planner) { this.held = heldOf(pl.q); }

  /** Which message a row is about. Those of several LRUs have one name, so an ID says it alone, and so it does beside others that are new in the file. */
  identify(r: Rec, t: Table<Message>) {
    const { pl, held } = this;
    const twins = t.named.get(plainName(pl.text(r, 'name') ?? '')) ?? [];
    const alone = formed('message', pl.text(r, 'id')) && (r.cells.has('definition') || (twins.length > 0 && twins.every((x) => !held.message.has(x))));
    return pl.identify(r, 'message', alone ? { all: t.all, named: new Map() } : t, twins.some((x) => held.why.has(x)));
  }
  /** Whether the row is for here. */
  has(r: Rec, id: string) { return r.cells.has('definition') || this.held.why.has(id); }

  /** What belongs to the message of one LRU, whether or not its definition is shared. */
  own(r: Rec, id: string): boolean {
    const { pl, held } = this;
    const was = held.message.get(id);
    const output = named(pl, r, 'output', was?.output, (x) => pl.find('output', x));
    const code = named(pl, r, 'code', was?.code, (x) => (/^\w+$/.test(x) ? { is: x } : { problem: 'it can have only letters, digits and underscores' }));
    if (output) pl.later.outputs.set(id, output.to);
    if (code) this.to.set(id, { ...this.to.get(id), code: code.to });
    return !!output || !!code;
  }

  row(r: Rec, id: string, t: Table<Message>): boolean {
    const { pl, held } = this;
    const was = held.message.get(id);
    const given = r.cells.get('definition');
    const name = pl.nameIn(r);
    if (given && !('value' in given)) pl.unread(r, columnOf('messages', 'definition'), given.text, 'none' in given ? 'a message needs a definition' : given.bad, stays(was?.definition));
    const hit = given && 'value' in given ? pl.find('revision', given.value as string) : was ? { is: was.definition } : { problem: 'Definition revision ID cannot be read, and a new message needs it.' };
    if ('problem' in hit) { pl.out(r, name, hit.problem, was && id); return false; }
    const revision = held.revision.get(hit.is);
    const subsystem = pl.text(r, 'subsystemId');
    const home = subsystem === undefined ? undefined : pl.find('subsystem', subsystem);
    const about = pl.text(r, 'description');
    const differ = [
      ...(pl.text(r, 'name') !== undefined && plainName(pl.text(r, 'name')!) !== plainName(revision?.name ?? id) ? ['name'] : []),
      ...(home && !('is' in home && home.is === revision?.subsystemId) ? ['subsystemId'] : []), ...(about !== undefined && about !== (revision?.description ?? '').trim() ? ['description'] : []),
    ].map((k) => columnOf('messages', k).heading);
    if (differ.length && !given) { pl.out(r, name, heldText(held.why.get(id)!), id); return false; }
    if (differ.length) pl.notes.push({ what: 'Values that belong to the message definition', place: r.place, text: `${name}: ${list(differ)} ${differ.length === 1 ? 'is' : 'are'} not that of ${revisionName(revision)}. The definition holds. Change it on the sheet Message definitions.` });
    const moved = was !== undefined && was.definition !== hit.is;
    if (was && r.empty.includes('definition')) r.details.push({ text: `Definition revision ID is empty in the file and stays that of ${revisionName(revision)}.` });
    if (moved) quiet(r, 'messages', 'definition', revisionName(held.revision.get(was.definition)) ?? was.definition, revisionName(revision));
    if (!was || moved) this.to.set(id, { definition: hit.is });
    const own = this.own(r, id);
    pl.tell(r, !was ? 'new' : moved || own ? 'changed' : 'same', `${revision?.name ?? name}${was ? pl.sender(id) : ''}`, id);
    if (!was) { this.made.add(id); pl.enter(t, id, revision?.name, { ...revision!, id }); }
    return true;
  }

  /** `order` is that of the file, for the new ones. */
  apply(order: string[]) {
    if (!this.to.size) return;
    this.pl.change((next) => {
      const at = new Map(next.messages.map((m) => [m.id, m]));
      const left = new Set<string>();
      for (const [id, x] of this.to) {
        const m = at.get(id);
        if (!m) { next.messages.push({ id, definition: x.definition!, ...(x.code ? { code: x.code } : {}) }); continue; }
        if (x.definition !== undefined) { if (!this.held.why.has(id)) left.add(m.definition); m.definition = x.definition; }
        if ('code' in x) { if (x.code === undefined) delete m.code; else m.code = x.code; }
      }
      // The definition that only this message had goes with it.
      const used = new Set(next.messages.map((m) => m.definition));
      next.definitions = next.definitions.filter((x) => !x.revisions.every((r) => left.has(r.id) && !used.has(r.id)));
      const place = new Map(order.map((id, i) => [id, i]));
      const old = next.messages.filter((m) => this.held.message.has(m.id));
      next.messages = [...old, ...next.messages.filter((m) => !this.held.message.has(m.id)).sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0))];
    });
  }
}

// ---------------------------------------------------------------------------
// Inputs

type Taken = { messageId: string; device: string; input: string | undefined };
/** Which input of the receiver takes a message, and who had it before. */
export class Inputs {
  private readonly subscriptions: Map<string, { id: string; messageId: string; device: string; input?: string }>;
  private readonly pins: Map<string, { id: string; name: string }[]>;
  /** What the file says of the input of every other receiver. */
  private readonly said = new Set<string>();
  private readonly ended: { from: string; to: Taken }[] = [];
  constructor(private readonly pl: Planner) {
    const d = recordsBehind(pl.q);
    this.subscriptions = new Map(d.subscriptions.map((s) => [`${s.messageId}|${s.device}`, s]));
    this.pins = new Map(d.interfaces.flatMap((x) => x.revisions.map((r) => [r.id, r.inputs] as const)));
    for (const r of pl.all('routing')) {
      if (!r.cells.has('input')) continue;
      const m = pl.pick(r, 'message', 'messageId', 'message');
      for (const x of pl.value<string[]>(r, 'lru') ?? []) { const d = pl.find('lru', x); if (m && 'is' in m && 'is' in d) this.said.add(`${m.is}|${this.uid(d.is)}`); }
    }
  }
  private uid(name: string) { return this.pl.q.devices.find((d) => d.id === name)?.uid ?? name; }

  /** What a row makes of the inputs of its receivers. */
  row(r: Rec, messageId: string, receivers: string[]): Taken[] {
    if (!r.cells.has('input')) return [];
    return receivers.flatMap((name) => {
      const x = this.pl.q.devices.find((d) => d.id === name)!;
      const device = x.uid ?? x.id;
      const inputs = this.pins.get(x.interfaceRevision ?? '') ?? [];
      const was = this.subscriptions.get(`${messageId}|${device}`)?.input;
      const got = named(this.pl, r, 'input', was, (text) => {
        const known = this.pl.find('input', text);
        // One by ID can be of another revision, as after an upgrade that was not finished. Checks says so.
        if ('is' in known) return known;
        const hits = inputs.filter((i) => i.name.toLowerCase() === text.toLowerCase());
        return hits.length === 1 ? { is: hits[0].id } : { problem: inputs.length ? `the interface of ${name} has ${hits.length ? 'several inputs' : 'no input'} of this name` : `${name} has no interface, so it has no inputs` };
      }, inputs.find((i) => i.id === was)?.name);
      return got ? [{ messageId, device, input: got.to }] : [];
    });
  }
  /** Another source that the input has in the project, where the file does not speak of it. */
  holder({ messageId, device, input }: Taken) {
    return input === undefined ? undefined : [...this.subscriptions.values()].find((s) => s.device === device && s.input === input && s.messageId !== messageId && !this.said.has(`${s.messageId}|${device}`));
  }
  end(from: { id: string; messageId: string }, to: Taken) { this.ended.push({ from: from.id, to }); this.pl.instead.set(`${from.messageId}|${to.device}`, to.messageId); }
  take(xs: Taken[]) { for (const x of xs) this.pl.later.inputs.set(`${x.messageId}|${x.device}`, x); }

  /** Once the roles are in. The variables of a source that another one takes the place of go along, as on the screens. */
  apply() {
    const { inputs, outputs } = this.pl.later;
    if (!inputs.size && !outputs.size) return;
    const moved = new Map<string, string>();
    this.pl.change((next) => {
      for (const m of next.messages) if (outputs.has(m.id)) { const x = outputs.get(m.id); if (x === undefined) delete m.output; else m.output = x; }
      for (const s of next.subscriptions) { const x = inputs.get(`${s.messageId}|${s.device}`); if (!x) continue; if (x.input === undefined) delete s.input; else s.input = x.input; }
      for (const { from, to } of this.ended) { const s = next.subscriptions.find((x) => x.messageId === to.messageId && x.device === to.device); if (!s) continue; moved.set(from, s.id); for (const m of next.mappings) if (m.subscriptionId === from) m.subscriptionId = s.id; }
    });
    this.pl.q = carried(this.pl.q, { subscriptions: moved });
  }
}

// ---------------------------------------------------------------------------
// Transmissions and frames

/** From which port and in which encoding. */
export interface Way { port?: { to: string | undefined }; encoding?: { to: string | undefined } }

export function wayOf(pl: Planner, r: Rec, messageId: string, id: string, was: Realization | undefined): Way {
  if (!r.cells.has('port') && !r.cells.has('encoding')) return {};
  const { message } = heldOf(pl.q);
  const now = was && recordsBehind(pl.q).realizations.find((x) => x.id === id);
  const m = message.get(messageId);
  const device = pl.q.devices.find((d) => (d.uid ?? d.id) === m?.publisher);
  const port = named(pl, r, 'port', now?.port, (x) => portOf(device, x), device?.ports.find((x) => x.id === now?.port)?.name);
  const encoding = named(pl, r, 'encoding', now?.encodingId, (x) => pl.find('encoding', x));
  return { ...(port ? { port } : {}), ...(encoding ? { encoding } : {}) };
}
function portOf(device: { id: string; ports: { id?: string; name: string }[] } | undefined, text: string): { is: string } | { problem: string } {
  if (!device) return { problem: 'nobody publishes the message' };
  const hits = device.ports.filter((x) => x.name.toLowerCase() === text.toLowerCase());
  const one = hits.length === 1 ? hits[0] : device.ports.find((x) => x.id === text);
  return one?.id === undefined ? { problem: `${device.id} has ${hits.length ? 'several ports' : 'no port'} of this name` } : { is: one.id };
}

/** `made` are the new ones. Where their definition has one encoding, that is the one. */
export function setWays(pl: Planner, ways: Map<string, Way>, made: string[]) {
  const { why, message, revision } = made.length ? heldOf(pl.q) : { why: undefined, message: undefined, revision: undefined };
  for (const r of made.length ? recordsBehind(pl.q).realizations : []) {
    if (!made.includes(r.id) || r.channels || ways.get(r.id)?.encoding || !why?.has(r.messageId)) continue;
    const all = revision!.get(message!.get(r.messageId)!.definition)?.encodings ?? [];
    if (all.length === 1) ways.set(r.id, { ...ways.get(r.id), encoding: { to: all[0].id } });
    else if (all.length) pl.notes.push({ what: 'Transmissions without frames', place: columnOf('transmissions', 'encoding').heading, text: `${r.id}: its message definition has ${all.length} encodings, and the file does not say which one.` });
  }
  if (!ways.size) return;
  pl.change((next) => {
    for (const r of next.realizations) {
      const x = ways.get(r.id);
      if (x?.port) { if (x.port.to === undefined) delete r.port; else r.port = x.port.to; }
      if (x?.encoding) { if (x.encoding.to === undefined) delete r.encodingId; else r.encodingId = x.encoding.to; }
    }
  });
}

/** The frames of messages whose definition has rows of its own: which shared frame each is, and what is set here. */
export class OwnFrames {
  readonly held: Held;
  readonly transmissions: Map<string, Transmission>;
  /** The frames of each encoding, in whichever revision. */
  private readonly shared = new Map<string, Set<string>>();
  private readonly to = new Map<string, FrameAssignment[]>();
  constructor(private readonly pl: Planner) {
    this.held = heldOf(pl.q);
    this.transmissions = new Map(recordsBehind(pl.q).realizations.map((r) => [r.id, r]));
    for (const e of [...this.held.revision.values()].flatMap((x) => x.encodings)) this.shared.set(e.id, new Set([...(this.shared.get(e.id) ?? []), ...e.frames.map((f) => f.id)]));
  }
  private of(id: string) { return this.to.get(id) ?? this.transmissions.get(id)!.frames; }
  set(id: string, f: FrameAssignment) { const all = this.of(id); this.to.set(id, all.some((x) => x.id === f.id) ? all.map((x) => (x.id === f.id ? f : x)) : [...all, f]); }
  apply() { if (this.to.size) this.pl.change((next) => { for (const r of next.realizations) { const x = this.to.get(r.id); if (x) r.frames = x; } }); }

  /** One row of the sheet Frames. Gives the ID of the frame when the row is taken. */
  row(r: Rec, real: Realization, bus: Bus, name: string, likely: Frame | undefined): string | undefined {
    const { pl, held } = this;
    const given = pl.text(r, 'id');
    const address = pl.text(r, 'address');
    const other = (was: Partial<Frame>) => address !== undefined && addressNormal(bus, address) !== addressNormal(bus, frameAddress(bus, was as Frame) ?? '');
    if (!r.cells.has('of')) {
      const why = heldText(held.why.get(real.messageId)!);
      const was = real.frames.find((f) => f.id === given) ?? (given?.startsWith(`${real.id}-F`) ? undefined : likely);
      const f = was && pl.fill(r, was, was, (c) => c.key !== 'address', false);
      if (!was || f!.changed || other(was)) { pl.out(r, name, why, was?.id ?? given); return undefined; }
      pl.tell(r, 'same', name, was.id);
      return was.id;
    }
    // A transmission can still be in an encoding that its revision has no more. Checks says so.
    const shared = this.shared.get(this.transmissions.get(real.id)?.encodingId ?? '');
    const said = pl.text(r, 'of');
    const all = this.of(real.id);
    const hit = said === undefined ? { problem: 'Definition frame ID cannot be read.' } : all.some((f) => f.id === given && f.of === said) ? { is: said } : pl.find('sharedFrame', said);
    if ('problem' in hit) { pl.out(r, name, hit.problem, given); return undefined; }
    if (!all.some((f) => f.of === hit.is) && !shared?.has(hit.is)) { pl.out(r, name, `The encoding that ${real.id} is sent in has no frame ${hit.is}.`, given); return undefined; }
    const twin = all.find((f) => f.of === hit.is);
    const was = all.find((f) => f.id === given) ?? twin;
    if (twin && was !== twin) { pl.out(r, name, `${twin.id} is this frame of the definition already.`, given); return undefined; }
    const fits = !was && !!given?.startsWith(`${real.id}-F`) && /^\d{1,9}$/.test(given.slice(real.id.length + 2)) && !pl.used.has(given);
    const id = was?.id ?? (fits ? given! : pl.counted((n) => `${real.id}-F${n}`));
    pl.used.add(id);
    if (given !== undefined && given !== id) { pl.call('frame', given, id); r.details.push({ text: `${given} is ${id} in the project.` }); }

    const before = (was ?? {}) as Partial<Frame>;
    let changed = !was || was.of !== hit.is;
    const wrong = address === undefined ? undefined : addressProblem(bus, address);
    const why = wrong?.status === 'known' ? wrong.value : wrong?.status === 'none' ? `Frames on ${bus.name} have no ID` : undefined;
    if (why) { pl.unread(r, columnOf('frames', 'address'), address!, why.replace(/\.$/, ''), stays(before.address)); r.cells = new Map(r.cells); r.cells.delete('address'); }
    const flat = pl.fill<Frame>(r, before as Frame, { ...before, id, of: hit.is } as Frame, (c) => !c.path?.startsWith('layout.'), false);
    let next = codeCells(pl, r, before, flat.next, name);
    changed ||= flat.changed;
    const unit = r.cells.get('layout.unit');
    if (unit && 'none' in unit) {
      if (next.layout) { const { layout: _own, ...rest } = next; next = rest; changed = true; r.details.push({ text: 'Its own layout → that of the definition' }); }
    } else { const x = drawn(pl, r, before, next, name); next = x.next; changed ||= x.changed; }
    pl.tell(r, !was ? 'new' : changed ? 'changed' : 'same', address ? `${name}, ${address}` : name, id);
    if (changed) this.set(real.id, next as FrameAssignment);
    return id;
  }
}

/** The layout of a frame of which no bus is known, or which is not that of the definition: made where the file says how long it is. */
export function drawn(pl: Planner, r: Rec, was: Partial<Frame>, next: Frame, name: string, exact = true): { next: Frame; changed: boolean } {
  if (next.layout) return layoutCells(pl, r, was, next, name);
  if (!sheetOf(r.sheet).columns.some((c) => c.path?.startsWith('layout.') && r.cells.has(c.key))) return { next, changed: false };
  const [unit, total] = [pl.value<'bit' | 'byte'>(r, 'layout.unit'), pl.value<number>(r, 'layout.total')];
  if (unit === undefined || total === undefined) { pl.notes.push({ what: 'Layouts that could not be made', place: r.place, text: `${name}: Positions in and Layout length are needed for it.` }); return { next, changed: false }; }
  return { next: layoutCells(pl, r, undefined, { ...next, layout: bareLayout(unit, total, exact) }, name).next, changed: true };
}

/** Gives every transmission that the file moved to other frames an entry for each of them, as an upgrade does. */
export function align(pl: Planner) {
  if (pl.q.records === pl.base.records) return;
  const [now, before] = [heldOf(pl.q), heldOf(pl.base)];
  const old = new Map(recordsBehind(pl.base).realizations.map((r) => [r.id, r]));
  const encodingOf = (h: Held, r: Transmission) => h.revision.get(h.message.get(r.messageId)?.definition ?? '')?.encodings.find((e) => e.id === r.encodingId);
  const open = new Set(recordsBehind(pl.q).realizations.filter((r) => {
    if (r.encodingId === undefined || !now.message.has(r.messageId)) return false;
    const [is, was] = [encodingOf(now, r), old.get(r.id)];
    return !(is && same(is.frames.map((f) => f.id), r.frames.map((f) => f.of))) && !(was && same(was, r) && same(encodingOf(before, was)?.frames.map((f) => f.id), is?.frames.map((f) => f.id)));
  }).map((r) => r.id));
  if (!open.size) return;
  const notes: Note[] = [];
  pl.change((next, newId) => { for (const r of next.realizations) { const to = open.has(r.id) && now.revision.get(next.messages.find((m) => m.id === r.messageId)!.definition); if (to) moveFrames(next, r, to, newId, notes); } });
  pl.notes.push(...notes.map((n) => ({ what: 'Frames that do not fit the message definition', place: n.record, text: n.text })));
}

// ---------------------------------------------------------------------------

export function paths(pl: Planner) {
  if (!pl.has('paths')) return;
  const d = recordsBehind(pl.q);
  const add = new Map<string, { realizationId: string; port: string }[]>();
  for (const r of pl.recs('paths', (x) => sheetOf('paths').own.map((k) => plainName(pl.text(x, k) ?? '')).join('|'))) {
    const shown = pl.nameIn(r);
    const [m, l, t] = [pl.pick(r, 'message', 'messageId', 'message') ?? { problem: 'It does not say which message it is about.' }, pl.find('lru', pl.text(r, 'lru') ?? ''), pl.find('transmission', pl.text(r, 'transmission') ?? '')];
    const bad = [m, l, t].find((x) => 'problem' in x) as { problem: string } | undefined;
    if (bad) { pl.out(r, shown, bad.problem); continue; }
    const [message, name, realizationId] = [m, l, t].map((x) => (x as { is: string }).is);
    const device = pl.q.devices.find((x) => x.id === name)!;
    const s = d.subscriptions.find((x) => x.messageId === message && x.device === (device.uid ?? device.id));
    const port = portOf(device, pl.text(r, 'port') ?? '');
    const real = pl.q.realizations.find((x) => x.id === realizationId)!;
    const why = !s ? `${name} does not receive this message.` : 'problem' in port ? `${port.problem}.` : undefined;
    if (why) { pl.out(r, shown, why); continue; }
    const now = add.get(s!.id) ?? s!.bindings ?? [];
    const path = { realizationId, port: (port as { is: string }).is };
    if (now.some((b) => same(b, path))) { pl.tell(r, 'same', shown); continue; }
    if (real.messageId !== message) { pl.out(r, shown, `${realizationId} does not carry this message.`); continue; }
    add.set(s!.id, [...now, path]);
    pl.tell(r, 'new', shown);
  }
  if (add.size) pl.change((next) => { for (const s of next.subscriptions) { const x = add.get(s.id); if (x) s.bindings = x; } });
}
