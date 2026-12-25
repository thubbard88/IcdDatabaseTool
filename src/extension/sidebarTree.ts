import { named } from '../storage/names';
import { frameName, signalsOf } from '../webview/lib/frames';
import { messageIdsByDevice } from '../webview/lib/lookup';
import { carriesLevels, screenOf } from '../webview/lib/protocols';
import { directionOf, endpointsOf, gaps, wiringFaults, type Endpoint } from '../webview/lib/ports';
import { carrierBuses, roleOf, signalById } from '../webview/lib/routing';
import type { ScreenId } from '../webview/lib/checks';
import type { Target } from '../webview/lib/router';
import { ABOUT, GROUPS, type ScreenEntry } from '../webview/lib/screens';
import { pinOf, revisionIn, sharedOf } from '../webview/lib/sharedRecords';
import { publishedBy, sourceOf } from '../webview/lib/sources';
import { countText, keyOf, type Counts, type FindingIndex, type Kind, type Ref } from './explorerFindings';
import { isEmptyProject } from '../webview/model/empty';
import type { DefinitionRevision, InterfaceRevision } from '../webview/lib/instances/types';
import type { Bus, Discrete, DiscreteLink, Device, Message, Project, Realization } from '../webview/model/types';

/** What the side bar shows: the screens, what is pinned and recent, then the logical and the physical architecture and the places to review it. */
export interface Node {
  /** Unique in the whole tree, and the same after a refresh: made from the IDs of the records on the way down to it. */
  id: string;
  label: string;
  description?: string;
  /** Said when the label may be cut off. */
  tooltip?: string;
  icon?: string;
  /** Screen to open when the item is selected, with the item to select on it. */
  open?: { screen: string; param?: string; target?: Target };
  /** Only on an item that has something under it. Called when it is opened, not before. */
  children?: () => Node[];
  expanded?: boolean;
  /** The record it stands for, by permanent ID. Set on every item that is a device, bus, message or signal. */
  ref?: Ref;
  /** On a heading that holds records of one kind: what Add makes. */
  adds?: Kind;
  /** Open errors and warnings about it, from the checks, when they have been run. */
  counts?: Counts;
  /** The finding to open first, for an item that has some. */
  finding?: string;
  pinned?: boolean;
  /** Only holds other items: the way to one of them goes through it without its ID being part of theirs. */
  group?: boolean;
}

/** What the tree is made from besides the project: what is pinned and recent here, and what the checks found. */
export interface Extras { pinned?: Ref[]; recent?: Ref[]; findings?: FindingIndex }

const ICON: Record<ScreenId, string> = {
  philosophy: 'book', descriptions: 'note', signals: 'symbol-variable', messages: 'mail', routing: 'table', devices: 'server', buses: 'git-commit', discretes: 'symbol-boolean', analog: 'pulse',
  connectors: 'plug', topology: 'type-hierarchy', health: 'heart', checks: 'checklist', endtoend: 'arrow-both', timing: 'watch', software: 'symbol-field', requirements: 'list-ordered', code: 'code',
  changes: 'diff', baselines: 'tag',
};

const count = (n: number) => String(n);
function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of xs) { const k = key(x); const list = out.get(k); if (list) list.push(x); else out.set(k, [x]); }
  return out;
}
const things = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

type Draft = Omit<Node, 'id' | 'tooltip' | 'children'> & { key: string; tooltip?: string; kids?: () => Draft[] };

/** What is under an item, made when it is opened. Nothing under it leaves the item without an arrow. */
const group = (drafts: Draft[]): (() => Draft[]) | undefined => (drafts.length ? () => drafts : undefined);

const signalDraft = (p: Project, id: string, s = signalById(p, id)): Draft => {
  return { key: `sig:${id}`, label: s?.name ?? id, description: s?.retiredBy ? `${id} · retired` : id, icon: 'symbol-variable', open: { screen: 'signals', param: id }, ref: { kind: 'signal', id } };
};

const screenDraft = ({ id, label }: ScreenEntry): Draft => ({ key: id, label, icon: ICON[id], open: { screen: id } });

/** Where the design is reviewed: all that is not about its records. */
const SPOT = GROUPS.filter((g) => g.id === 'analysis' || g.id === 'software' || g.id === 'release').flatMap((g) => g.screens);

const DIRECTION = { Transmit: ['sends', 'arrow-up'], Receive: ['receives', 'arrow-down'], Bidirectional: ['sends and receives', 'arrow-swap'] } as const;

/** Pure: builds the tree from a project, or from none when the stored data cannot be read. Items below the top are made when they are opened. */
export function sidebarTree(stored: Project | undefined, extras: Extras = {}): Node[] {
  const p = stored && named(stored);
  const found = extras.findings;
  const pins = new Set((extras.pinned ?? []).map(keyOf));

  /** Gives each item an ID from its parent's and its own key. Two siblings that share a key are told apart. */
  function items(parent: string, drafts: Draft[]): Node[] {
    const seen = new Map<string, number>();
    return drafts.map(({ key, tooltip, kids, ...node }) => {
      const n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      const id = `${parent}/${key}${n ? `~${n}` : ''}`;
      const here = node.ref && found?.byRecord.get(keyOf(node.ref));
      const counts = node.counts ?? (here ? { errors: here.errors, warnings: here.warnings } : undefined);
      const say = counts && countText(counts);
      const description = say ? [node.description, say].filter(Boolean).join(' · ') : node.description;
      return {
        ...node, id, description,
        // What the checks found is added to the tooltip by the editor, with the badge.
        tooltip: tooltip ?? (node.description ? `${node.label} · ${node.description}` : node.label),
        ...(counts && say ? { counts, ...(here ? { finding: here.first } : {}) } : {}),
        ...(node.ref && pins.has(keyOf(node.ref)) ? { pinned: true } : {}),
        ...(kids ? { children: () => items(id, kids()) } : {}),
      };
    });
  }

  const screens: Node = {
    id: 'screens', label: 'Screens', tooltip: 'Screens', expanded: true,
    children: () => items('screens', [screenDraft(ABOUT), ...GROUPS.map((g): Draft => ({
      key: `group:${g.id}`, label: g.label, icon: 'folder', expanded: true,
      kids: () => [...g.screens.map(screenDraft), ...(g.parts ?? []).map((x): Draft => ({ key: x.show, label: x.label, icon: ICON[x.screen], open: { screen: x.screen, target: { show: x.show } } }))],
    }))]),
  };
  if (!p) return [screens, { id: 'unreadable', label: 'The data could not be read', tooltip: 'The data could not be read. Open the workbench to see why.', description: 'Open the workbench to see why', icon: 'warning', open: { screen: 'checks' } }];

  const section = (key: string, label: string, n: number, drafts: () => Draft[], kind: Kind, more: Partial<Node> = {}): Node => {
    const counts = found?.byKind.get(kind);
    const say = counts && (counts.errors || counts.warnings) ? countText(counts) : undefined;
    return {
      id: key, label, ...(kind === 'definition' || kind === 'interface' ? {} : { adds: kind }), description: [count(n), say].filter(Boolean).join(' · '), tooltip: `${label} · ${n}`,
      ...(n ? { children: () => items(key, drafts()) } : {}), ...(say ? { counts } : {}), ...more,
    };
  };

  // What is looked up more than once is worked out when first needed.
  let index: { onBus: Map<string, Realization[]>; links: Map<string, DiscreteLink[]> } | undefined;
  const lookup = () => index ??= {
    onBus: groupBy(p.realizations.filter((r) => !r.example), (r) => r.bus),
    links: groupBy(p.discreteLinks, (l) => l.bus),
  };
  const messageOf = (id: string): Message | undefined => p.messages.find((m) => m.id === id);
  const bus = (name: string): Bus | undefined => p.buses.find((b) => b.name === name);

  /** Where a message sits on a bus: the first realization, and its frame when it has just the one. */
  const placeOn = (rs: Realization[]): Target | undefined => (rs[0] ? { realization: rs[0].id, ...(rs[0].frames.length === 1 && !rs[0].channels?.length ? { frame: rs[0].frames[0].id } : {}) } : undefined);
  const signalIdsOn = (rs: Realization[]) => [...new Set(rs.flatMap((r) => signalsOf(p, r)))];
  const signalsOnly = (ids: string[]) => (ids.length ? () => ids.map((id) => signalDraft(p, id)) : undefined);

  const discreteDraft = (d: Discrete, link: DiscreteLink, more: Partial<Draft> = {}): Draft => ({
    key: `dis:${d.id}`, label: d.name, description: `${link.from} → ${link.to}`, icon: 'symbol-boolean', open: { screen: 'discretes', param: d.id }, ...more,
  });

  /** Who publishes it goes first where its name does not say which one it is. */
  const from = (m: Message, text: string) => [publishedBy(p, m), text].filter(Boolean).join(' · ');
  const messageDraft = (m: Message): Draft => ({
    key: `msg:${m.id}`, label: m.name, description: from(m, m.id), icon: 'mail', open: { screen: 'messages', param: m.id }, ref: { kind: 'message', id: m.id },
    kids: signalsOnly([...new Set(m.signalIds)]),
  });

  /** Messages on a bus, each with the signals its realizations there carry. */
  const messagesOn = (name: string): Draft[] => {
    const rs = lookup().onBus.get(name) ?? [];
    return [...groupBy(rs, (r) => r.messageId)].flatMap(([id, mine]) => {
      const m = messageOf(id);
      if (!m) return [];
      const only = mine.length === 1 && mine[0].frames.length === 1 ? frameName(bus(name), mine[0].frames[0]) : '';
      return [{
        key: `msg:${id}`, label: m.name, description: from(m, only || m.id), icon: 'mail', open: { screen: 'messages', param: id, target: placeOn(mine) }, ref: { kind: 'message', id },
        kids: signalsOnly(signalIdsOn(mine)),
      } satisfies Draft];
    });
  };

  const busOpen = (b: Bus) => ({ screen: screenOf(b.protocol), param: b.name });

  const busDraft = (b: Bus): Draft => {
    const levels = carriesLevels(b);
    const discretes = (lookup().links.get(b.name) ?? []).flatMap((l) => l.discretes.map((d) => [d, l] as const));
    const messages = levels ? [] : messagesOn(b.name);
    const empty = levels ? !discretes.length : !messages.length;
    return {
      key: `bus:${b.id}`, label: b.name, description: empty ? `${b.kind}${b.draft ? ' · provisional' : ''} · empty` : b.kind + (b.draft ? ' · provisional' : ''), icon: 'git-commit', open: busOpen(b), ref: { kind: 'bus', id: b.id },
      kids: levels ? group(discretes.map(([d, l]) => discreteDraft(d, l))) : group(messages),
    };
  };

  const talk = (role: string, m?: Message) => {
    if (role === 'P') return { description: 'sends', icon: 'arrow-up' };
    const source = m && sourceOf(p, m.id);
    return { description: source ? `receives from ${source}` : 'receives', icon: 'arrow-down' };
  };
  type Handled = { m: Message; role: string; on: string[] };

  /** What one device sends and receives on one bus: its messages, then its discretes. */
  const deviceOnBus = (d: Device, b: Bus, handled: Handled[], extra: Partial<Draft> = {}): Draft => {
    const rs = (name: string, id: string) => (lookup().onBus.get(name) ?? []).filter((r) => r.messageId === id);
    const made = handled.filter((x) => x.on.includes(b.name)).map(({ m, role }): Draft => ({
      key: `msg:${m.id}`, label: m.name, tooltip: `${m.name} · ${m.id} · ${talk(role, m).description} on ${b.name}`, ...talk(role, m),
      open: { screen: 'messages', param: m.id, target: placeOn(rs(b.name, m.id)) }, ref: { kind: 'message', id: m.id }, kids: signalsOnly(signalIdsOn(rs(b.name, m.id))),
    }));
    const dis = (lookup().links.get(b.name) ?? []).filter((l) => l.from === d.id || l.to === d.id).flatMap((l) => l.discretes.map((x) => discreteDraft(x, l, talk(l.from === d.id ? 'P' : 'S'))));
    return {
      key: `bus:${b.id}`, label: b.name, icon: 'git-commit', open: busOpen(b), ref: { kind: 'bus', id: b.id },
      description: made.length + dis.length ? b.kind : 'no traffic', kids: group([...made, ...dis]), ...extra,
    };
  };

  /** A port: where it is wired, which way it works, and what is not defined about it. */
  const portDraft = (d: Device, e: Endpoint, wiredTo: Bus | undefined, handled: Handled[]): Draft => {
    const direction = directionOf(e);
    const way = DIRECTION[direction ?? 'Bidirectional'];
    const faults = e.bus ? wiringFaults(p, e, e.bus) : [];
    const problems = [
      ...(e.missing ? ['not in its LRU type'] : e.type ? (gaps(e).length ? ['capabilities not defined'] : []) : ['no hardware type']),
      ...(e.bus && !wiredTo ? [`bus ${e.bus} not found`] : []),
      ...(faults.length ? [faults.length === 1 ? '1 wiring problem' : `${faults.length} wiring problems`] : []),
    ];
    const parts = [direction ? way[0] : 'direction not set', e.bus ? `to ${e.bus}` : 'not wired', ...problems];
    return {
      key: `port:${e.portId ?? e.name}`, label: e.name, description: parts.join(' · '),
      tooltip: [`${d.id} ${e.name}`, ...parts, ...faults].join(' · '),
      icon: problems.length ? 'warning' : direction ? way[1] : 'plug',
      open: { screen: 'devices', param: d.id, target: { port: e.name } },
      ...(wiredTo ? { kids: () => [deviceOnBus(d, wiredTo, handled)] } : {}),
    };
  };

  const deviceChildren = (d: Device): Draft[] => {
    const mine = messageIdsByDevice(p).get(d.id) ?? [];
    const handled = mine.flatMap((id) => { const m = messageOf(id); return m ? [{ m, role: roleOf(p, id, d.id), on: carrierBuses(p, id, d.id) }] : []; });
    const linked = p.discreteLinks.filter((l) => l.from === d.id || l.to === d.id);
    const ends = endpointsOf(p, d);
    const wired = ends.filter((e) => e.bus);
    const drafts = wired.map((e) => portDraft(d, e, bus(e.bus), handled));
    // Buses that something travels on although no port of this device is wired to them.
    for (const b of p.buses) {
      if (!wired.some((e) => e.bus === b.name) && (handled.some((x) => x.on.includes(b.name)) || linked.some((l) => l.bus === b.name))) drafts.push(deviceOnBus(d, b, handled, { description: 'no port' }));
    }
    const none = handled.filter((x) => !x.on.length).map(({ m, role }): Draft => ({
      key: `msg:${m.id}`, label: m.name, tooltip: `${m.name} · ${m.id} · ${talk(role, m).description}, on no bus`, ...talk(role, m),
      open: { screen: 'messages', param: m.id }, ref: { kind: 'message', id: m.id }, kids: signalsOnly([...new Set(m.signalIds)]),
    }));
    if (none.length) drafts.push({ key: 'nobus', label: 'No bus', description: things(none.length, 'message'), tooltip: 'No bus · the messages this LRU handles that are on no bus', icon: 'circle-slash', kids: group(none) });
    const unused = ends.filter((e) => !e.bus).map((e) => portDraft(d, e, undefined, handled));
    if (unused.length) drafts.push({ key: 'unconnected', label: 'Unconnected ports', description: things(unused.length, 'port'), tooltip: `Unconnected ports · ${things(unused.length, 'port')} of ${d.id} wired to no bus`, icon: 'debug-disconnect', kids: group(unused) });
    return drafts;
  };

  const deviceDraft = (d: Device): Draft => {
    const idle = !d.ports.length && !d.typeId && !(messageIdsByDevice(p).get(d.id)?.length) && !p.discreteLinks.some((l) => l.from === d.id || l.to === d.id);
    return {
      key: `dev:${d.uid ?? d.id}`, label: d.id, description: d.title, tooltip: `${d.id} · ${d.title}`, icon: 'server', open: { screen: 'devices', param: d.id }, ref: { kind: 'device', id: d.uid ?? d.id },
      ...(idle ? {} : { kids: () => deviceChildren(d) }),
    };
  };

  const shared = sharedOf(p);
  const messagesIn = (revision: string) => (shared?.instances.get(revision) ?? []).flatMap((m) => messageOf(m.id) ?? []);
  const pinnedTo = (revision: string) => p.devices.filter((d) => pinOf(d) === revision);
  type Revised<R> = { id: string; revisions: R[] };

  /** A definition or an interface, with its revisions under it, and under each what it holds and who uses it. */
  function revisedDraft<R extends DefinitionRevision | InterfaceRevision>(x: Revised<R>, kind: 'definition' | 'interface', uses: (r: R) => string, under: (r: R) => Draft[]): Draft {
    const open = (revision?: string) => ({ screen: kind === 'definition' ? 'messages' : 'devices', target: { [kind]: x.id, ...(revision ? { revision } : {}) } });
    const name = x.revisions.length ? revisionIn(x).name : x.id;
    return {
      key: `${kind === 'definition' ? 'def' : 'ifc'}:${x.id}`, label: name, description: x.id, icon: kind === 'definition' ? 'symbol-structure' : 'symbol-interface', open: open(), ref: { kind, id: x.id },
      kids: group(x.revisions.map((r): Draft => ({
        key: `rev:${r.id}`, label: r.label, description: `${r.state} · ${uses(r)}`, tooltip: `${r.name} ${r.label} · ${r.id} · ${r.state} · ${uses(r)}`, icon: 'versions', open: open(r.id), kids: group(under(r)),
      }))),
    };
  }
  const definitionDraft = (x: Revised<DefinitionRevision>) => revisedDraft(x, 'definition', (r) => things(messagesIn(r.id).length, 'instance'), (r) => messagesIn(r.id).map(messageDraft));
  const interfaceDraft = (x: Revised<InterfaceRevision>) => revisedDraft(x, 'interface', (r) => things(pinnedTo(r.id).length, 'LRU'), (r) => [
    ...r.outputs.map((o): Draft => {
      const owner = shared?.definition.get(o.definition);
      const d = owner && revisionIn(owner, o.definition);
      return { key: `out:${o.id}`, label: d ? `${d.name} ${d.label}` : o.definition, description: o.required ? 'sends' : 'sends · optional', icon: 'arrow-up', open: { screen: 'messages', target: { ...(owner ? { definition: owner.id } : {}), revision: o.definition } } };
    }),
    ...r.inputs.map((i): Draft => ({ key: `in:${i.id}`, label: i.name, description: i.required ? 'needs' : 'needs · optional', icon: 'arrow-down', open: { screen: 'devices', target: { interface: x.id, revision: r.id } } })),
    ...pinnedTo(r.id).map(deviceDraft),
  ]);

  /** What a pinned or recent record is, if it is still there. */
  const draftOf = (r: Ref): Draft | undefined => {
    switch (r.kind) {
      case 'device': { const d = p.devices.find((x) => (x.uid ?? x.id) === r.id); return d && deviceDraft(d); }
      case 'bus': { const b = p.buses.find((x) => x.id === r.id); return b && busDraft(b); }
      case 'message': { const m = messageOf(r.id); return m && messageDraft(m); }
      case 'definition': { const x = shared?.definitions.find((y) => y.id === r.id); return x && definitionDraft(x); }
      case 'interface': { const x = shared?.interfaces.find((y) => y.id === r.id); return x && interfaceDraft(x); }
      case 'signal': return signalById(p, r.id) ? signalDraft(p, r.id) : undefined;
    }
  };
  const listed = (id: string, label: string, icon: string, refs: Ref[] | undefined): Node[] => {
    const drafts = (refs ?? []).flatMap((r) => draftOf(r) ?? []);
    return drafts.length ? [{ id, label, description: count(drafts.length), tooltip: `${label} · ${drafts.length}`, icon, expanded: true, children: () => items(id, drafts) }] : [];
  };

  const messages = section('messages', 'Messages', p.messages.length, () => {
    const by = groupBy(p.messages, (m) => m.subsystemId);
    return p.subsystems.map((s): Draft => {
      const inside = by.get(s.id) ?? [];
      return { key: `sub:${s.id}`, label: s.name, description: count(inside.length), icon: 'folder', expanded: !s.collapsed && inside.length > 0, kids: group(inside.map(messageDraft)) };
    });
  }, 'message', { expanded: true });
  const signals = section('signals', 'Signals', p.signals.length, () => p.signals.map((s) => signalDraft(p, s.id, s)), 'signal');
  const devices = section('devices', 'LRUs', p.devices.length, () => p.devices.map(deviceDraft), 'device');
  const buses = section('buses', 'Buses', p.buses.length, () => p.buses.map(busDraft), 'bus');
  const definitions = shared ? [section('definitions', 'Message definitions', shared.definitions.length, () => shared.definitions.map(definitionDraft), 'definition')] : [];
  const interfaces = shared ? [section('interfaces', 'Interfaces', shared.interfaces.length, () => shared.interfaces.map(interfaceDraft), 'interface')] : [];
  const total = found && (found.total.errors || found.total.warnings) ? found.total : undefined;

  return [
    ...(isEmptyProject(stored) ? [{ id: 'start', label: 'Start with a signal', description: 'nothing stored yet', tooltip: 'Nothing is stored in this project yet. Add signal leads through the first signal, its message, its LRUs and its bus.', icon: 'add', open: { screen: 'signals', param: 'add-signal' } }] : []),
    screens,
    ...listed('pinned', 'Pinned', 'pinned', extras.pinned),
    ...listed('recent', 'Recent', 'history', extras.recent),
    { id: 'logical', group: true, label: 'Logical architecture', tooltip: 'Logical architecture · messages and signals', icon: 'symbol-namespace', expanded: true, children: () => [messages, ...definitions, signals] },
    { id: 'physical', group: true, label: 'Physical architecture', tooltip: 'Physical architecture · LRUs, their ports and the buses', icon: 'circuit-board', expanded: true, children: () => [...interfaces, devices, buses] },
    {
      id: 'analysis', label: 'Analysis and review', icon: 'checklist',
      tooltip: 'Analysis and review', ...(total ? { description: countText(total), counts: total } : {}),
      children: () => items('analysis', SPOT.map((s): Draft => ({ ...screenDraft(s), ...(s.id === 'checks' && total ? { counts: total } : {}) }))),
    },
  ];
}
