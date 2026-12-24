import type { Bus, Port, Project, Protocol } from '../model/types';
import { CARD_H, CARD_W } from './topology';

/** Creating and editing buses, and attaching devices to them. All functions return a new project. */

interface ProtocolDefaults {
  /** Short prefix suggested for a new bus name. */
  prefix: string;
  bitRate: number;
  loadLimitPct: number;
  color: string;
  fill: string;
  settings: [string, string][];
  /** The setting that holds the speed, which the load and timing calculations read. */
  rateLabel: string;
  /** True when one device transmits and the rest receive. */
  singleTransmitter?: boolean;
}

export const BUS_PROTOCOLS: Record<Exclude<Protocol, 'Discrete' | 'Analog'>, ProtocolDefaults> = {
  CAN: {
    prefix: 'CAN-', bitRate: 500_000, loadLimitPct: 50, color: '#6cb0ff', fill: '#243a55', rateLabel: 'Bit rate',
    settings: [['Bit rate', '500 kbit/s'], ['Identifier length', '11-bit'], ['Variant', 'Classic CAN 2.0'], ['Sample point', '87.5%'], ['Termination', '120 Ω, both ends'], ['Load limit', '50%']],
  },
  'ARINC 429': {
    prefix: 'A429-', bitRate: 100_000, loadLimitPct: 80, color: '#f2a654', fill: '#3a2f20', rateLabel: 'Speed', singleTransmitter: true,
    settings: [['Speed', 'High, 100 kbit/s'], ['Parity', 'Odd'], ['Minimum word gap', '4 bit times'], ['Load limit', '80%']],
  },
  Ethernet: {
    prefix: 'ETH-', bitRate: 100_000_000, loadLimitPct: 30, color: '#7dd3a8', fill: '#23382d', rateLabel: 'Speed',
    settings: [['Speed', '100BASE-TX'], ['Duplex', 'Full'], ['Transport', 'UDP over IPv4'], ['VLAN', 'None'], ['MTU', '1500 bytes'], ['Load limit', '30%']],
  },
  'RS-422': {
    prefix: 'RS422-', bitRate: 115_200, loadLimitPct: 70, color: '#b8c0cc', fill: '#2a2d34', rateLabel: 'Baud rate',
    settings: [['Baud rate', '115200'], ['Data bits', '8'], ['Parity', 'None'], ['Stop bits', '1'], ['Duplex', 'Full, point to point'], ['Load limit', '70%']],
  },
};

export type BusProtocol = keyof typeof BUS_PROTOCOLS;
export const isBusProtocol = (x: string): x is BusProtocol => x in BUS_PROTOCOLS;

/**
 * Reads a speed as bits per second: "500 kbit/s", "High, 100 kbit/s",
 * "12.5 kbps", "1 Mbit/s", "100BASE-TX", "115200". Undefined when it cannot.
 */
export function parseBitRate(text: string): number | undefined {
  const base = /(\d+)\s*(G)?BASE/i.exec(text);
  if (base) return Number(base[1]) * (base[2] ? 1e9 : 1e6);
  const m = /(\d+(?:\.\d+)?)\s*([kMG])?(?:\s*(?:bit\/s|bits\/s|bps|baud|b\/s))?/i.exec(text.replace(/(\d)[ ,](?=\d{3}\b)/g, '$1'));
  if (!m) return undefined;
  const scale = { k: 1e3, K: 1e3, M: 1e6, m: 1e6, G: 1e9, g: 1e9 }[m[2] ?? ''] ?? 1;
  const value = Number(m[1]) * scale;
  return value > 0 ? Math.round(value) : undefined;
}

/** "50%" or "50" → 50. Undefined unless it is above 0 and at most 100. */
export function parsePercent(text: string): number | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*%?\s*$/.exec(text);
  const value = m ? Number(m[1]) : NaN;
  return value > 0 && value <= 100 ? value : undefined;
}

function rateText(bps: number): string {
  if (bps >= 1e9) return `${bps / 1e9} Gbit/s`;
  if (bps >= 1e6) return `${bps / 1e6} Mbit/s`;
  if (bps >= 1e3) return `${bps / 1e3} kbit/s`;
  return `${bps} bit/s`;
}

/** One-line description shown next to the bus name. */
export function kindOf(protocol: Protocol, bitRate: number | undefined, settings: [string, string][]): string {
  if (protocol === 'ARINC 429') {
    const speed = settings.find(([l]) => l === 'Speed')?.[1] ?? '';
    return `ARINC 429, ${/low/i.test(speed) || (bitRate !== undefined && bitRate < 50_000) ? 'low' : 'high'} speed`;
  }
  if (protocol === 'RS-422') return bitRate ? `RS-422, ${bitRate} baud` : 'RS-422';
  return bitRate ? `${protocol}, ${rateText(bitRate)}` : protocol;
}

/** Why a name cannot be used for a new bus, or undefined when it can. */
export function busNameProblem(p: Project, name: string): string | undefined {
  const n = name.trim();
  if (!n) return 'Give the bus a name.';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(n)) return 'Use letters, digits, hyphens and underscores only, starting with a letter or digit.';
  if (p.buses.some((b) => b.name.toLowerCase() === n.toLowerCase())) return `A bus named ${p.buses.find((b) => b.name.toLowerCase() === n.toLowerCase())!.name} already exists.`;
  return undefined;
}

/** A free name such as CAN-B, following the names already in use. */
export function suggestBusName(p: Project, protocol: BusProtocol): string {
  const { prefix } = BUS_PROTOCOLS[protocol];
  const taken = new Set(p.buses.map((b) => b.name.toLowerCase()));
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (!taken.has((prefix + letter).toLowerCase())) return prefix + letter;
  for (let n = 1; ; n++) if (!taken.has(`${prefix}${n}`.toLowerCase())) return `${prefix}${n}`;
}

/** IDs are never reused: the next one follows the highest that exists. */
export function nextBusId(p: Project): string {
  const top = Math.max(0, ...p.buses.map((b) => Number(/^ICD-BUS-(\d+)$/.exec(b.id)?.[1] ?? 0)));
  return `ICD-BUS-${String(top + 1).padStart(4, '0')}`;
}

/** New buses are drawn as a bar under everything already on the connectivity diagram. */
export function diagramFor(p: Project): Bus['diagram'] {
  const xs = p.devices.map((d) => d.diagram.x);
  const bottoms = [
    ...p.devices.map((d) => d.diagram.y + CARD_H),
    ...p.buses.flatMap((b) => (b.diagram.kind === 'link' ? [] : [b.diagram.y + 40])),
  ];
  const left = xs.length ? Math.min(...xs) - 32 : 128;
  const right = xs.length ? Math.max(...xs) + CARD_W + 32 : 1040;
  return { kind: 'bar', x: left, y: (bottoms.length ? Math.max(...bottoms) : 300) + 72, w: right - left };
}

export function addBus(p: Project, name: string, protocol: BusProtocol): Project {
  if (busNameProblem(p, name)) return p;
  const d = BUS_PROTOCOLS[protocol];
  const settings = d.settings.map(([l, v]): [string, string] => [l, v]);
  const bus: Bus = {
    name: name.trim(), id: nextBusId(p), protocol, kind: kindOf(protocol, d.bitRate, settings), bitRate: d.bitRate, loadLimitPct: d.loadLimitPct,
    settings, draft: true, color: d.color, fill: d.fill, diagram: diagramFor(p),
  };
  return { ...p, buses: [...p.buses, bus] };
}

/** Why a setting's text is not usable, or undefined when it is. Only the speed and the load limit are interpreted. */
export function settingProblem(bus: Bus, label: string, value: string): string | undefined {
  const d = isBusProtocol(bus.protocol) ? BUS_PROTOCOLS[bus.protocol] : undefined;
  if (label === d?.rateLabel && parseBitRate(value) === undefined) return 'Enter a speed, for example 250 kbit/s.';
  if (label === 'Load limit' && parsePercent(value) === undefined) return 'Enter a percentage from 1 to 100.';
  return undefined;
}

/**
 * Changes one setting. The text is always kept as typed; the speed and load
 * limit used in calculations change only when the text can be read.
 */
export function setBusSetting(p: Project, busName: string, label: string, value: string): Project {
  return {
    ...p,
    buses: p.buses.map((b) => {
      if (b.name !== busName) return b;
      const settings = b.settings.map(([l, v]): [string, string] => [l, l === label ? value : v]);
      const next: Bus = { ...b, settings };
      const d = isBusProtocol(b.protocol) ? BUS_PROTOCOLS[b.protocol] : undefined;
      if (label === d?.rateLabel) {
        const rate = parseBitRate(value);
        if (rate !== undefined) next.bitRate = rate;
      }
      if (label === 'Load limit') {
        const pct = parsePercent(value);
        if (pct !== undefined) next.loadLimitPct = pct;
      }
      next.kind = kindOf(b.protocol, next.bitRate, settings);
      return next;
    }),
  };
}

export const setBusDraft = (p: Project, busName: string, draft: boolean): Project => ({
  ...p,
  buses: p.buses.map((b) => {
    if (b.name !== busName) return b;
    const { draft: _was, ...rest } = b;
    return draft ? { ...rest, draft: true } : rest;
  }),
});

/** Why a port cannot be added, or undefined when it can. */
export function portProblem(p: Project, device: string, port: string): string | undefined {
  const d = p.devices.find((x) => x.id === device);
  if (!d) return 'Choose a device.';
  if (!port.trim()) return 'Name the port on the device, for example CAN2.';
  if (d.ports.some((x) => x.bus !== '' && x.name.toLowerCase() === port.trim().toLowerCase())) return `${device} already has a port named ${port.trim()}.`;
  return undefined;
}

export function attachDevice(p: Project, busName: string, device: string, portName: string, role?: Port['role']): Project {
  if (portProblem(p, device, portName) || !p.buses.some((b) => b.name === busName)) return p;
  const name = portName.trim();
  return {
    ...p,
    devices: p.devices.map((d) => {
      if (d.id !== device) return d;
      // A port that is there but not wired gets wired; a name that is one of the LRU type's ports means that port.
      const at = d.ports.findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
      const def = (p.deviceTypes ?? []).find((t) => t.id === d.typeId)?.ports.find((x) => x.id.toLowerCase() === name.toLowerCase());
      const { role: _was, ...known }: Port = at >= 0 ? d.ports[at] : { name, bus: '', ...(def ? { portId: def.id } : {}) };
      const port: Port = { ...known, bus: busName, ...(role ? { role } : {}) };
      return { ...d, ports: at >= 0 ? d.ports.map((x, i) => (i === at ? port : x)) : [...d.ports, port] };
    }),
  };
}

export const detachDevice = (p: Project, busName: string, device: string): Project => ({
  ...p,
  devices: p.devices.map((d) => (d.id === device ? { ...d, ports: d.ports.filter((x) => x.bus !== busName) } : d)),
});

/** What still depends on a bus. It can be deleted only when this is empty. */
export function busInUse(p: Project, busName: string): string[] {
  const out: string[] = [];
  const carried = p.realizations.filter((r) => r.bus === busName && !r.example).length;
  const attached = p.devices.filter((d) => d.ports.some((x) => x.bus === busName)).length;
  const pins = p.connectors.filter((c) => Object.values(c.pins).some((pin) => pin[1] === busName)).length;
  if (carried) out.push(`${carried} ${carried === 1 ? 'message is' : 'messages are'} assigned to it`);
  if (attached) out.push(`${attached} ${attached === 1 ? 'device is' : 'devices are'} attached`);
  if (pins) out.push(`${pins} ${pins === 1 ? 'connector has' : 'connectors have'} pins on it`);
  return out;
}

export function removeBus(p: Project, busName: string): Project {
  if (busInUse(p, busName).length) return p;
  return { ...p, buses: p.buses.filter((b) => b.name !== busName), realizations: p.realizations.filter((r) => r.bus !== busName) };
}
