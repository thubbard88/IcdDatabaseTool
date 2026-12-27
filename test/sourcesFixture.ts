import { emptyProject } from '../src/core/model/empty';
import type { Bus, Device, Project, Realization, Role } from '../src/core/model/types';
import { sampleProject } from '../src/webview/model/sample';

/** One message: who sends it to whom, and on which buses. The signal is SIG unless another is named. */
export interface Sent { from: string | string[]; to: string[]; on: string[]; signal?: string }
/** Every LRU has one port for each bus it needs. */
export function project(sent: Sent[]): Project {
  const can = sampleProject().buses.find((b) => b.name === 'CAN-A')!;
  const wired = new Map<string, Set<string>>();
  for (const s of sent) for (const d of [s.from, s.to].flat()) wired.set(d, new Set([...(wired.get(d) ?? []), ...s.on]));
  const names = [...new Set(sent.flatMap((s) => s.on))];
  return {
    ...emptyProject(),
    signals: [...new Set(sent.map((s) => s.signal ?? 'SIG'))].map((id) => ({ id, name: id, type: 'float' })),
    buses: names.map((name, i): Bus => ({ ...can, name, id: `ICD-BUS-${i + 1}` })),
    devices: [...wired].map(([id, on], i): Device => ({ id, uid: `ICD-DEV-${i + 1}`, title: id, ports: [...on].map((bus, k) => ({ id: `P${k + 1}`, name: `CAN${k + 1}`, bus })), diagram: { x: 0, y: 0 } })),
    messages: sent.map((s, i) => ({ id: `M${i + 1}`, name: `M${i + 1}`, subsystemId: '', signalIds: [s.signal ?? 'SIG'], requirements: [] })),
    realizations: sent.flatMap((s, i) => s.on.map((bus): Realization => ({ id: `R${i + 1}-${bus}`, messageId: `M${i + 1}`, bus, title: '', frames: [{ id: `R${i + 1}-${bus}-F1`, address: `0x${i + 1}`, rateHz: 50, payloadBytes: 8 }] }))),
    roles: Object.fromEntries(sent.map((s, i) => [`M${i + 1}`, Object.fromEntries([...[s.from].flat().map((d) => [d, 'P' as Role]), ...s.to.map((d) => [d, 'S' as Role])])])),
  } as Project;
}
