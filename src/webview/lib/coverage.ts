import type { Message, Project, Role, Signal, SoftwareMapping } from '../model/types';
import { messagesAt } from './lookup';
import { carrierBuses, roleOf, signalById } from './routing';
import { mappingFor } from './sources';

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
  for (const message of messagesAt(p, device)) {
    const role = roleOf(p, message.id, device);
    if (role === '') continue;
    const signals = message.signalIds.flatMap((id) => {
      const signal = signalById(p, id);
      return signal ? [{ signal, mapping: mappingFor(p, device, id, message.id) }] : [];
    });
    out.push({ message, role, buses: carrierBuses(p, message.id, device), signals, mapped: signals.filter((s) => s.mapping).length });
  }
  return out;
}

export function coverage(p: Project, device: string): { mapped: number; total: number } {
  const all = messagesAt(p, device).flatMap((m) => m.signalIds.filter((id) => signalById(p, id)).map((id) => mappingFor(p, device, id, m.id)));
  return { mapped: all.filter(Boolean).length, total: all.length };
}
