import type { Signal } from '../../src/core/model/types';
import type { Ids } from './ids';
import { signalName } from './names';
import type { Sig } from './spec';

/** The rows of the tables as signal records. */

const text = (n: number) => String(n).replace('-', '−');

export function signalRecord(x: Sig, ids: Ids): Signal {
  const numeric = x.type === 'float' || x.type === 'uint';
  const period = Math.ceil(1000 / x.rateHz);
  const latency = x.latencyMs ?? period;
  const name = signalName(x.name);
  const out: Signal = {
    id: ids.of('ICD-SIG-'), name, description: x.desc, type: x.type,
    ...(x.unit ? { unit: x.unit } : {}),
    ...(numeric ? { range: `${text(x.min!)} to ${text(x.max!)}`, min: x.min, max: x.max, resolution: String(x.res) } : {}),
    ...(x.type === 'bool' ? { range: 'false, true' } : {}),
    ...(x.type === 'enum' ? { range: x.values!.join(', '), enumValues: x.values!.map((v, value) => ({ value, name: v, meaning: `${x.desc}: ${v.toLowerCase().replaceAll('_', ' ')}` })) } : {}),
    rateHz: x.rateHz, latencyMs: latency,
    ...(x.bw ? { bandwidthHz: x.bw } : {}), ...(x.maxRate ? { maxRate: x.maxRate } : {}), ...(x.accuracy ? { accuracy: x.accuracy } : {}),
    ...(x.up ? { positiveDirection: x.up } : {}),
  };
  if (!x.crit) return out;
  const stale = `${3 * period} ms`;
  return {
    ...out,
    // Generous on purpose: what the sender takes, two periods on the wire and two at the receiver, and a margin.
    endToEndMs: x.endToEndMs ?? latency + 3 * period + 60,
    validWhen: x.valid ? `${signalName(x.valid)} is true` : x.type === 'bool' ? 'Always. It is itself a validity or a state' : 'The message is not stale',
    staleAfter: stale,
    valueOnLoss: x.onLoss ?? (x.type === 'bool' ? 'false' : x.type === 'enum' ? x.values![0] : 'Last valid value for 1 s, then marked invalid'),
  };
}
