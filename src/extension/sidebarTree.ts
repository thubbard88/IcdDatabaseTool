import { named } from '../storage/names';
import { screenOf } from '../webview/lib/protocols';
import type { Project } from '../webview/model/types';

/** What the side bar shows: the screens, then the project's messages, devices and buses. */
export interface Node {
  label: string;
  description?: string;
  icon?: string;
  /** Screen to open when the item is selected, with the item to select on it. */
  open?: { screen: string; param?: string };
  children?: Node[];
  expanded?: boolean;
}

const SCREENS: [id: string, label: string, icon: string][] = [
  ['philosophy', 'Philosophy', 'book'],
  ['signals', 'Signals', 'symbol-variable'], ['messages', 'Messages', 'mail'], ['devices', 'Devices', 'server'],
  ['buses', 'Buses', 'git-commit'], ['discretes', 'Discretes', 'symbol-boolean'], ['analog', 'Analog I/O', 'pulse'], ['connectors', 'Connectors', 'plug'],
  ['topology', 'Topology', 'type-hierarchy'], ['routing', 'Routing', 'table'], ['timing', 'Timing', 'watch'],
  ['software', 'Software', 'symbol-field'], ['requirements', 'Requirements', 'list-ordered'], ['code', 'Code', 'code'], ['checks', 'Checks', 'checklist'],
  ['changes', 'Changes', 'diff'], ['baselines', 'Baselines', 'tag'],
];

const count = (n: number) => String(n);

/** Pure: builds the tree from a project, or from none when the stored data cannot be read. */
export function sidebarTree(stored: Project | undefined): Node[] {
  const p = stored && named(stored);
  const screens: Node = {
    label: 'Screens', expanded: true,
    children: SCREENS.map(([screen, label, icon]) => ({ label, icon, open: { screen } })),
  };
  if (!p) return [screens, { label: 'The data could not be read', description: 'Open the workbench to see why', icon: 'warning', open: { screen: 'checks' } }];
  return [
    screens,
    {
      label: 'Messages', description: count(p.messages.length), expanded: true,
      children: p.subsystems.map((s) => {
        const messages = p.messages.filter((m) => m.subsystemId === s.id);
        return {
          label: s.name, description: count(messages.length), icon: 'folder', expanded: !s.collapsed && messages.length > 0,
          children: messages.map((m) => ({ label: m.name, description: m.id, icon: 'mail', open: { screen: 'messages', param: m.id } })),
        };
      }),
    },
    {
      label: 'Devices', description: count(p.devices.length),
      children: p.devices.map((d) => ({ label: d.id, description: d.title, icon: 'server', open: { screen: 'devices', param: d.id } })),
    },
    {
      label: 'Buses', description: count(p.buses.length),
      children: p.buses.map((b) => ({
        label: b.name, description: b.kind + (b.draft ? ' · draft' : ''), icon: 'git-commit',
        open: { screen: screenOf(b.protocol), param: b.name },
      })),
    },
    {
      label: 'Signals', description: count(p.signals.length),
      children: p.signals.map((s) => ({ label: s.name, description: s.retiredBy ? `${s.id} · retired` : s.id, icon: 'symbol-variable', open: { screen: 'signals', param: s.id } })),
    },
  ];
}
