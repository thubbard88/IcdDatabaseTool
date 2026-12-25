import type { Message, Project, Signal, SoftwareMapping } from '../../model/types';
import { deviceMessages } from '../coverage';
import { list, publishersOf } from '../routing';
import { isApart } from '../signalCatalogue';
import { mappingFor, otherSources, subscriptionOf } from '../sources';
import { FIELDS, pathForNew, withoutEmpty, withOwnMapping, type MappingField } from './ofSource';

/**
 * The rows of Signal bindings: one for each value of one LRU (docs/design/signal-bindings.md, section 4).
 * A value is a signal the LRU sends, however many messages carry it, or a signal it receives by one subscription.
 */
export interface ValueRow {
  /** The same as long as the value is there. */
  key: string;
  device: string;
  signal: Signal;
  role: 'Sends' | 'Receives';
  /** The messages that carry it. Several only for a value that is sent. */
  messages: Message[];
  /** Who sends it, for a value that is received. */
  from?: string;
  /** What the flight software of the LRU calls it. */
  mapping?: SoftwareMapping;
}

export function valueRows(p: Project, device: string): ValueRow[] {
  const rows = new Map<string, ValueRow>();
  for (const { message, role, signals } of deviceMessages(p, device)) {
    const sends = role === 'P';
    for (const { signal, mapping } of signals) {
      const key = JSON.stringify(sends ? [device, signal.id] : [device, signal.id, subscriptionOf(p, message.id, device) ?? message.id]);
      const known = rows.get(key);
      if (known) {
        known.messages.push(message);
        known.mapping ??= mapping;
        continue;
      }
      rows.set(key, {
        key, device, signal, mapping, messages: [message], role: sends ? 'Sends' : 'Receives',
        ...(sends ? {} : { from: list(publishersOf(p, message)) || 'nobody' }),
      });
    }
  }
  return [...rows.values()];
}

/** "[Mach]", or "[Mach] from ADC-L": which row, in the label of a box or a cell. */
export const rowText = (row: ValueRow): string => row.signal.name + (row.from === undefined ? '' : ` from ${row.from}`);

export type { MappingField };

/** The project with one field of a value's software mapping changed. The same project where nothing changes. */
export function withMapping(p: Project, row: ValueRow, field: MappingField, value: string): Project {
  const { device, signal, messages: [message] } = row;
  if (otherSources(p, device, signal.id).length) return withOwnMapping(p, device, signal.id, message.id, { [field]: value });
  const cur = mappingFor(p, device, signal.id, message.id);
  if ((cur?.[field] ?? '') === value) return p;
  const path = cur ? undefined : pathForNew(p, device, signal.id, message.id);
  if (path === 'none') return p;
  const subscriptionId = row.role === 'Receives' && (path || isApart(p, device, message.id, signal.id)) ? subscriptionOf(p, message.id, device) : undefined;
  const next: SoftwareMapping = { device, signalId: signal.id, variable: '', type: '', requirement: '', ...cur, ...path, ...(subscriptionId === undefined ? {} : { subscriptionId }), [field]: value };
  withoutEmpty(next);
  const empty = FIELDS.every((f) => !next[f]);
  const rest = () => p.mappings.filter((m) => m !== cur);
  return { ...p, mappings: empty ? rest() : cur ? p.mappings.map((m) => (m === cur ? next : m)) : [...p.mappings, next] };
}
