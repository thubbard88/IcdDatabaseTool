import type { Project } from '../../core/model/types';
import { deviceById } from './routing';

/** Interfaces that have at least one connector pin on a device. */
export function wiredInterfaces(p: Project, device: string): Set<string> {
  const out = new Set<string>();
  for (const c of p.connectors) {
    if (c.dev !== device) continue;
    for (const pin of Object.values(c.pins)) if (pin[1]) out.add(pin[1]);
  }
  return out;
}

/** Buses a device has a port on, but no connector pins for yet. A port that is not wired needs none. */
export function portsWithoutPins(p: Project, device: string): string[] {
  const d = deviceById(p, device);
  if (!d) return [];
  const wired = wiredInterfaces(p, device);
  return d.ports.map((port) => port.bus).filter((bus) => bus !== '' && !wired.has(bus));
}

/** The connector on a device that carries a bus, if any pin is assigned to it. */
export function connectorFor(p: Project, device: string, bus: string): string | undefined {
  // An unassigned pin has '' for its interface, which must not match an unwired port.
  if (!bus) return undefined;
  return p.connectors.find((c) => c.dev === device && Object.values(c.pins).some((pin) => pin[1] === bus))?.ref;
}

/** Signal names used on more than one pin of the same connector. */
export function duplicatePinNames(p: Project): string[] {
  const out: string[] = [];
  for (const c of p.connectors) {
    const names = Object.values(c.pins).map((pin) => pin[0]).filter(Boolean);
    names.forEach((n, i) => {
      if (names.indexOf(n) !== i) out.push(`${c.dev} ${c.ref} ${n}`);
    });
  }
  return out;
}
