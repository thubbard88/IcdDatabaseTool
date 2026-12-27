import type { InstanceDesign } from '../../src/core/instances/types';
import type { Engine } from './engine';
import type { Ids } from './ids';
import { pinName, signalName } from './names';
import { discBus, type Plan } from './plan';

/** The hard-wired signals: one link for each pair of LRUs, on the pins that the connectors give them. */

const SOURCE: [string, string][] = [['Output', 'Switch to ground'], ['Maximum sink current', '100 mA'], ['Voltage when closed', '1.5 V or less at 100 mA'], ['Leakage when open', '10 µA or less']];
const RECEIVER: [string, string][] = [['Input', 'Pulled up internally'], ['Reads ground below', '3.5 V'], ['Reads open above', '14 V'], ['Debounce', '20 ms'], ['Max latency', '50 ms']];

export function discreteLinks(d: InstanceDesign, engine: Engine, plan: Plan, ids: Ids) {
  const pin = (device: string, name: string) => {
    for (const c of d.connectors.filter((x) => x.dev === device)) {
      const found = Object.entries(c.pins).find(([, p]) => p[0] === pinName(name));
      if (found) return `${c.ref}-${found[0]}`;
    }
    throw new Error(`No pin for ${name}.`);
  };
  for (const link of plan.discretes) {
    const from = engine.devices.get(link.from)!;
    const to = engine.devices.get(link.to)!;
    d.discreteLinks.push({
      bus: engine.busId(discBus(link)), from, to,
      discretes: link.names.map(([name, on, off]) => ({
        id: ids.record('discrete'), name: signalName(name), type: 'Open / ground', activeState: 'Ground' as const, unpoweredSource: 'Open' as const,
        pins: `${pin(from, name)} to ${pin(to, name)}`, trueLabel: on, falseLabel: off,
      })),
      source: SOURCE, receiver: RECEIVER,
    });
  }
}
