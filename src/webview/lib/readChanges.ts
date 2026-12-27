import { designRead, keptDesign, type AnyDesign } from '../../storage/records';
import type { Design, Project } from '../../core/model/types';
import { groupChanges, type ChangedItem } from './changes';
import { DESIGN_KEYS } from '../../storage/validate';
import { diff, keyOf, valueAt, type Change } from './diff';
import type { InstanceDesign, PublishedMessage, Subscription, UnplacedRole } from './instances/types';

/**
 * Changes of records in terms of what is read of them: messages, who has a role in each, and what each is sent in. A
 * changed definition is a change of every message that uses it, and a changed frame of every transmission that sends it.
 * A message that goes to another revision is changed by all that differs between the two, and an interface is of the LRUs
 * that have it, with what they publish. What delivery goes by and no such value shows, such as the port of an input, is a
 * change by the name it has in the record.
 * For whatever follows a change to the LRUs and signals it reaches.
 */
export function readChanges(p: Project, items: ChangedItem[], before: AnyDesign = p.committed, after: AnyDesign = p): ChangedItem[] {
  const sides = [keptDesign(before), keptDesign(after)] as const;
  const seen = new Set<string>();
  const changes = items.flatMap((i) => i.changes).flatMap((c) => translated(c, sides)).flatMap((c) => diff(c.before, c.after, c.path)).filter((c) => { const key = c.path.join('/'); return !seen.has(key) && !!seen.add(key); });
  // A record that came or went says everything about itself.
  const whole = new Set(changes.filter((c) => c.path.length === 2).map((c) => c.path.join('/')));
  const left = changes.filter((c) => c.path.length === 2 || !whole.has(c.path.slice(0, 2).join('/')));
  return groupChanges(sides[0], sides[1], inOrder(left, sides.map(designRead) as [Design, Design]), p, 0);
}

/** Those of which nothing is read, so that whatever follows from `readChanges` is silent about them. */
export function notRead(items: ChangedItem[], before: AnyDesign, after: AnyDesign): ChangedItem[] {
  const sides = [keptDesign(before), keptDesign(after)] as const;
  return items.filter((i) => !i.changes.some((c) => translated(c, sides).some((x) => diff(x.before, x.after, x.path).length)));
}

/** As a comparison of the two designs gives them: by collection, what was there before in its order, then what came. */
function inOrder(changes: Change[], [was, is]: [Design, Design]): Change[] {
  const lists = new Map<string, Map<string, number>>();
  const place = ([collection, id]: string[]) => {
    let known = lists.get(collection);
    if (!known) {
      const ids = [was, is].flatMap((d) => { const held = d[collection as keyof Design] ?? []; return Array.isArray(held) ? held.map((x) => keyOf(collection, x) ?? '') : Object.keys(held); });
      lists.set(collection, known = new Map(ids.map((x, i) => [x, i] as const).reverse()));
    }
    return known.get(id) ?? -1;
  };
  const collections = (c: Change) => (DESIGN_KEYS as readonly string[]).indexOf(c.path[0]);
  return changes.map((c) => ({ c, at: [collections(c), place(c.path)] })).sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]).map((x) => x.c);
}

type Sides = readonly [InstanceDesign, InstanceDesign];
const by = (m: PublishedMessage | undefined) => m?.publishersToSettle ?? (m?.publisher === undefined ? [] : [m.publisher]);
const change = (path: string[], c: Pick<Change, 'before' | 'after'>): Change => ({ path, ...(c.before === undefined ? {} : { before: c.before }), ...(c.after === undefined ? {} : { after: c.after }) });

function translated(c: Change, sides: Sides): Change[] {
  const [collection, id, ...rest] = c.path;
  const reads = sides.map(designRead) as [Design, Design];
  type Sent = Design['realizations'][number] | undefined;
  /** The message, or the realization, as each side reads it. */
  const messagesRead = (key: string) => reads.map((d) => d.messages.find((x) => x.id === key));
  const sent = (key: string): [Sent, Sent] => [reads[0].realizations.find((x) => x.id === key), reads[1].realizations.find((x) => x.id === key)];
  const message = (m: string): Change => { const [was, is] = messagesRead(m); return change(['messages', m], { before: was, after: is }); };
  /** What is read at a place on each side. A value can go from one record to another and still read the same. */
  const asReadAt = (path: string[]): Change => change(path, { before: valueAt(reads[0], path), after: valueAt(reads[1], path) });
  const rowOf = (d: Design, m: string) => (Object.hasOwn(d.roles, m) ? d.roles[m] : undefined);
  const roles = (messageId: string, was: Record<string, unknown>, is: Record<string, unknown>): Change[] =>
    // A message that came or went did so with its whole row.
    (!rowOf(reads[0], messageId) || !rowOf(reads[1], messageId)) && (rowOf(reads[0], messageId) || rowOf(reads[1], messageId)) ? [change(['roles', messageId], { before: rowOf(reads[0], messageId), after: rowOf(reads[1], messageId) })] :
    [...new Set([...Object.keys(was), ...Object.keys(is)])].map((x) => asReadAt(['roles', messageId, x]));
  /** A message with what it is sent in, where it went from one definition revision to another. */
  const moved = (m: string): Change[] => {
    const [was, is] = sides.map((d) => d.messages.find((x) => x.id === m));
    if (!was || !is || was.definition === is.definition) return [message(m)];
    const called = (d: InstanceDesign, id: string) => { const r = d.definitions.flatMap((x) => x.revisions).find((x) => x.id === id); return r ? `${r.name} ${r.label}` : id; };
    const senders = [...new Set(sides.flatMap((d) => d.realizations.filter((r) => r.messageId === m).map((r) => r.id)))];
    // Said also when the two are alike: whoever reads it has to accept the other revision.
    return [message(m), change(['messages', m, 'definition'], { before: called(sides[0], was.definition), after: called(sides[1], is.definition) }), ...senders.map((r) => { const [x, y] = sent(r); return change(['realizations', r], { before: x, after: y }); })];
  };
  switch (collection) {
    case 'definitions': {
      const owners = sides.flatMap((d) => (id === undefined ? d.definitions : d.definitions.filter((x) => x.id === id)));
      const [, revision, ...inside] = rest;
      const revisions = new Set(revision === undefined ? owners.flatMap((x) => x.revisions.map((r) => r.id)) : [revision]);
      const users = [...new Set(sides.flatMap((d) => d.messages.filter((m) => revisions.has(m.definition)).map((m) => m.id)))];
      if (!inside.length) return users.flatMap(moved);
      if (inside[0] !== 'encodings') return users.map((m) => change(['messages', m, ...inside], c));
      const [, encoding, , shared, ...value] = inside;
      const senders = [...new Set(sides.flatMap((d) => d.realizations.filter((r) => users.includes(r.messageId) && (encoding === undefined || r.encodingId === encoding)).map((r) => r.id)))];
      return senders.flatMap((r): Change[] => {
        const [was, is] = sent(r);
        if (!was || !is) return [change(['realizations', r], { before: was, after: is })];
        if (shared === undefined) return [change(['realizations', r, 'frames'], { before: was.frames, after: is.frames })];
        const frames = [...new Set(sides.flatMap((d) => d.realizations.filter((x) => x.id === r).flatMap((x) => x.frames.filter((f) => f.of === shared).map((f) => f.id))))];
        return frames.map((f) => (value.length ? asReadAt(['realizations', r, 'frames', f, ...value]) : change(['realizations', r, 'frames', f], { before: was.frames.find((x) => x.id === f), after: is.frames.find((x) => x.id === f) })));
      });
    }
    case 'messages': {
      if (id === undefined) return [];
      const [was, is] = sides.map((d) => d.messages.find((m) => m.id === id));
      const publishers = roles(id, Object.fromEntries(by(was).map((x) => [x, 'P'])), Object.fromEntries(by(is).map((x) => [x, 'P'])));
      if (was && is && rest.length && rest[0] !== 'definition') return rest[0] === 'publisher' || rest[0] === 'publishersToSettle' ? publishers : [c, ...publishers];
      return [...moved(id), ...publishers];
    }
    case 'subscriptions': {
      const about = sides.flatMap((d) => (id === undefined ? d.subscriptions : d.subscriptions.filter((s) => s.id === id)));
      // The same receiver by another input, or by other paths.
      if (rest.length && about.length === 2) return [change(['roles', about[1].messageId, about[1].device, ...rest], c)];
      const has = (d: InstanceDesign, s: Subscription) => (d.subscriptions.some((x) => x.messageId === s.messageId && x.device === s.device) ? 'S' : undefined);
      return about.flatMap((s) => roles(s.messageId, { [s.device]: has(sides[0], s) }, { [s.device]: has(sides[1], s) }));
    }
    case 'unplaced': {
      const rows = (d: InstanceDesign) => (d.unplaced ?? []).filter((u): u is UnplacedRole & { device: string } => u.device !== undefined);
      const of = (d: InstanceDesign, m: string) => Object.fromEntries(rows(d).filter((u) => u.messageId === m).map((u) => [u.device, u.role]));
      return [...new Set(sides.flatMap((d) => rows(d).map((u) => u.messageId)))].flatMap((m) => roles(m, of(sides[0], m), of(sides[1], m)));
    }
    case 'realizations': {
      if (id === undefined) return [c];
      const [was, is] = sent(id);
      if (!was || !is || !rest.length) return [change(['realizations', id], { before: was, after: is })];
      if (rest[0] === 'encodingId') return [change(['realizations', id, 'frames'], { before: was.frames, after: is.frames })];
      if (rest[0] === 'frames' && rest.length === 2) return [change(c.path, { before: was.frames.find((f) => f.id === rest[1]), after: is.frames.find((f) => f.id === rest[1]) })];
      if (rest[0] === 'port') return [c];
      return rest[0] === 'frames' && rest[2] === 'of' ? [] : [asReadAt(c.path)];
    }
    case 'interfaces': {
      const owners = sides.flatMap((d) => (id === undefined ? d.interfaces : d.interfaces.filter((x) => x.id === id)));
      const [, revision, ...inside] = rest;
      const revisions = new Set(revision === undefined ? owners.flatMap((x) => x.revisions.map((r) => r.id)) : [revision]);
      const called = (d: InstanceDesign, r: string | undefined) => { const x = d.interfaces.flatMap((y) => y.revisions).find((y) => y.id === r); return x ? `${x.name} ${x.label}` : r; };
      const users = [...new Set(sides.flatMap((d) => d.devices.filter((x) => x.interfaceRevision !== undefined && revisions.has(x.interfaceRevision)).map((x) => x.id)))];
      return users.flatMap((lru): Change[] => {
        const [was, is] = sides.map((d) => d.devices.find((x) => x.id === lru));
        // One that came or went says so itself, with everything it publishes.
        if (!was || !is) return [change(['devices', lru], { before: was, after: is })];
        const sends = [...new Set(sides.flatMap((d) => d.messages.filter((m) => m.publisher === lru).map((m) => m.id)))].flatMap(moved);
        return [was.interfaceRevision === is.interfaceRevision ? change(['devices', lru, 'interfaceRevision', ...inside], c) : change(['devices', lru, 'interfaceRevision'], { before: called(sides[0], was.interfaceRevision), after: called(sides[1], is.interfaceRevision) }), ...sends];
      });
    }
    default: return [c];
  }
}
