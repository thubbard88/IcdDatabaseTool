import type { Message, Project, Role, Signal, SoftwareMapping } from '../../core/model/types';
import { pathsByMessage, type SignalPath } from './bindings/paths';
import { variablesAt } from './bindings/pathVariables';
import { once } from './once';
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

/** One path of a signal in a message at an LRU, or the signal in the message where paths are not told apart. */
export interface PathCover {
  signalId: string;
  path?: SignalPath;
  mapping?: SoftwareMapping;
}

/**
 * Whether paths are told apart: once any name of the project says its path. Until then, as in every project from before, a
 * signal in a message is one thing to name however many paths bring it, and every count reads as it did. Nor are they in a
 * project in stored form, with IDs for names, whose paths cannot be listed.
 */
export const tellsPaths = (p: Project): boolean => saysPaths(p).yes;
const saysPaths = once((p: Project) => ({
  yes: !p.devices.some((d) => d.name !== undefined) && (p.mappings.some((m) => m.frameId !== undefined) || !!p.signalBindings?.some((b) => b.frameId !== undefined)),
}));

const pairs = (p: Project, device: string) => messagesAt(p, device).flatMap((message) => message.signalIds.filter((id) => signalById(p, id)).map((signalId) => ({ message, signalId })));

/** A line for each path of the LRU, with its variable. A signal that nothing carries has one line, so that it still counts. */
export function pathCover(p: Project, device: string): PathCover[] {
  return pairs(p, device).flatMap(({ message, signalId }): PathCover[] => {
    if (!tellsPaths(p)) return [{ signalId, mapping: mappingFor(p, device, signalId, message.id) }];
    // As the requirements and the exports give them: one variable for the value, or one for each path.
    const { one, each } = variablesAt(p, device, signalId, [message.id]);
    if (each) return each.map(({ path, mapping }) => ({ signalId, path, mapping }));
    const paths = pathsByMessage(p, device, signalId, message.id).filter((x) => x.messageId === message.id);
    return paths.length ? paths.map((path) => ({ signalId, path, mapping: one })) : [{ signalId, mapping: one }];
  });
}

/** How many of the LRU's paths have a variable. */
export function coverage(p: Project, device: string): { mapped: number; total: number } {
  const all = pathCover(p, device);
  return { mapped: all.filter((x) => x.mapping).length, total: all.length };
}

/** Whether there are more paths than signals to count, so that what is counted are paths. */
export const countsPaths = (p: Project, device: string): boolean => coverage(p, device).total > pairs(p, device).length;
