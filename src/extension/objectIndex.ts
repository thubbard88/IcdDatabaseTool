import { named } from '../storage/names';
import { frameAddress, frameName } from '../webview/lib/frames';
import { endpointsOf } from '../webview/lib/ports';
import { screenOf, withBusTypes } from '../webview/lib/protocols';
import { formerIds } from '../webview/lib/requirementIds';
import { plural } from '../webview/lib/routing';
import { aboutSignal, signalNumber, signalRequirements } from '../webview/lib/requirements';
import type { Target } from '../webview/lib/router';
import { pinOf, revisionIn, sharedOf, type Revised } from '../webview/lib/sharedRecords';
import { placeOfName, softwareNames, whereOf } from '../webview/lib/softwareNames';
import { calledWithSource, sourceOf } from '../webview/lib/sources';
import type { Bus, Message, Project, Requirement, Signal } from '../webview/model/types';

/** Everything in a project that has a place in the workbench, for Find Object. Pure: knows nothing of the editor. */

export type Kind = 'Device' | 'Bus' | 'Message' | 'Signal' | 'Port' | 'Frame' | 'Discrete' | 'Requirement' | 'Definition' | 'Interface' | 'Variable' | 'Simulation signal';

/** Where the workbench shows a record. */
export interface Place {
  screen: string;
  param?: string;
  target?: Target;
}

export interface Entry {
  /** Made from permanent IDs, so that it finds the same record after a rename, and none after a deletion. */
  key: string;
  kind: Kind;
  name: string;
  id: string;
  /** Where it is in the project: "CAN-A › AirData_Status". Tells records of one name apart. */
  parent: string;
  place: Place;
  /** The item in the side bar that stands for it, or for what holds it. */
  node?: string;
}

export interface Found {
  /** The best matches, best first. */
  shown: Entry[];
  /** How many there are in all. */
  total: number;
  /** Set when the generated requirements of only some of the signals were looked through. */
  partial?: boolean;
}

export interface ObjectIndex {
  size: number;
  search(text: string, limit?: number): Found;
  /** `shared`: more than one record has this ID, which a Git merge can bring about. No address tells them apart. */
  get(key: string): Entry | 'shared' | undefined;
}

export const FIRST = 50;
/** Generated requirements are written when asked for, as every signal has some twenty. This many signals at a time. */
const WRITTEN = 25;

const some = (xs: string[], none: string) => (xs.length ? xs.slice(0, 2).join(', ') + (xs.length > 2 ? ` and ${xs.length - 2} more` : '') : none);
const wordsIn = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

interface Row {
  entry: Entry;
  name: string;
  /** Name and ID, and then with everything else, in lower case. */
  own: string;
  all: string;
}

const rowOf = (entry: Entry, more = ''): Row => {
  const name = entry.name.toLowerCase();
  const own = `${name}\n${entry.id.toLowerCase()}`;
  return { entry, name, own, all: `${own}\n${entry.kind.toLowerCase()}\n${entry.parent.toLowerCase()}\n${more.toLowerCase()}` };
};

const LEVELS = 6;
/** How well a row that holds every word fits: 0 is the very record, 5 one that only belongs to what was typed. */
function level({ entry, name, own }: Row, whole: string, words: string[]): number {
  const id = entry.id.toLowerCase();
  const bare = name.replace(/^\[|\]$/g, '');
  if (name === whole || bare === whole || id === whole) return 0;
  if (name.startsWith(whole) || bare.startsWith(whole) || id.startsWith(whole)) return 1;
  const at = own.indexOf(whole);
  if (at > 0) return /[a-z0-9]/.test(own[at - 1]) ? 3 : 2;
  return words.every((w) => own.includes(w)) ? 4 : 5;
}

/** The best of the rows, in the order they were given where they are as good. */
function best(rows: Row[], text: string, words: string[], limit: number): Found {
  if (!words.length) return { shown: rows.slice(0, limit).map((r) => r.entry), total: rows.length };
  const whole = text.trim().toLowerCase();
  const levels: Row[][] = Array.from({ length: LEVELS }, () => []);
  let total = 0;
  for (const row of rows) {
    if (!words.every((w) => row.all.includes(w))) continue;
    total += 1;
    const into = levels[level(row, whole, words)];
    if (into.length < limit) into.push(row);
  }
  return { shown: levels.flat().slice(0, limit).map((r) => r.entry), total };
}

export function objectIndex(stored: Project): ObjectIndex {
  const p = named(stored);
  return withBusTypes(p.busTypes, () => build(p));
}

function build(p: Project): ObjectIndex {
  const buses = new Map(p.buses.map((b) => [b.name, b]));
  const messages = new Map(p.messages.map((m) => [m.id, m]));
  const signals = new Map(p.signals.map((s) => [s.id, s]));
  const subsystems = new Map(p.subsystems.map((s) => [s.id, s.name]));
  const uids = new Map(p.devices.map((d) => [d.id, d.uid ?? d.id]));
  const carriedBy = new Map<string, Message[]>();
  for (const m of p.messages) for (const id of new Set(m.signalIds)) carriedBy.set(id, [...(carriedBy.get(id) ?? []), m]);

  const messageNode = (m: Message) => (subsystems.has(m.subsystemId) ? `messages/sub:${m.subsystemId}/msg:${m.id}` : undefined);
  const signalNode = (id: string) => `signals/sig:${id}`;
  const deviceNode = (name: string) => `devices/dev:${uids.get(name) ?? name}`;
  const busPlace = (b: Bus): Place => ({ screen: screenOf(b.protocol), param: b.name });

  const shared = sharedOf(p);
  const called = new Map(p.messages.map((m) => [m.id, calledWithSource(p, m)]));
  const nameOf = (m: Message) => called.get(m.id) ?? m.name;

  const rows: Row[] = [];
  const add = (entry: Entry, more?: string) => void rows.push(rowOf(entry, more));

  for (const d of p.devices) add({ key: `device:${d.uid ?? d.id}`, kind: 'Device', name: d.id, id: d.uid ?? d.id, parent: d.title, place: { screen: 'devices', param: d.id }, node: deviceNode(d.id) });
  for (const b of p.buses) add({ key: `bus:${b.id}`, kind: 'Bus', name: b.name, id: b.id, parent: b.kind, place: busPlace(b), node: `buses/bus:${b.id}` });
  for (const m of p.messages) {
    const from = sourceOf(p, m.id);
    add({ key: `message:${m.id}`, kind: 'Message', name: m.name, id: m.id, parent: (subsystems.get(m.subsystemId) ?? 'No subsystem') + (from ? ` · published by ${from}` : ''), place: { screen: 'messages', param: m.id }, node: messageNode(m) });
  }
  if (shared) addShared();
  for (const s of p.signals) {
    const on = (carriedBy.get(s.id) ?? []).map(nameOf);
    add({ key: `signal:${s.id}`, kind: 'Signal', name: s.name, id: s.id, parent: some(on, 'In no message') + (s.retiredBy ? ' · retired' : ''), place: { screen: 'signals', param: s.id }, node: signalNode(s.id) }, on.join('\n'));
  }
  for (const l of p.discreteLinks) {
    const bus = buses.get(l.bus);
    for (const d of l.discretes) add({ key: `discrete:${d.id}`, kind: 'Discrete', name: d.name, id: d.id, parent: `${l.bus} · ${l.from} → ${l.to}`, place: { screen: 'discretes', param: d.id }, node: bus && `buses/bus:${bus.id}/dis:${d.id}` });
  }
  for (const d of p.devices) {
    for (const e of endpointsOf(p, d)) {
      // Told apart by the port of the LRU type where there is one, as that stays when the port is renamed.
      add({
        key: `port:${uids.get(d.id)}:${e.portId !== undefined ? `id:${e.portId}` : `name:${e.name}`}`, kind: 'Port', name: e.name, id: `${d.id} ${e.name}`, parent: `${d.id} › ${e.bus || 'not wired'}`,
        place: { screen: 'devices', param: d.id, target: { port: e.name } }, node: `${deviceNode(d.id)}/${e.bus ? '' : 'unconnected/'}port:${e.portId ?? e.name}`,
      }, e.portId);
    }
  }
  for (const r of p.realizations) {
    const bus = buses.get(r.bus);
    const m = messages.get(r.messageId);
    if (!m) continue;
    for (const f of r.frames) {
      const address = frameAddress(bus, f);
      add({
        key: `frame:${f.id}`, kind: 'Frame', name: frameName(bus, f) || (address ? `Frame ${address}` : `Frame of ${m.name}`), id: f.id, parent: `${r.bus} › ${nameOf(m)}${r.example ? ' · example' : ''}`,
        place: { screen: 'messages', param: m.id, target: { realization: r.id, frame: f.id } }, node: bus && !r.example ? `buses/bus:${bus.id}/msg:${m.id}` : messageNode(m),
      }, address);
    }
  }
  const link = (r: Requirement, of: string, name: string, place: Place, node: string | undefined) => add({ key: `link:${of}:${r.id}`, kind: 'Requirement', name: r.title || r.id, id: r.id, parent: `Linked from ${name}`, place, node });
  for (const m of p.messages) for (const r of m.requirements) link(r, m.id, nameOf(m), { screen: 'messages', param: m.id }, messageNode(m));
  for (const s of p.signals) for (const r of s.requirements ?? []) link(r, s.id, s.name, { screen: 'signals', param: s.id }, signalNode(s.id));
  for (const n of softwareNames(p)) {
    const [device, uid] = [n.mapping.device, uids.get(n.mapping.device)];
    if (uid === undefined) continue;
    const of = `${uid}:${n.signal.id}`;
    const [kind, key, what]: [Kind, string, string] = n.kind === 'software requirement' ? ['Requirement', `software:${of}:${n.text}`, 'Software']
      : n.kind === 'variable' ? ['Variable', `variable:${of}:${n.mapping.subscriptionId ?? ''}`, 'Variable'] : ['Simulation signal', `simulation:${n.signal.id}:${n.message ?? ''}:${n.text}`, 'Simulation signal'];
    add({ key, kind, name: n.text, id: n.text, parent: `${what} of ${whereOf(n)} for ${n.signal.name}${n.handled ? '' : ' · not routed there any more'}`, place: placeOfName(n), node: deviceNode(device) }, `${n.signal.id}\n${n.devices.join('\n')}`);
  }

  /** Definitions and interfaces, each with its revisions. */
  function addShared() {
    const pinned = new Map<string, number>();
    for (const d of p.devices) { const pin = pinOf(d); if (pin) pinned.set(pin, (pinned.get(pin) ?? 0) + 1); }
    const kinds: { kind: Kind; key: 'definition' | 'interface'; screen: string; node: string; all: Revised[]; uses: (id: string) => string }[] = [
      { kind: 'Definition', key: 'definition', screen: 'messages', node: 'definitions/def', all: shared!.definitions, uses: (id: string) => plural(shared!.instances.get(id)?.length ?? 0, 'instance') },
      { kind: 'Interface', key: 'interface', screen: 'devices', node: 'interfaces/ifc', all: shared!.interfaces, uses: (id: string) => plural(pinned.get(id) ?? 0, 'LRU') },
    ];
    for (const { kind, key, screen, node, all, uses } of kinds) for (const x of all) {
      const at = `${node}:${x.id}`;
      add({ key: `${key}:${x.id}`, kind, name: revisionIn(x).name, id: x.id, parent: some(x.revisions.map((r) => `${r.label} ${r.state}`), 'No revision'), place: { screen, target: { [key]: x.id } }, node: at });
      for (const r of x.revisions) add({ key: `revision:${r.id}`, kind, name: `${r.name} ${r.label}`, id: r.id, parent: `${r.state} · ${uses(r.id)}`, place: { screen, target: { [key]: x.id, revision: r.id } }, node: `${at}/rev:${r.id}` });
    }
  }

  const byKey = new Map<string, Entry | 'shared'>();
  // The place of a port or a linked requirement shows all that have its name.
  for (const { entry } of rows) byKey.set(entry.key, byKey.has(entry.key) && entry.kind !== 'Port' && entry.kind !== 'Requirement' ? 'shared' : entry);

  const written = new Map<string, Row[]>();
  const writtenFor = (s: Signal): Row[] => {
    let made = written.get(s.id);
    if (!made) {
      made = withBusTypes(p.busTypes, () => signalRequirements(aboutSignal(p, s.id), s.id)).map((r) => rowOf({
        key: `written:${s.id}:${r.id}`, kind: 'Requirement', name: r.id, id: r.id, parent: `Generated for ${s.name} · ${r.allocatedTo}`,
        place: { screen: 'requirements', param: s.id, target: { requirement: r.id } }, node: signalNode(s.id),
      }));
      written.set(s.id, made);
    }
    return made;
  };
  // By the IDs that requirements had before the project changed to ones that keep their meaning.
  const before = new Map<string, Row[]>();
  const beforeFor = (s: Signal): Row[] => {
    let made = before.get(s.id);
    if (!made) {
      made = withBusTypes(p.busTypes, () => formerIds(p, s.id)).flatMap(({ was, when, now }) => {
        const place = (id: string): Place => ({ screen: 'requirements', param: s.id, target: { requirement: id } });
        const entries: Entry[] = now.length
          ? now.map((r) => ({ key: `written:${s.id}:${r.id}`, kind: 'Requirement', name: r.id, id: r.id, parent: `Was ${was} ${when} · Generated for ${s.name} · ${r.allocatedTo}`, place: place(r.id), node: signalNode(s.id) }))
          : [{ key: `former:${s.id}:${was}`, kind: 'Requirement', name: was, id: was, parent: `Used ${when} for a requirement of ${s.name} that is not generated any more`, place: place(was), node: signalNode(s.id) }];
        const name = was.toLowerCase();
        return entries.map((entry) => ({ entry, name, own: name, all: `${name}\nrequirement` }));
      });
      before.set(s.id, made);
    }
    return made;
  };
  const signalRows = rows.filter((r) => r.entry.kind === 'Signal');

  return {
    size: rows.length,
    search(text, limit = FIRST) {
      const words = wordsIn(text);
      const stored = best(rows, text, words, limit);
      const asked = words.find((w) => /^(hlr|llr)(-|$)/.test(w));
      if (!asked) return stored;
      // "HLR-0611-020" says which signal. With "hlr" alone the other words do: "hlr airspeed".
      const number = asked.slice(4);
      const others = words.filter((w) => w !== asked);
      const about = signalRows.filter(({ entry, all }) => {
        const numbers = [signalNumber({}, entry.id), signalNumber(p, entry.id)].map((x) => x.toLowerCase());
        // The rest may belong to the requirement and not to the signal, but only once the number is there to go by.
        return (number ? numbers.some((n) => n.startsWith(number) || number.startsWith(`${n}-`)) : others.length > 0) && (!!number || others.every((w) => all.includes(w)));
      });
      const pool = about.slice(0, WRITTEN).flatMap((r) => writtenFor(signals.get(r.entry.id)!).map((made) => ({ ...made, all: `${made.all}\n${r.all}` })));
      // An old ID leads to what it is called now. Only once more than the signal is typed: before that it would list everything twice.
      const former = number.includes('-') ? about.slice(0, WRITTEN).flatMap((r) => beforeFor(signals.get(r.entry.id)!).filter((x) => x.name.startsWith(asked)).map((x) => ({ ...x, all: `${x.all}\n${r.all}` }))) : [];
      const more = best([...pool, ...former], text, words, limit);
      return { shown: [...more.shown, ...stored.shown].slice(0, limit), total: more.total + stored.total, ...(about.length > WRITTEN || (!number && !others.length) ? { partial: true } : {}) };
    },
    get(key) {
      const [kind, id] = key.split(':');
      const s = kind === 'written' ? signals.get(id) : undefined;
      const old = kind === 'former' ? signals.get(id) : undefined;
      if (old) return beforeFor(old).find((r) => r.entry.key === key)?.entry;
      return s ? writtenFor(s).find((r) => r.entry.key === key)?.entry : byKey.get(key);
    },
  };
}
