import type { AnalogField } from '../../../core/analogEdit';
import type { AnalogChannel } from '../../../core/model/types';
import type { Here, SharedField } from './here';

/** The fields of a form of Analog I/O that the description says. The description of an end and its cable are of the LRU itself. */
const KEYS: Record<string, string[]> = { filter: ['filter.response', 'filter.order'] };

export function endShared(here: Here | undefined, f: AnalogField): SharedField | undefined {
  if (!here || f.key === 'description') return undefined;
  const fixed = !here.part ? 'The description does not have this hardware, so its values cannot be changed. Checks says what to do.'
    : f.key === 'port' && 'port' in here.part ? `The description says that ${here.part.name} is at the port ${here.part.port} of the LRU type. Which port of ${here.device} that is follows from its wiring.` : undefined;
  return { here, keys: KEYS[f.key] ?? [f.key], label: f.label, ...(fixed ? { fixed } : {}) };
}
/** Of the channel itself the source says how it is carried, and the scaling where it is for this signal. */
export function channelShared(source: Here | undefined, c: AnalogChannel, f: AnalogField): SharedField | undefined {
  const part = source?.part;
  if (!source || part?.kind !== 'analog') return undefined;
  const scaled = part.modes.find((m) => m.id === source.use.mode)?.scaling?.signalId === c.signalId || !!source.use.own?.some((o) => o.field === 'scaling');
  return f.key === 'quantity' || (f.key === 'scaling' && scaled) ? { here: source, keys: [f.key], label: f.label } : undefined;
}
