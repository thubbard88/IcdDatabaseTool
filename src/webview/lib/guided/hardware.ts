import { settled } from '../../../storage/names';
import type { Device, DeviceType, PortType, Project, Signal } from '../../../core/model/types';
import { addBus, busNameProblem, isBusProtocol, setBusSetting } from '../busEdit';
import { addDevice } from '../deviceEdit';
import { editRecords } from '../editRecords';
import { subsystemProblem } from '../editMessage';
import { editInterface } from '../instances/revisions';
import { portFacts, withPort } from '../newPort';
import { isPositive } from '../inputFaults';
import { deleteType, installType, ratesText, saveType, typeImpact, typeProblems, wirePort } from '../interfaces';
import { endpointsOf, portLabel, typeOf, wiringFaults, type Endpoint } from '../ports';
import { busByName, deviceById, list } from '../routing';
import { isNotSet } from '../../../core/protocols/custom';
import { parseBitRate } from '../../../core/protocols/read';
import { busProtocols, carriesFrames, defaultsOf, portFits, valueOf } from '../../../core/protocols';
import { samplingMethods, setDeviceSampling } from '../sampling';
import { plainName } from '../newSignal';
import { CARD_W } from '../topology';
import { nextId, usedIds } from '../usedIds';
import { typedProblem } from '../typedSetting';

/**
 * Hardware defined in a guided workflow. Each edit is staged in the
 * draft and applied, in order, to a copy of the project. An edit that no longer
 * fits is left out and said so; nothing is ever rewired to make room for it.
 */

/** InterfaceRevision.id, and InterfaceInput.id in it. */
export interface InputAt { revision: string; input: string }
const inputAt = (p: Project, { revision, input }: InputAt) => {
  const of = p.records?.interfaces.flatMap((x) => x.revisions).find((r) => r.id === revision && r.state !== 'released');
  const found = of?.inputs.find((i) => i.id === input);
  return of && found && { of, input: found };
};
/** "Air data C of FCC-700 interface 1.0 arrives there too." */
export const inputsText = (p: Project, all: InputAt[] = []): string => {
  const names = all.flatMap((x) => { const at = inputAt(p, x); return at ? [`${at.input.name} of ${at.of.name} ${at.of.label}`] : []; });
  return names.length ? `${list(names)} ${names.length === 1 ? 'arrives' : 'arrive'} there too.` : '';
};

export type StagedEdit =
  /** `accepted` is typeEvidence, needed when installations already use the type. */
  | { kind: 'type'; type: DeviceType; accepted?: string; /** It did not exist, so its ID must still be free. */ fresh?: true }
  | { kind: 'subsystem'; id: string; name: string }
  /** A definition made for the draft of a message, with the permanent ID it was promised. */
  | { kind: 'signal'; signal: Signal }
  /** `uid` is the permanent ID it was promised. */
  | { kind: 'device'; id: string; title: string; typeId: string; uid?: string; subsystemId?: string; hardwarePart?: string }
  | { kind: 'install'; device: string; typeId: string }
  /**
   * A port that the hardware gets as none is free. `forBus` is what it was wanted for: Bus.id, and the LRUs, as the draft
   * names them. `inputs` name the ports that they arrive at, in a revision that is not released, and name this one too.
   */
  | { kind: 'port'; typeId: string; port: PortType; forBus?: { id: string; devices: string[] }; inputs?: InputAt[] }
  | { kind: 'sampling'; device: string; rateHz?: number; method: string }
  /** `uid` is the permanent ID it was promised. A setting that is `NOT_SET` is stored as not known. */
  | { kind: 'bus'; name: string; protocol: string; settings: Record<string, string>; uid?: string }
  | { kind: 'busSetting'; bus: string; label: string; value: string }
  /** `port` is a PortType.id, or the port's name where the LRU has no type. */
  | { kind: 'wire'; device: string; port: string; bus: string };

export const NOT_SET = 'Not set';

export const portKey = (e: Endpoint) => e.portId ?? e.name;
export const portOf = (p: Project, device: string, port: string): Endpoint | undefined => {
  const d = deviceById(p, device);
  return d && endpointsOf(p, d).find((e) => portKey(e) === port);
};

/** What changing a type does to the LRUs that are installations of it. Undefined when there are none. */
export function typeEvidence(p: Project, type: DeviceType): string | undefined {
  // The impact goes through every route of the project, on every key pressed in a form.
  if (!p.devices.some((d) => d.typeId === type.id)) return undefined;
  const { installations, removed, changed } = typeImpact(p, type);
  return JSON.stringify([type, installations, removed, changed]);
}

/** Pins a text such as "J1 / 3-4" or "J1-3, J1-4" names. Undefined when it cannot be read. */
export function readPins(text: string | undefined): Set<string> | undefined {
  if (!text?.trim()) return undefined;
  const out = new Set<string>();
  let connector = '';
  for (const part of text.split(/[,;]|\band\b/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^(?:([A-Za-z]+\d+)\s*[/:–-]?\s*)?(?:pins?\s*)?([A-Za-z]{1,2}|\d+)(?:\s*[-–]\s*([A-Za-z]{1,2}|\d+))?$/i.exec(part);
    if (!m) return undefined;
    if (m[1]) connector = m[1].toUpperCase();
    const [from, to] = [m[2], m[3] ?? m[2]];
    if (/^\d+$/.test(from) && /^\d+$/.test(to)) for (let n = Number(from); n <= Math.min(Number(to), Number(from) + 200); n++) out.add(`${connector} ${n}`);
    else for (const x of [from, to]) out.add(`${connector} ${x}`);
  }
  return out.size ? out : undefined;
}

/** Wired ports of the same LRU whose type gives them the same connector pins. */
export function pinFaults(p: Project, e: Endpoint): string[] {
  const mine = readPins(e.type?.connectorPins);
  const d = deviceById(p, e.device);
  if (!mine || !d) return [];
  return endpointsOf(p, d).filter((x) => x.bus && x.type && x.type.id !== e.type!.id).flatMap((x) => {
    const both = [...(readPins(x.type!.connectorPins) ?? [])].filter((pin) => mine.has(pin));
    return both.length ? [`${portLabel(e)} uses connector pin ${list(both.map((b) => b.trim()))}, which ${x.name} already uses.`] : [];
  });
}

/** Why a port cannot be wired to a bus, whether or not it is wired already. */
export function wireProblem(p: Project, e: Endpoint, bus: string): string | undefined {
  if (e.missing) return `${portLabel(e)} refers to a port its LRU type does not have. Repair that on Installed LRUs first.`;
  if (e.bus && e.bus !== bus) return `${portLabel(e)} is already wired to ${e.bus}. This workflow does not rewire a port that is in use.`;
  return [...wiringFaults(p, e, bus), ...pinFaults(p, e)][0];
}

/** Why an edit cannot be made to this project, or undefined when it can. */
export function editProblem(p: Project, e: StagedEdit): string | undefined {
  switch (e.kind) {
    case 'type': {
      if (e.fresh && usedIds(p).has(e.type.id)) return `The ID ${e.type.id} is taken now. Take this LRU back and define it again.`;
      const wrong = typeProblems(e.type)[0];
      if (wrong) return wrong;
      const others = (p.deviceTypes ?? []).filter((t) => t.id !== e.type.id);
      const text = (t: DeviceType) => [t.name, t.partNumber, t.revision].map((x) => (x ?? '').trim().toLowerCase()).join('|');
      const twin = others.find((t) => text(t) === text(e.type));
      if (twin) return `${twin.name}${twin.revision ? ` revision ${twin.revision}` : ''} is already defined. Use it, or give this one its own part number or revision.`;
      const evidence = typeEvidence(p, e.type);
      return evidence && evidence !== e.accepted ? 'Other LRUs use this type. Review what the change does to them first.' : undefined;
    }
    case 'subsystem':
      return p.subsystems.some((s) => s.id === e.id) ? `The subsystem ID ${e.id} is taken now.` : subsystemProblem(p, e.name);
    case 'signal': {
      if (usedIds(p).has(e.signal.id)) return `The ID ${e.signal.id} is taken now.`;
      const twin = p.signals.find((s) => plainName(s.name) === plainName(e.signal.name));
      return twin && `${twin.name} already exists as ${twin.id}.`;
    }
    case 'device': {
      if (!e.id.trim()) return 'Give the LRU a short name.';
      const twin = p.devices.find((d) => d.id.toLowerCase() === e.id.trim().toLowerCase());
      if (twin) return `${twin.id} is already installed.`;
      if (!e.title.trim()) return 'Say what the LRU is.';
      if (e.subsystemId && !p.subsystems.some((s) => s.id === e.subsystemId)) return 'Its subsystem is not in this project.';
      return (p.deviceTypes ?? []).some((t) => t.id === e.typeId) ? undefined : 'Choose its LRU type.';
    }
    case 'install':
      if (!deviceById(p, e.device)) return `${e.device} is not in this project.`;
      return (p.deviceTypes ?? []).some((t) => t.id === e.typeId) ? undefined : 'Choose an LRU type.';
    case 'port': {
      const type = p.deviceTypes?.find((t) => t.id === e.typeId);
      if (!type) return 'The hardware that was to get a new port is no longer in the project.';
      const id = e.port.id.trim();
      if (!id) return `Give the new port of ${type.name} a name.`;
      if (type.ports.some((x) => x.id.toLowerCase() === id.toLowerCase())) return `${type.name} has a port ${id} already. Give the new one another name.`;
      return e.inputs?.every((x) => inputAt(p, x)) ?? true ? undefined : `A need that was to arrive at the new port ${id} of ${type.name} is gone or released.`;
    }
    case 'sampling':
      if (!deviceById(p, e.device)) return `${e.device} is not in this project.`;
      if (e.rateHz !== undefined && !isPositive(e.rateHz)) return 'The read rate must be above zero.';
      return !e.method || samplingMethods(p).some((m) => m.id === e.method) ? undefined : 'Choose a sampling method from the list.';
    case 'bus': {
      const wrong = busNameProblem(p, e.name);
      if (wrong) return wrong;
      if (!isBusProtocol(e.protocol)) return `${e.protocol} is not a protocol a bus can be made with here.`;
      const bus = busByName(addBus(p, e.name, e.protocol), e.name.trim())!;
      return Object.entries(e.settings).map(([label, value]) => (value === NOT_SET ? undefined : typedProblem(bus, label, value))).find(Boolean);
    }
    case 'busSetting': {
      const bus = busByName(p, e.bus);
      return bus ? typedProblem(bus, e.label, e.value) : `${e.bus} is not in this project.`;
    }
    case 'wire': {
      const end = portOf(p, e.device, e.port);
      if (!deviceById(p, e.device)) return `${e.device} is not in this project.`;
      if (!end) return `${e.device} has no port ${e.port}.`;
      if (!busByName(p, e.bus)) return e.bus ? `${e.bus} is not in this project.` : 'Choose a bus.';
      return end.bus === e.bus ? `${portLabel(end)} is already wired to ${e.bus}.` : wireProblem(p, end, e.bus);
    }
  }
}

/** To the right of what is on the connectivity diagram already. */
function place(p: Project): Device['diagram'] {
  const last = p.devices.reduce<Device | undefined>((a, d) => (a && a.diagram.x >= d.diagram.x ? a : d), undefined);
  return last ? { x: last.diagram.x + CARD_W + 96, y: last.diagram.y } : { x: 160, y: 216 };
}

/** Makes an edit that `editProblem` has nothing against. */
export function applyEdit(p: Project, e: StagedEdit): Project {
  switch (e.kind) {
    case 'type': return saveType(p, e.type);
    case 'subsystem': return { ...p, subsystems: [...p.subsystems, { id: e.id, name: e.name.trim() }] };
    case 'signal': return { ...p, signals: [...p.signals, e.signal] };
    case 'device':
      if (e.uid) return settled(addDevice(p, e.id, e.title, e.typeId, { uid: e.uid, ...(e.subsystemId ? { subsystemId: e.subsystemId } : {}), ...(e.hardwarePart ? { hardwarePart: e.hardwarePart } : {}) }));
      return installType(settled({ ...p, devices: [...p.devices, { id: e.id.trim(), uid: nextId(p, 'devices'), title: e.title.trim(), ports: [], diagram: place(p) }] }), e.id.trim(), e.typeId);
    case 'install': return installType(p, e.device, e.typeId);
    case 'port': {
      const id = e.port.id.trim();
      const q = saveType(p, withPort(p.deviceTypes!.find((t) => t.id === e.typeId)!, { ...e.port, id }));
      return (e.inputs ?? []).reduce((x, { revision, input }) => editRecords(x, (d, newId) => editInterface(d, revision, (c) => ({ ...c, inputs: c.inputs.map((i) => (i.id === input ? { ...i, ports: [...i.ports, id] } : i)) }), newId)).project, q);
    }
    case 'sampling': return setDeviceSampling(p, e.device, { method: e.method, rateHz: e.rateHz ?? null });
    case 'bus': return Object.entries(e.settings).reduce((q, [label, value]) => setBusSetting(q, e.name.trim(), label, value), addBus(p, e.name, e.protocol, e.uid));
    case 'busSetting': {
      const bus = busByName(p, e.bus)!;
      const known = bus.settings.some(([l]) => l === e.label);
      const q = known ? p : { ...p, buses: p.buses.map((b) => (b === bus ? { ...b, settings: [...b.settings, [e.label, e.value] as [string, string]] } : b)) };
      return setBusSetting(q, e.bus, e.label, e.value);
    }
    case 'wire': return wirePort(p, portOf(p, e.device, e.port)!, e.bus);
  }
}

/** What a route asks of the ports of one LRU. */
export interface PortUse {
  sends: boolean;
  receives: boolean;
  /** Protocols it can go over, as far as the rest of the route says. None when nothing does. */
  protocols: string[];
}
export type PortNeed = 'direction' | 'rates' | 'variant';
export const NEED_NAMES: Record<PortNeed, string> = { direction: 'direction', rates: 'supported rates', variant: 'variant' };

/** Ports of a type that could serve the route, each with what the check would still find not defined. Empty once one of them is complete: the others are nobody's concern here. */
export function portNeeds(ports: PortType[], use: PortUse): { index: number; needs: PortNeed[] }[] {
  const out = ports.flatMap((x, index) => {
    const wrongWay = (x.direction === 'Transmit' && !use.sends) || (x.direction === 'Receive' && !use.receives);
    if (wrongWay || !carriesFrames(x) || (use.protocols.length && !use.protocols.some((k) => portFits(k, x) || portFits(x.protocol, { protocol: k })))) return [];
    const needs: PortNeed[] = [];
    if (!x.direction) needs.push('direction');
    if (!x.rates?.length) needs.push('rates');
    if (!x.variant?.trim() && usualSetting(x.protocol, 'Variant')) needs.push('variant');
    return [{ index, needs }];
  });
  return out.some((x) => !x.needs.length) ? [] : out;
}

const usualSetting = (protocol: string, label: string | undefined) => {
  const initial = valueOf(defaultsOf(protocol))?.settings.find((s) => s.label === label)?.initial;
  return initial && !isNotSet(initial) ? initial : undefined;
};
/** What a port of this protocol is usually said to support, to choose from or to follow. */
export function usualFor(protocol: string): { rates: string[]; variants: string[] } {
  const rate = parseBitRate(usualSetting(protocol, valueOf(defaultsOf(protocol))?.rateLabel) ?? '');
  const variant = usualSetting(protocol, 'Variant');
  // A port of one protocol can be made for a bus of another, and says so in its variant: CAN for CAN FD.
  const others = busProtocols().filter((x) => x !== protocol && portFits(x, { protocol, variant: x }));
  return { rates: rate ? [ratesText([rate])] : [], variants: [...(variant ? [variant] : []), ...others] };
}

export interface Staged {
  project: Project;
  /** Edits left out, and why. */
  problems: { index: number; text: string }[];
}

export function withStaged(p: Project, edits: StagedEdit[]): Staged {
  const out: Staged = { project: p, problems: [] };
  edits.forEach((e, index) => {
    const text = editProblem(out.project, e);
    if (text) out.problems.push({ index, text });
    else out.project = applyEdit(out.project, e);
  });
  return out;
}

/** Takes one edit back, and with it every later one that needed it, so that nothing is left hanging. */
export function unstage(p: Project, edits: StagedEdit[], index: number): StagedEdit[] {
  const kept = edits.filter((_, i) => i !== index);
  const before = new Set(withStaged(p, edits).problems.map((x) => edits[x.index]));
  const orphans = new Set(withStaged(p, kept).problems.map((x) => kept[x.index]).filter((e) => !before.has(e)));
  let left = kept.filter((e) => !orphans.has(e));
  // A type or a subsystem that was only staged for an LRU taken back is not needed either.
  const taken = edits[index];
  if (taken.kind === 'device' || taken.kind === 'install') {
    const all = withStaged(p, left).project;
    left = left.filter((e) => e.kind !== 'type' || (p.deviceTypes ?? []).some((t) => t.id === e.type.id) || deleteType(all, e.type.id) === all);
    left = left.filter((e) => e.kind !== 'subsystem' || all.devices.some((d) => d.subsystemId === e.id));
  }
  return left;
}

/** One line for the list of staged definitions. */
export function editText(p: Project, e: StagedEdit): string {
  const typeName = (id: string) => (p.deviceTypes ?? []).find((t) => t.id === id)?.name ?? id;
  switch (e.kind) {
    case 'type': return `LRU type ${e.type.name}${e.type.revision ? `, revision ${e.type.revision}` : ''}`;
    case 'subsystem': return `Subsystem ${e.name}`;
    case 'signal': return `Signal ${e.signal.name}`;
    case 'device': return `Install ${e.id} as ${typeName(e.typeId)}`;
    case 'install': return `${e.device} is of the type ${typeName(e.typeId)}`;
    case 'port': return `New port ${e.port.id.trim()} on ${typeName(e.typeId)}, the hardware of ${list(p.devices.filter((d) => d.typeId === e.typeId).map((d) => d.id))}: ${portFacts(e.port)}${e.inputs?.length ? `. ${inputsText(p, e.inputs)}` : ''}`;
    case 'sampling': return `${e.device} reads ${e.rateHz ? `at ${e.rateHz} Hz` : 'at a rate not set'}`;
    case 'bus': {
      const rate = e.settings[valueOf(defaultsOf(e.protocol))?.rateLabel ?? ''];
      return `Bus ${e.name}, ${e.protocol}${rate ? `, ${rate}` : ''}`;
    }
    case 'busSetting': return `${e.bus}: ${e.label.toLowerCase()} ${e.value}`;
    case 'wire': return `Wire ${e.device} ${e.port} to ${e.bus}`;
  }
}

/** Installations of the same type that a change to one LRU leaves alone. */
export const sameType = (p: Project, device: string): string[] => {
  const d = deviceById(p, device);
  const type = d && typeOf(p, d);
  return type ? p.devices.filter((x) => x.id !== device && x.typeId === type.id).map((x) => x.id) : [];
};
