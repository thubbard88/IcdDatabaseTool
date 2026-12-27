import { pathsByMessage, type SignalPath } from '../../src/core/bindings/paths';
import type { InstanceDesign } from '../../src/core/instances/types';
import { messagesAt } from '../../src/core/lookup';
import { roleOf, signalById } from '../../src/core/routing';
import type { Project, SoftwareMapping } from '../../src/core/model/types';
import { pinName } from './names';

/** A variable for every signal, and every path of it, in the software of the flight control computers, displays and engine controllers. */

const TYPE: Record<string, string> = { float: 'float32', uint: 'uint16', bool: 'boolean', enum: 'uint8' };
const SIMULATED = /Sidestick (Pitch|Roll)|(Aileron|Elevator|Rudder) (Command|Position)\]/;
const snake = (text: string) => pinName(text).toLowerCase().replace(/^_|_$/g, '');

export function softwareMappings(p: Project, design: InstanceDesign, lrus: string[]): SoftwareMapping[] {
  const nameOf = new Map(design.devices.map((d) => [d.id, d.name!]));
  const publisher = new Map(design.messages.map((m) => [m.id, nameOf.get(m.publisher ?? '') ?? '']));
  const out: SoftwareMapping[] = [];
  for (const device of lrus) {
    // All paths of each signal together: one variable for the value, or one for each path where there are several.
    const signals = new Map<string, SignalPath[]>();
    for (const message of messagesAt(p, device)) {
      if (roleOf(p, message.id, device) === '') continue;
      for (const signalId of message.signalIds) {
        const own = signals.get(signalId) ?? signals.set(signalId, []).get(signalId)!;
        own.push(...pathsByMessage(p, device, signalId, message.id).filter((x) => x.messageId === message.id));
      }
    }
    const used = new Set<string>();
    for (const [signalId, paths] of signals) {
      const signal = signalById(p, signalId)!;
      const each = paths.length ? paths : [undefined];
      for (const path of each) {
        const from = path?.subscriptionId ? publisher.get(path.messageId)! : '';
        const base = from ? `in.${snake(from)}.${snake(signal.name)}` : `out.${snake(signal.name)}`;
        let variable = each.length > 1 ? `${base}_${snake(path!.bus)}` : base;
        for (let n = 2; used.has(variable); n += 1) variable = `${base}_${snake(path!.bus)}_${n}`;
        used.add(variable);
        const where = !path || (!path.subscriptionId && each.length === 1) ? {}
          : { frameId: path.frameId, ...(path.subscriptionId ? { subscriptionId: path.subscriptionId, port: path.port } : {}) };
        // A few values have a name in the simulation as well, for software in the loop.
        const simulation = device === 'FCC-1' && SIMULATED.test(signal.name) ? { simulation: `sim.fcc_1.${variable}` } : {};
        out.push({ device, signalId, variable, type: TYPE[signal.type] ?? 'float32', requirement: '', ...simulation, ...where });
      }
    }
  }
  return out;
}
