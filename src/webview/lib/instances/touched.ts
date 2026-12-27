import { recordsBehind } from '../../../storage/records';
import type { Device, Project } from '../../../core/model/types';
import { allTargets } from '../bindings/data';
import { bindingsInUse, setAside, variablesAside } from '../bindings/follow';
import { pathsOfLru, placeRecords, type NameRecord, type SignalPath } from '../bindings/paths';
import { idOf, whereText } from '../bindings/resolve/values';
import { deliveriesOf, type Delivery, type ValueRow } from '../delivered';
import { availability } from '../eligibility';
import { placeOf } from '../frames';
import { position } from '../layout';
import { messageById, realizationsOf, signalById } from '../lookup';
import { once } from '../once';
import { withBusTypes } from '../../../core/protocols';
import { canonical } from '../sha256';
import { discreteEnds } from '../bindings/discretes';
import { signalVariables } from '../discreteVariables';

/**
 * What an edit touches, per installed LRU (issue 326): its paths, the names on them, and what it could no longer
 * subscribe to. It compares the project as it is with the project as the very edit leaves it, tried on a copy. Which paths
 * there are, which names are set aside and what is available are asked of the rules that say so everywhere else.
 */

export interface TouchedPath {
  key: string;
  /** "Sends [Mach] on ICD-PHY-0001-F1 on A429-TX3" */
  text: string;
  state: 'stays' | 'goes' | 'new';
  /** Before and after, where a calculation that exists gives both. */
  values: string[];
  /** It goes, or something of it newly falls short of the need. */
  flagged: boolean;
}
export interface TouchedName {
  text: string;
  /** Set aside by this edit: its path would not be there any more. */
  aside: boolean;
}
export interface TouchedLru {
  /** Permanent ID. */
  id: string;
  name: string;
  paths: TouchedPath[];
  bindings: TouchedName[];
  /** Subscriptions that are there and could not be made any more, each with the reason. */
  unavailable: string[];
}

/** What is said of a message, its transmissions, its roles and its signals. An edit that changes none of it does not touch it. */
const said = once((p: Project) => {
  const out = new Map<string, string>();
  for (const m of p.messages) out.set(m.id, canonical([m, realizationsOf(p, m.id), p.roles[m.id] ?? {}, m.signalIds.map((id) => signalById(p, id))]));
  return out;
});
export const touchedMessages = (p: Project, q: Project): Set<string> => {
  const [a, b] = [said(p), said(q)];
  return new Set([...a.keys(), ...b.keys()].filter((id) => a.get(id) !== b.get(id)));
};

const deviceOf = once((p: Project) => new Map(p.devices.flatMap((d): [string, Device][] => [[d.id, d], [idOf(d), d]])));

const rowsAt = once((_p: Project) => new Map<string, Delivery[]>());
function deliveryAt(p: Project, x: SignalPath): Delivery | undefined {
  const all = rowsAt(p);
  const key = `${x.messageId} ${x.signalId}`;
  let own = all.get(key);
  if (!own) {
    const s = signalById(p, x.signalId);
    all.set(key, own = s ? withBusTypes(p.busTypes, () => deliveriesOf(p, x.messageId, s)) : []);
  }
  return own.find((d) => d.key === x.frameId);
}

const bits = (d: Delivery | undefined, signalId: string) => {
  const at = placeOf(d?.frame?.layout, signalId);
  return at && d?.frame?.layout ? position(d.frame.layout, at.field) : undefined;
};

/** What the calculations of a delivery say differently afterwards. */
function changed(p: Project, q: Project, was: SignalPath, is: SignalPath): { values: string[]; short: boolean } {
  const [a, b] = [deliveryAt(p, was), deliveryAt(q, is)];
  const before = new Map(a?.rows.map((r): [ValueRow['key'] | string, ValueRow] => [r.label, r]));
  const values: string[] = [];
  let short = false;
  for (const now of b?.rows ?? []) {
    const old = before.get(now.label);
    if (old && old.sent === now.sent && old.verdict === now.verdict && old.text === now.text) continue;
    values.push(`${now.label}: ${old?.sent ?? 'not stated'} → ${now.sent ?? 'not stated'}. ${now.text}`);
    if (now.verdict === 'fails') short = true;
  }
  const [x, y] = [bits(a, was.signalId), bits(b, is.signalId)];
  if (x !== y) values.push(`Position: ${x ?? 'none'} → ${y ?? 'none'}.`);
  return { values, short };
}

const nameKey = (x: Name) => x.id ?? canonical([x.device, x.signalId ?? x.discreteId, x.subscriptionId ?? null, x.frameId ?? null, x.port ?? null, x.variable ?? x.path]);
type Name = NameRecord & { id?: string; variable?: string; path?: string; discreteId?: string };
/** The names that are set aside, by key. */
const asideIn = once((p: Project) => new Map([...setAside(p), ...variablesAside(p)].map((x) => [nameKey(x.binding as Name), x.binding as Name])));
const targetNames = once((p: Project) => new Map(allTargets(p).map((t) => [t.id, t.name ?? t.id])));
function nameText(p: Project, x: Name): string {
  const signal = x.discreteId !== undefined ? discreteEnds(p).get(x.discreteId)?.discrete.name ?? x.discreteId : x.signalId === undefined ? '' : signalById(p, x.signalId)?.name ?? x.signalId;
  return x.target === undefined ? `Software variable ${x.variable || '(not named)'} for ${signal}` : `${targetNames(p).get(x.target) ?? x.target} binding ${x.path || '(not named)'} for ${signal}`;
}

/**
 * The installed LRUs that the edit from `p` to `q` touches. `also` are LRUs that are listed whether or not anything of
 * theirs differs, such as those chosen for an upgrade, by permanent ID. Those with something to look at come first.
 */
export function touchedBy(p: Project, q: Project, also: readonly string[] = []): TouchedLru[] {
  const messages = touchedMessages(p, q);
  const [was, now] = [deviceOf(p), deviceOf(q)];
  const chosen = new Set(also);
  const lrus = new Set(also);
  for (const side of [p, q]) {
    for (const id of messages) for (const name of Object.keys(side.roles[id] ?? {})) { const d = deviceOf(side).get(name); if (d) lrus.add(idOf(d)); }
  }
  const subscriptions = new Map<string, { id: string; messageId: string; device: string }[]>();
  for (const s of recordsBehind(p).subscriptions) {
    const d = was.get(s.device);
    if (!d || !(messages.has(s.messageId) || chosen.has(idOf(d)))) continue;
    subscriptions.set(idOf(d), [...(subscriptions.get(idOf(d)) ?? []), s]);
    lrus.add(idOf(d));
  }
  const still = new Set(recordsBehind(q).subscriptions.map((s) => s.id));
  const [asideBefore, asideAfter] = [asideIn(p), asideIn(q)];
  const newlyAside = new Map<string, Name[]>();
  for (const [key, x] of asideAfter) {
    if (asideBefore.has(key)) continue;
    const d = was.get(x.device) ?? now.get(x.device);
    const id = d ? idOf(d) : x.device;
    newlyAside.set(id, [...(newlyAside.get(id) ?? []), x]);
    lrus.add(id);
  }
  const on = [placeRecords(p, bindingsInUse(p) as readonly Name[]).on, placeRecords(p, signalVariables(p) as readonly Name[]).on];

  const out = [...lrus].flatMap((id): TouchedLru[] => {
    const device = was.get(id) ?? now.get(id);
    if (!device) return [];
    const own = (side: Project) => new Map(pathsOfLru(side, id).flatMap(({ value, paths }) => paths.filter((x) => messages.has(x.messageId)).map((x) => [x.key, { x, signal: value.signal.name, sends: x.subscriptionId === undefined }] as const)));
    const [before, after] = [own(p), own(q)];
    const unavailable = (subscriptions.get(id) ?? []).flatMap((s) => {
      const name = messageById(p, s.messageId)?.name ?? s.messageId;
      if (!still.has(s.id)) return [`${name} is taken off.`];
      const to = now.get(id)?.id;
      if (!to || !availability(p, device.id, s.messageId).available) return [];
      const there = availability(q, to, s.messageId);
      return there.available ? [] : [`${name}: ${there.reasons.map((r) => r.text).join(' ') || 'it is not there any more.'}`];
    });
    const paths = [...new Set([...before.keys(), ...after.keys()])].map((key): TouchedPath => {
      const [a, b] = [before.get(key), after.get(key)];
      const { x, signal, sends } = (b ?? a)!;
      const state = !b ? 'goes' as const : !a ? 'new' as const : 'stays' as const;
      const found = a && b ? changed(p, q, a.x, b.x) : { values: [], short: false };
      return { key, text: `${sends ? 'Sends' : 'Receives'} ${signal} in ${whereText(x)}`, state, values: found.values, flagged: state === 'goes' || found.short };
    });
    const gone = new Set((newlyAside.get(id) ?? []).map(nameKey));
    const bindings: TouchedName[] = [...(newlyAside.get(id) ?? []).map((x) => ({ text: nameText(p, x), aside: true }))];
    const seen = new Set(gone);
    for (const key of before.keys()) {
      for (const x of on.flatMap((index) => index.get(key) ?? [])) {
        if (seen.has(nameKey(x))) continue;
        seen.add(nameKey(x));
        bindings.push({ text: nameText(p, x), aside: false });
      }
    }
    return [{ id, name: (now.get(id) ?? device).id, paths: paths.sort((a, b) => Number(b.flagged) - Number(a.flagged)), bindings, unavailable }];
  });
  const weight = (x: TouchedLru) => (x.unavailable.length || x.bindings.some((b) => b.aside) || x.paths.some((y) => y.flagged) ? 0 : 1);
  return out.sort((a, b) => weight(a) - weight(b) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** What an edit reaches of one LRU: who receives what it sends and is touched, and the names that the review counts for it. */
export interface Reach { receivers: number; names: number }

/** For each of `ids`, by the list that the review shows (`touchedBy`), so that the numbers agree. */
export function reachOfEach(p: Project, q: Project, ids: readonly string[]): Map<string, Reach> {
  const listed = new Map(touchedBy(p, q, ids).map((x) => [x.id, x]));
  const messages = touchedMessages(p, q);
  const records = [recordsBehind(p), recordsBehind(q)];
  return new Map(ids.map((id) => {
    const sent = new Set(records.flatMap((r) => r.messages.filter((m) => m.publisher === id && messages.has(m.id)).map((m) => m.id)));
    const receivers = new Set(records.flatMap((r) => r.subscriptions.filter((s) => sent.has(s.messageId) && s.device !== id && listed.has(s.device)).map((s) => s.device)));
    return [id, { receivers: receivers.size, names: listed.get(id)?.bindings.length ?? 0 }];
  }));
}
