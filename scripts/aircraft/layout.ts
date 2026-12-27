import type { InstanceDesign } from '../../src/core/instances/types';
import { protocolOf } from './names';
import type { Plan } from './plan';

/**
 * Where the new LRUs and buses stand on the Topology diagram: below what was there, system by system. The LRUs of a
 * system are in rows, and under them each bus that the system sends on has a height of its own, so no two cover each other.
 */

const CARD = { w: 200, h: 88 };
const GAP = 56;
const BAR = 40;
const PER_ROW = 8;
const TOP = 800;
const LEFT = 160;

export function layout(d: InstanceDesign, plan: Plan, device: (lru: string) => string) {
  const systems = new Map<string, string[]>();
  for (const [name, x] of plan.lrus) (systems.get(x.unit.subsystem) ?? systems.set(x.unit.subsystem, []).get(x.unit.subsystem)!).push(name);
  const on = new Map<string, { lru: string; sends: boolean }[]>();
  for (const [lru, wires] of plan.wires) for (const w of wires) (on.get(w.bus) ?? on.set(w.bus, []).get(w.bus)!).push({ lru, sends: w.sends });

  const at = new Map<string, { x: number; y: number }>();
  const placed = new Set<string>();
  let y = TOP;
  for (const names of systems.values()) {
    names.forEach((name, i) => at.set(name, { x: LEFT + (i % PER_ROW) * (CARD.w + GAP), y: y + Math.floor(i / PER_ROW) * (CARD.h + GAP) }));
    y += Math.ceil(names.length / PER_ROW) * (CARD.h + GAP);
    for (const [bus, ends] of on) {
      if (placed.has(bus) || !ends.some((e) => e.sends && names.includes(e.lru))) continue;
      const record = d.buses.find((b) => b.name === bus)!;
      // A bus of the start data stays where it was.
      if (!bus.startsWith('ETH-AV1')) {
        placed.add(bus);
        if (ends.length === 2 || protocolOf(bus) === 'Analog' || protocolOf(bus) === 'Discrete') record.diagram = { kind: 'link', route: 'over' };
        else {
          const xs = ends.map((e) => at.get(e.lru)?.x).filter((x): x is number => x !== undefined);
          const from = Math.min(...xs, ...names.map((n) => at.get(n)!.x));
          const to = Math.max(...xs, from) + CARD.w;
          record.diagram = { kind: 'bar', x: from, y, w: to - from };
          y += BAR + 16;
        }
      }
    }
    y += GAP;
  }
  for (const [name, where] of at) d.devices.find((x) => x.id === device(name))!.diagram = where;
}
