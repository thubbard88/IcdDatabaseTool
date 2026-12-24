import type { Device, DeviceType, Message, Project } from '../model/types';
import { grouped, hasWords, number, text, wordsOf, type Group } from './catalogue';
import type { Finding } from './checks';
import { rolesOf } from './lookup';

/** The rows of the device catalogue, and how they are searched, filtered, grouped and sorted. */

export interface DeviceRow {
  device: Device;
  /** Its LRU type with the revision, or the ID it names when there is no such type. Absent when it names none. */
  type?: string;
  /** What the LRU type says, or else the device itself. */
  partNumber?: string;
  /** Buses and links its ports are wired to. */
  buses: string[];
  /** Messages it has a role in, delivered or not. */
  sends: Message[];
  receives: Message[];
  /** Counted as on Software: a signal in two messages counts in each. */
  mapped: number;
  signals: number;
  errors: Finding[];
  warnings: Finding[];
  /** It receives something, and how often it samples that is not known. */
  unsampled: boolean;
  /** What a search looks through, in lower case. */
  hay: string;
}

const typeName = (t: DeviceType) => (t.revision ? `${t.name}, revision ${t.revision}` : t.name);

/** One pass over each collection, so that hundreds of devices and thousands of messages stay quick. */
export function deviceRows(p: Project, findings: Finding[]): DeviceRow[] {
  const types = new Map((p.deviceTypes ?? []).map((t) => [t.id, t]));
  const subsystems = new Map(p.subsystems.map((s) => [s.id, s.name]));
  const known = new Set(p.signals.map((s) => s.id));
  const mapped = new Map<string, Set<string>>();
  for (const m of p.mappings) {
    const of = mapped.get(m.device);
    if (of) of.add(m.signalId);
    else mapped.set(m.device, new Set([m.signalId]));
  }
  const rows = new Map(p.devices.map((device): [string, DeviceRow] => {
    const type = types.get(device.typeId ?? '');
    return [device.id, {
      device, type: type ? typeName(type) : device.typeId, partNumber: type?.partNumber?.trim() || device.hardwarePart,
      buses: [...new Set(device.ports.map((port) => port.bus).filter(Boolean))],
      sends: [], receives: [], mapped: 0, signals: 0, errors: [], warnings: [], unsampled: false, hay: '',
    }];
  }));
  for (const m of p.messages) {
    const signals = m.signalIds.filter((id) => known.has(id));
    for (const [device, role] of rolesOf(p, m.id)) {
      const row = rows.get(device);
      if (!row) continue;
      (role === 'P' ? row.sends : row.receives).push(m);
      const own = mapped.get(device);
      row.signals += signals.length;
      if (own) row.mapped += signals.filter((id) => own.has(id)).length;
    }
  }
  for (const f of findings) {
    if (f.level === 'Info') continue;
    for (const device of new Set(f.devices)) rows.get(device)?.[f.level === 'Error' ? 'errors' : 'warnings'].push(f);
  }
  for (const row of rows.values()) {
    const d = row.device;
    row.unsampled = row.receives.length > 0 && !d.sampling?.rateHz;
    row.hay = [d.id, d.title, d.uid, row.type, row.partNumber, subsystems.get(d.subsystemId ?? ''), d.hardwarePart, d.softwarePart, ...row.buses, ...[...row.sends, ...row.receives].flatMap((m) => [m.name, m.id])]
      .filter(Boolean).join(' ').toLowerCase();
  }
  return [...rows.values()];
}

export type DeviceSort = 'name' | 'type' | 'buses' | 'sends' | 'receives' | 'sampling' | 'mapped' | 'problems';
export type DeviceGroup = 'none' | 'type' | 'bus';
export type DeviceFilter = 'all' | 'problems' | 'unsampled' | 'unconnected';

export interface DeviceView {
  search: string;
  filter: DeviceFilter;
  group: DeviceGroup;
  sort: DeviceSort;
  descending: boolean;
}

export const DEFAULT_DEVICE_VIEW: DeviceView = { search: '', filter: 'all', group: 'none', sort: 'name', descending: false };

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

const NOTHING: Record<DeviceGroup, string | undefined> = { none: undefined, type: 'No LRU type', bus: 'Not connected' };

/** Filters, groups and sorts. A device on two buses is listed under each. */
export function arrangeDevices(rows: DeviceRow[], view: DeviceView, buses: string[] = []): Group<DeviceRow>[] {
  const words = wordsOf(view.search);
  const titles = (r: DeviceRow) => (view.group === 'type' ? [r.type ?? NOTHING.type!] : view.group === 'bus' ? (r.buses.length ? r.buses : [NOTHING.bus!]) : ['']);
  return grouped(
    rows.filter((r) => passes(r, view.filter) && hasWords(r.hay, words)), titles,
    (a, b) => compare(a, b, view.sort, view.descending) || text(a.device.id, b.device.id),
    view.group === 'bus' ? buses : [], NOTHING[view.group],
  );
}
