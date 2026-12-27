import type { Device, DeviceType, Message, Project } from '../../core/model/types';
import { grouped, hasWords, number, text, wordsOf, type Group } from '../../core/catalogue';
import type { Finding } from '../../core/checks';
import { rolesOf } from '../../core/lookup';
import { coverage } from '../../core/coverage';

/** The rows of the device catalogue, and how they are searched, filtered, grouped and sorted. */

export interface DeviceRow {
  device: Device;
  /** Its LRU type with the revision, or the ID it names when there is no such type. Absent when it names none. */
  type?: string;
  /** The description that it is installed from, with its revision: "ADU-7 1.1". Absent when it has none. */
  description?: string;
  /** What the LRU type says, or else the device itself. */
  partNumber?: string;
  /** Name of its subsystem. Absent when it names none that exists. */
  subsystem?: string;
  /** Buses and links its ports are wired to. */
  buses: string[];
  /** Messages it has a role in, delivered or not. */
  sends: Message[];
  receives: Message[];
  /** Counted by message: a signal in two messages counts in each. */
  mapped: number;
  signals: number;
  errors: Finding[];
  warnings: Finding[];
  /** It receives something, and how often it samples that is not known. */
  unsampled: boolean;
  /** What a search looks through, in lower case. */
  hay: string;
}

export const typeName = (t: DeviceType) => (t.revision ? `${t.name}, hardware revision ${t.revision}` : t.name);

/** Each revision of each description of the project, by its ID, as a person says it. */
export const descriptionsOf = (p: Project): ReadonlyMap<string, string> => new Map((p.records?.interfaces ?? []).flatMap((x) => x.revisions.map((r) => [r.id, `${r.name} ${r.label}`] as const)));

/** One pass over each collection, so that hundreds of devices and thousands of messages stay quick. */
export function deviceRows(p: Project, findings: Finding[]): DeviceRow[] {
  const types = new Map((p.deviceTypes ?? []).map((t) => [t.id, t]));
  const subsystems = new Map(p.subsystems.map((s) => [s.id, s.name]));
  const described = descriptionsOf(p);
  const rows = new Map(p.devices.map((device): [string, DeviceRow] => {
    const type = types.get(device.typeId ?? '');
    return [device.id, {
      device, description: described.get(device.interfaceRevision ?? ''), subsystem: subsystems.get(device.subsystemId ?? ''), type: type ? typeName(type) : device.typeId, partNumber: type?.partNumber?.trim() || device.hardwarePart,
      buses: [...new Set(device.ports.map((port) => port.bus).filter(Boolean))],
      sends: [], receives: [], mapped: 0, signals: 0, errors: [], warnings: [], unsampled: false, hay: '',
    }];
  }));
  for (const m of p.messages) {
    for (const [device, role] of rolesOf(p, m.id)) {
      const row = rows.get(device);
      if (!row) continue;
      (role === 'P' ? row.sends : row.receives).push(m);
    }
  }
  // By path, as on the LRU's own page.
  for (const [device, row] of rows) {
    const c = coverage(p, device);
    row.signals = c.total;
    row.mapped = c.mapped;
  }
  for (const f of findings) {
    // One finding that sums up many LRUs is not a finding of each: it would put them all under "With problems" (review point 33).
    if (f.level === 'Info' || (f.id.endsWith(':all') && f.devices.length > 1)) continue;
    for (const device of new Set(f.devices)) rows.get(device)?.[f.level === 'Error' ? 'errors' : 'warnings'].push(f);
  }
  for (const row of rows.values()) {
    const d = row.device;
    row.unsampled = row.receives.length > 0 && !d.sampling?.rateHz;
    row.hay = [d.id, d.title, d.uid, row.description, row.type, row.partNumber, row.subsystem, d.hardwarePart, d.softwarePart, ...row.buses, ...[...row.sends, ...row.receives].flatMap((m) => [m.name, m.id])]
      .filter(Boolean).join(' ').toLowerCase();
  }
  return [...rows.values()];
}

export type DeviceSort = 'name' | 'type' | 'buses' | 'sends' | 'receives' | 'sampling' | 'mapped' | 'problems';
export type DeviceGroup = 'subsystem' | 'none' | 'type' | 'bus';
export type DeviceFilter = 'all' | 'problems' | 'unsampled' | 'unconnected';

export interface DeviceView {
  search: string;
  filter: DeviceFilter;
  group: DeviceGroup;
  sort: DeviceSort;
  descending: boolean;
}

export const DEFAULT_DEVICE_VIEW: DeviceView = { search: '', filter: 'all', group: 'subsystem', sort: 'name', descending: false };

export function passes(row: DeviceRow, filter: DeviceFilter): boolean {
  switch (filter) {
    case 'problems': return row.errors.length + row.warnings.length > 0;
    case 'unsampled': return row.unsampled;
    case 'unconnected': return row.buses.length === 0;
    default: return true;
  }
}

function compare(a: DeviceRow, b: DeviceRow, key: DeviceSort, descending: boolean): number {
  const flip = descending ? -1 : 1;
  /** Devices without a value come last both ways, as with numbers. */
  const words = (x: string | undefined, y: string | undefined) => (x && y ? flip * text(x, y) : x ? -1 : y ? 1 : 0);
  const share = (r: DeviceRow) => (r.signals ? r.mapped / r.signals : undefined);
  switch (key) {
    case 'type': return words(a.type ?? a.partNumber, b.type ?? b.partNumber);
    case 'buses': return words(a.buses.join(), b.buses.join());
    case 'sends': return flip * (a.sends.length - b.sends.length);
    case 'receives': return flip * (a.receives.length - b.receives.length);
    case 'sampling': return number(a.device.sampling?.rateHz, b.device.sampling?.rateHz, descending);
    case 'mapped': return number(share(a), share(b), descending);
    // The worst first, as in the signal catalogue.
    case 'problems': return flip * (b.errors.length - a.errors.length || b.warnings.length - a.warnings.length);
    default: return flip * text(a.device.id, b.device.id);
  }
}

const NOTHING: Record<DeviceGroup, string | undefined> = { subsystem: 'No subsystem', none: undefined, type: 'No LRU type', bus: 'Not connected' };

/** How the rows are grouped. Without a subsystem on any LRU there is nothing to group by, and the list is as it was. */
export const groupBy = (rows: DeviceRow[], group: DeviceGroup): DeviceGroup => (group === 'subsystem' && !rows.some((r) => r.subsystem !== undefined) ? 'none' : group);

/** Filters, groups and sorts. A device on two buses is listed under each. Buses and subsystems are headed in the order of the project. */
export function arrangeDevices(rows: DeviceRow[], view: DeviceView, buses: string[] = [], subsystems: string[] = []): Group<DeviceRow>[] {
  const words = wordsOf(view.search);
  const group = groupBy(rows, view.group);
  const titles = (r: DeviceRow) => (group === 'subsystem' ? [r.subsystem ?? NOTHING.subsystem!] : group === 'type' ? [r.type ?? NOTHING.type!] : group === 'bus' ? (r.buses.length ? r.buses : [NOTHING.bus!]) : ['']);
  return grouped(
    rows.filter((r) => passes(r, view.filter) && hasWords(r.hay, words)), titles,
    (a, b) => compare(a, b, view.sort, view.descending) || text(a.device.id, b.device.id),
    group === 'bus' ? buses : group === 'subsystem' ? subsystems : [], NOTHING[group],
  );
}
