import type { InstanceDesign } from '../../src/core/instances/types';
import type { Connector, PinDef } from '../../src/core/model/types';
import { discBus, type Plan, type Wire } from './plan';
import { pinName, protocolOf } from './names';
import type { Engine } from './engine';

/** A connector, or several, for every installed LRU, with the pins of every wired port. */

const PINS: Record<string, [suffix: string, wire: string][]> = {
  'ARINC 429': [['A', 'Shielded twisted pair, 75 Ω'], ['B', 'Pair with the pin before']],
  CAN: [['H', 'Twisted pair, 120 Ω'], ['L', 'Pair with the pin before']],
  'CAN FD': [['H', 'Twisted pair, 120 Ω'], ['L', 'Pair with the pin before']],
  Ethernet: [['TX_P', 'Cat 6A pair 1'], ['TX_N', 'Cat 6A pair 1'], ['RX_P', 'Cat 6A pair 2'], ['RX_N', 'Cat 6A pair 2']],
  'RS-422': [['TXD_P', 'Twisted pair 1'], ['TXD_N', 'Twisted pair 1'], ['RXD_P', 'Twisted pair 2'], ['RXD_N', 'Twisted pair 2']],
  FlexRay: [['BP', 'Shielded twisted pair, 100 Ω'], ['BM', 'Pair with the pin before']],
  Analog: [['HI', 'Shielded twisted pair'], ['LO', 'Pair with the pin before'], ['SHLD', 'Shield']],
};
const SIZES: [type: string, pins: number][] = [['DE-9', 9], ['DB-25', 25], ['DD-50', 50]];

export function connectors(d: InstanceDesign, engine: Engine, plan: Plan, installed: (lru: string) => boolean) {
  for (const [lru, wires] of plan.wires) {
    const device = engine.devices.get(lru);
    if (!device || !installed(lru) || d.connectors.some((c) => c.dev === device) || !wires.length) continue;
    addPins(d, engine, plan, device, wires);
  }
}

/** Connectors for these wired ports, numbered after those that the LRU has. */
export function addPins(d: InstanceDesign, engine: Engine, plan: Plan, device: string, wires: Wire[]) {
  const had = Math.max(0, ...d.connectors.filter((c) => c.dev === device).map((c) => Number(c.ref.replace(/\D/g, ''))));
  const groups: [string, PinDef][][] = [];
  for (const w of wires) {
    const protocol = protocolOf(w.bus);
    const bus = engine.busId(w.bus);
    const name = w.port.replaceAll(' ', '_');
    let pins: [string, PinDef][];
    const link = plan.discretes.filter((x) => discBus(x) === w.bus);
    if (protocol === 'Discrete') {
      const other = engine.devices.get(w.sends ? link[0].to : link[0].from);
      pins = link.flatMap((x) => x.names).map(([n], i) => [n, [pinName(n), bus, w.sends ? 'Out' : 'In', `${n}, single wire`, other ? `{${other}}` : '']]);
    } else {
      pins = PINS[protocol].map(([suffix, wire]) => {
        const way = protocol === 'ARINC 429' || protocol === 'Analog' ? (w.sends ? 'Out' : 'In') : suffix.startsWith('TX') ? 'Out' : suffix.startsWith('RX') ? 'In' : 'In / out';
        return [suffix, [`${name}_${suffix}`, bus, way, wire, `{${bus}}`]];
      });
    }
    const last = groups.at(-1);
    if (last && last.length + pins.length <= 50) last.push(...pins);
    else groups.push(pins);
  }
  groups.forEach((pins, i) => {
    const type = SIZES.find(([, n]) => pins.length <= n)![0];
    d.connectors.push({ dev: device, ref: `J${had + i + 1}`, type, gender: i % 2 ? 'socket' : 'pin', pins: Object.fromEntries(pins.map(([, pin], k) => [String(k + 1), pin])) } satisfies Connector);
  });
}
