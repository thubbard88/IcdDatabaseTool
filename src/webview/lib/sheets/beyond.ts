import { keptDesign } from '../../../storage/records';
import type { Project } from '../../model/types';
import { definitionRevision } from '../instances/values';
import { plainName } from '../newSignal';
import { list, plural } from '../routing';
import { isShared, severalSources } from '../sources';
import type { SheetKey } from './columns';

/**
 * What the sheets have no columns for: definitions that several LRUs send, their revisions, interfaces, and the source of
 * an input. A project that has any of it is not exported, as the file would not say so. An import leaves such records as
 * they are.
 */

function parts(p: Project) {
  const d = keptDesign(p);
  const definitions = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, x] as const)));
  const why = new Map<string, string>();
  for (const m of d.messages) {
    const [x, r] = [definitions.get(m.definition), definitionRevision(d, m.definition)];
    const reason = isShared(p, m.id) ? 'Several LRUs send this message definition' : r?.released ? 'The definition of this message is released' : (x?.revisions.length ?? 1) > 1 ? 'The definition of this message has several revisions'
      : m.output || d.subscriptions.some((s) => s.messageId === m.id && s.input) ? 'An interface has this message' : undefined;
    if (reason) why.set(m.id, reason);
  }
  const lrus = new Map<string, string>();
  for (const x of p.devices) {
    if (d.devices.some((y) => y.id === x.uid && y.interfaceRevision)) lrus.set(x.id, 'This LRU has an interface');
    else if (severalSources(p, x.id).size) lrus.set(x.id, 'This LRU reads one message definition from several LRUs');
  }
  return { d, why, lrus };
}

/** Why the project cannot be exported, or nothing. */
export function notInSheets(p: Project): string | undefined {
  const { d, why, lrus } = parts(p);
  const names = (reason: string) => [...new Set(p.messages.filter((m) => why.get(m.id) === reason).map((m) => m.name))];
  const some = (xs: string[]) => list(xs.length > 5 ? [...xs.slice(0, 5), `${xs.length - 5} more`] : xs);
  const shared = names('Several LRUs send this message definition');
  const revised = [...names('The definition of this message is released'), ...names('The definition of this message has several revisions')];
  const several = p.devices.filter((x) => severalSources(p, x.id).size).map((x) => x.id);
  const grouped = d.devices.filter((x) => x.redundancy).map((x) => x.name ?? x.id);
  const bound = d.subscriptions.filter((s) => s.bindings?.length).length;
  const has = [
    ...(d.interfaces.length ? [`${plural(d.interfaces.length, 'interface')}`] : []),
    ...(shared.length ? [`definitions that several LRUs send (${some(shared)})`] : []),
    ...(revised.length ? [`definitions with revisions (${some(revised)})`] : []),
    ...(several.length ? [`LRUs that read one definition from several sources (${some(several)})`] : []),
    ...(grouped.length ? [`redundant groups (${some(grouped)})`] : []),
    ...(bound ? [`receivers that are bound to ports (${bound})`] : []),
  ];
  return has.length || lrus.size ? `A spreadsheet cannot say everything this project has: ${has.join('; ')}. A file without it would be wrong, so none is made.` : undefined;
}

/** The columns that say which message a row is about, and which LRU. */
const MESSAGE = ['messageId', 'message', 'transmission', 'frame', 'channel'];
const OF_MESSAGE: Partial<Record<SheetKey, string[]>> = {
  messages: ['id', 'name'], members: MESSAGE, requirements: ['of'], routing: MESSAGE, transmissions: ['id', ...MESSAGE], frames: ['id', ...MESSAGE], fields: MESSAGE, channels: ['id', ...MESSAGE], ends: MESSAGE, figures: MESSAGE,
};
const OF_LRU: Partial<Record<SheetKey, string[]>> = { lrus: ['id', 'name'], ports: ['lru'], routing: ['lru'], software: ['lru'] };

/** By sheet and by what a row calls its record, why the row is left out. */
export function guardOf(p: Project): (sheet: SheetKey, cells: (key: string) => string[]) => string | undefined {
  const { why, lrus } = parts(p);
  const named = new Map<string, string>();
  for (const m of p.messages) { const reason = why.get(m.id); if (reason) for (const x of [m.id, m.name]) named.set(plainName(x), reason); }
  for (const r of p.realizations) { const reason = why.get(r.messageId); if (reason) for (const x of [r.id, ...r.frames.map((f) => f.id), ...(r.channels ?? []).map((c) => c.id)]) named.set(plainName(x), reason); }
  const devices = new Map(p.devices.flatMap((x) => { const reason = lrus.get(x.id); return reason ? [x.id, ...(x.uid ? [x.uid] : [])].map((k) => [plainName(k), reason] as const) : []; }));
  return (sheet, cells) => {
    const found = ([[OF_MESSAGE, named], [OF_LRU, devices]] as const).flatMap(([columns, of]) => (columns[sheet] ?? []).flatMap(cells).flatMap((x) => of.get(plainName(x)) ?? []));
    return found.length ? `${found[0]}, which a spreadsheet cannot say. It stays as it is.` : undefined;
  };
}

/** The signals of messages that an import leaves alone. A new one cannot take their place there. */
export function heldSignals(p: Project): ReadonlySet<string> {
  const { why } = parts(p);
  return new Set(p.messages.flatMap((m) => (why.has(m.id) ? m.signalIds : [])));
}

/** What an import may not have touched, to compare it before and after. */
export function untouchable(p: Project, base: Project): unknown {
  const { why, lrus } = parts(base);
  const d = keptDesign(p);
  const used = new Set(keptDesign(base).messages.filter((m) => why.has(m.id)).map((m) => m.definition));
  const ids = new Set(base.devices.filter((x) => lrus.has(x.id)).map((x) => x.uid));
  return [
    d.interfaces, d.definitions.filter((x) => x.revisions.some((r) => used.has(r.id) || r.released) || x.revisions.length > 1), d.messages.filter((m) => why.has(m.id)), d.realizations.filter((r) => why.has(r.messageId)),
    d.subscriptions.filter((s) => why.has(s.messageId) || ids.has(s.device)), d.devices.filter((x) => ids.has(x.id)), d.mappings.filter((m) => lrus.has(m.device)),
  ];
}
