import { keptDesign } from '../../storage/records';
import type { DeviceType, Project } from '../../core/model/types';
import type { InterfaceRevision } from './instances/types';
import { ofSignals } from './bindings/data';
import { placeOf } from './bindings/paths';
import { definitionRevision, deviceOf, interfaceRevision } from './instances/values';
import { signalVariables } from './discreteVariables';

/** What the interface of an LRU needs of its hardware, held against other hardware. */
export interface InterfaceFit {
  /** "ADC-500 air data 1.2" */
  label: string;
  own: InterfaceRevision;
  /** It is made for this hardware. */
  runs: boolean;
  /** Each message and input, with the ports that the interface names for it and those of them that the hardware has. */
  needs: { name: string; sent: boolean; required: boolean; ports: string[]; there: string[] }[];
  /** What does not fit, in words. */
  problems: string[];
}

/** Undefined for an LRU without an interface. `device` is its permanent ID. */
export function interfaceFit(p: Project, device: string, type: DeviceType | undefined): InterfaceFit | undefined {
  const d = keptDesign(p);
  const own = interfaceRevision(d, deviceOf(d, device)?.interfaceRevision);
  if (!own) return undefined;
  const label = `${own.name} ${own.label}`;
  const runs = !!type && own.typeIds.includes(type.id);
  if (!type) return { label, own, runs, needs: [], problems: [] };
  const has = (ports: string[]) => ports.filter((x) => type.ports.some((y) => y.id === x));
  const needs = [
    ...own.outputs.map((o) => ({ name: definitionRevision(d, o.definition)?.name ?? o.definition, sent: true, required: o.required, ports: o.ports, there: has(o.ports) })),
    ...own.inputs.map((i) => ({ name: i.name, sent: false, required: i.required, ports: i.ports, there: has(i.ports) })),
  ];
  return {
    label, own, runs, needs,
    problems: [
      ...(runs ? [] : [`${label} is not made for ${type.name || 'the new type'}.`]),
      ...needs.flatMap((x) => (x.ports.length && !x.there.length ? [`${type.name || 'The new type'} has no port ${x.ports.join(' or ')}, where the description ${x.sent ? 'sends' : 'reads'} ${x.name}.`] : [])),
    ],
  };
}

/** The ports of an LRU that a transmission, a source, a variable or a signal binding names by ID, or by the one path that it can only mean. */
export function portsNamed(p: Project, device: string): Set<string> {
  const d = keptDesign(p);
  const own = new Set(d.messages.filter((m) => m.publisher === device).map((m) => m.id));
  const name = p.devices.find((x) => (x.uid ?? x.id) === device)?.id;
  const names = [...signalVariables(p).filter((m) => m.device === name), ...ofSignals(p).filter((b) => b.device === device)];
  return new Set([
    ...names.flatMap((x) => { const at = x.frameId === undefined ? placeOf(p, x) : undefined; return x.port ?? (at?.at === 'path' ? at.path.port : undefined) ?? []; }),
    ...d.realizations.flatMap((r) => (r.port !== undefined && own.has(r.messageId) ? [r.port] : [])),
    ...d.subscriptions.flatMap((s) => (s.device === device ? (s.bindings ?? []).map((b) => b.port) : [])),
  ]);
}
