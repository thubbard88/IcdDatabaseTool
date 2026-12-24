import type { Message, Project, Role, Signal, SoftwareMapping } from '../model/types';
import { carrierBuses, roleOf, signalById } from './routing';

/** Per-device software mapping: which signals a device handles and which are mapped. */

export interface DeviceMessage {
  message: Message;
  role: Exclude<Role, ''>;
  buses: string[];
  signals: { signal: Signal; mapping?: SoftwareMapping }[];
  mapped: number;
}

export function deviceMessages(p: Project, device: string): DeviceMessage[] {
  const out: DeviceMessage[] = [];
  for (const message of p.messages) {
    const role = roleOf(p, message.id, device);
    if (role === '') continue;
    const signals = message.signalIds.flatMap((id) => {
      const signal = signalById(p, id);
      return signal ? [{ signal, mapping: p.mappings.find((m) => m.device === device && m.signalId === id) }] : [];
    });
    out.push({ message, role, buses: carrierBuses(p, message.id, device), signals, mapped: signals.filter((s) => s.mapping).length });
  }
  return out;
}

export function coverage(p: Project, device: string): { mapped: number; total: number } {
  const all = deviceMessages(p, device);
  return { mapped: all.reduce((n, m) => n + m.mapped, 0), total: all.reduce((n, m) => n + m.signals.length, 0) };
}
