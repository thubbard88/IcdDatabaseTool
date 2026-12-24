import { named } from '../storage/names';
import { frameName, signalsOf } from '../webview/lib/frames';
import { carriesLevels, screenOf } from '../webview/lib/protocols';
import { carrierBuses, roleOf, signalById } from '../webview/lib/routing';
import type { Target } from '../webview/lib/router';
import type { Bus, Discrete, DiscreteLink, Device, Message, Project, Realization } from '../webview/model/types';

/** What the side bar shows: the screens, then the project's messages, devices and buses. */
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
}

const SCREENS: [id: string, label: string, icon: string][] = [
  ['philosophy', 'Philosophy', 'book'],
  ['signals', 'Signals', 'symbol-variable'], ['messages', 'Messages', 'mail'], ['devices', 'Devices', 'server'],
  ['buses', 'Buses', 'git-commit'], ['discretes', 'Discretes and analog I/O', 'symbol-boolean'], ['connectors', 'Connectors', 'plug'],
  ['topology', 'Topology', 'type-hierarchy'], ['routing', 'Routing', 'table'], ['timing', 'Timing', 'watch'],
  ['software', 'Software', 'symbol-field'], ['requirements', 'Requirements', 'list-ordered'], ['code', 'Code', 'code'], ['health', 'Health', 'pulse'], ['checks', 'Checks', 'checklist'],
  ['changes', 'Changes', 'diff'], ['baselines', 'Baselines', 'tag'],
];

const count = (n: number) => String(n);
function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of xs) { const k = key(x); const list = out.get(k); if (list) list.push(x); else out.set(k, [x]); }
  return out;
}
const things = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

type Draft = Omit<Node, 'id' | 'tooltip' | 'children'> & { key: string; tooltip?: string; kids?: () => Draft[] };

/** Gives each item an ID from its parent's and its own key. Two siblings that share a key are told apart. */
function items(parent: string, drafts: Draft[]): Node[] {
  const seen = new Map<string, number>();
  return drafts.map(({ key, tooltip, kids, ...node }) => {
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    const id = `${parent}/${key}${n ? `~${n}` : ''}`;
    return { ...node, id, tooltip: tooltip ?? (node.description ? `${node.label} · ${node.description}` : node.label), ...(kids ? { children: () => items(id, kids()) } : {}) };
  });
}
/** What is under an item, made when it is opened. Nothing under it leaves the item without an arrow. */
const group = (drafts: Draft[]): (() => Draft[]) | undefined => (drafts.length ? () => drafts : undefined);

const signalDraft = (p: Project, id: string): Draft => {
  const s = signalById(p, id);
  return { key: `sig:${id}`, label: s?.name ?? id, description: s?.retiredBy ? `${id} · retired` : id, icon: 'symbol-variable', open: { screen: 'signals', param: id } };
};

/** Messages each device has a role in. */
function rolesByDevice(p: Project): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [message, row] of Object.entries(p.roles)) {
    for (const [device, role] of Object.entries(row)) if (role) out.set(device, [...(out.get(device) ?? []), message]);
  }
  return out;
}

/** Pure: builds the tree from a project, or from none when the stored data cannot be read. Items below the top are made when they are opened. */
export function sidebarTree(stored: Project | undefined): Node[] {
  const p = stored && named(stored);
  const screens: Node = {
    id: 'screens', label: 'Screens', tooltip: 'Screens', expanded: true,
    children: () => items('screens', SCREENS.map(([screen, label, icon]) => ({ key: screen, label, icon, open: { screen } }))),
  };
  if (!p) return [screens, { id: 'unreadable', label: 'The data could not be read', tooltip: 'The data could not be read. Open the workbench to see why.', description: 'Open the workbench to see why', icon: 'warning', open: { screen: 'checks' } }];

  const section = (key: string, label: string, n: number, drafts: () => Draft[], more: Partial<Node> = {}): Node => ({
    id: key, label, description: count(n), tooltip: `${label} · ${n}`, ...(n ? { children: () => items(key, drafts()) } : {}), ...more,
  });

  // What is looked up more than once is worked out when first needed.
  let index: { onBus: Map<string, Realization[]>; links: Map<string, DiscreteLink[]>; roles: Map<string, string[]> } | undefined;
  const lookup = () => index ??= {
    onBus: groupBy(p.realizations.filter((r) => !r.example), (r) => r.bus),
    links: groupBy(p.discreteLinks, (l) => l.bus),
    roles: rolesByDevice(p),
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

  /** Messages on a bus, each with the signals its realizations there carry. */
  const messagesOn = (name: string): Draft[] => {
    const rs = lookup().onBus.get(name) ?? [];
    return [...groupBy(rs, (r) => r.messageId)].flatMap(([id, mine]) => {
      const m = messageOf(id);
      if (!m) return [];
      const only = mine.length === 1 && mine[0].frames.length === 1 ? frameName(bus(name), mine[0].frames[0]) : '';
      const key = `msg:${id}`;
      return [{
        key, label: m.name, description: only || m.id, icon: 'mail', open: { screen: 'messages', param: id, target: placeOn(mine) },
        kids: signalsOnly(signalIdsOn(mine)),
      } satisfies Draft];
    });
  };

  const busOpen = (b: Bus) => ({ screen: screenOf(b.protocol), param: b.name });

  const busDraft = (b: Bus): Draft => {
    const key = `bus:${b.id}`;
    const levels = carriesLevels(b);
    const discretes = (lookup().links.get(b.name) ?? []).flatMap((l) => l.discretes.map((d) => [d, l] as const));
    const messages = levels ? [] : messagesOn(b.name);
    const empty = levels ? !discretes.length : !messages.length;
    return {
      key, label: b.name, description: empty ? `${b.kind}${b.draft ? ' · draft' : ''} · empty` : b.kind + (b.draft ? ' · draft' : ''), icon: 'git-commit', open: busOpen(b),
      kids: levels ? group(discretes.map(([d, l]) => discreteDraft(d, l))) : group(messages),
    };
  };

  const deviceChildren = (d: Device): Draft[] => {
    const { onBus, links } = lookup();
    const mine = lookup().roles.get(d.id) ?? [];
    const messages = mine.flatMap((id) => { const m = messageOf(id); return m ? [{ m, role: roleOf(p, id, d.id), on: carrierBuses(p, id, d.id) }] : []; });
    const talk = (role: string) => (role === 'P' ? { description: 'sends', icon: 'arrow-up' } : { description: 'receives', icon: 'arrow-down' });
    const linked = p.discreteLinks.filter((l) => l.from === d.id || l.to === d.id);
    const names = p.buses.filter((b) => d.ports.some((x) => x.bus === b.name) || messages.some((x) => x.on.includes(b.name)) || linked.some((l) => l.bus === b.name));
    const drafts = names.map((b): Draft => {
      const key = `bus:${b.id}`;
      const ports = d.ports.filter((x) => x.bus === b.name).map((x) => x.name);
      const made = messages.filter((x) => x.on.includes(b.name)).map(({ m, role }): Draft => {
        const rs = (onBus.get(b.name) ?? []).filter((r) => r.messageId === m.id);
        return { key: `msg:${m.id}`, label: m.name, tooltip: `${m.name} · ${m.id} · ${role === 'P' ? 'sends' : 'receives'} on ${b.name}`, ...talk(role), open: { screen: 'messages', param: m.id, target: placeOn(rs) }, kids: signalsOnly(signalIdsOn(rs)) };
      });
      const dis = (links.get(b.name) ?? []).filter((l) => l.from === d.id || l.to === d.id).flatMap((l) => l.discretes.map((x) => discreteDraft(x, l, talk(l.from === d.id ? 'P' : 'S'))));
      return {
        key, label: b.name, icon: 'git-commit', open: busOpen(b),
        description: [ports.length ? `port ${ports.join(', ')}` : '', made.length + dis.length ? '' : 'no traffic'].filter(Boolean).join(' · ') || b.kind,
        kids: group([...made, ...dis]),
      };
    });
    const none = messages.filter((x) => !x.on.length).map(({ m, role }): Draft => ({
      key: `msg:${m.id}`, label: m.name, tooltip: `${m.name} · ${m.id} · ${role === 'P' ? 'sends' : 'receives'}, on no bus`, ...talk(role),
      open: { screen: 'messages', param: m.id }, kids: signalsOnly([...new Set(m.signalIds)]),
    }));
    if (none.length) drafts.push({ key: 'nobus', label: 'No bus', description: things(none.length, 'message'), tooltip: 'No bus · the messages this device handles that are on no bus', icon: 'circle-slash', kids: group(none) });
    return drafts;
  };

  const deviceDraft = (d: Device): Draft => {
    const idle = !d.ports.length && !(lookup().roles.get(d.id)?.length) && !p.discreteLinks.some((l) => l.from === d.id || l.to === d.id);
    return {
      key: `dev:${d.uid ?? d.id}`, label: d.id, description: d.title, tooltip: `${d.id} · ${d.title}`, icon: 'server', open: { screen: 'devices', param: d.id },
      ...(idle ? {} : { kids: () => deviceChildren(d) }),
    };
  };

  return [
    screens,
    section('messages', 'Messages', p.messages.length, () => {
      const by = groupBy(p.messages, (m) => m.subsystemId);
      return p.subsystems.map((s): Draft => {
        const messages = by.get(s.id) ?? [];
        return {
          key: `sub:${s.id}`, label: s.name, description: count(messages.length), icon: 'folder', expanded: !s.collapsed && messages.length > 0,
          kids: group(messages.map((m): Draft => ({
            key: `msg:${m.id}`, label: m.name, description: m.id, icon: 'mail', open: { screen: 'messages', param: m.id },
            kids: signalsOnly([...new Set(m.signalIds)]),
          }))),
        };
      });
    }, { expanded: true }),
    section('devices', 'Devices', p.devices.length, () => p.devices.map(deviceDraft)),
    section('buses', 'Buses', p.buses.length, () => p.buses.map(busDraft)),
    section('signals', 'Signals', p.signals.length, () => p.signals.map((s) => signalDraft(p, s.id))),
  ];
}
