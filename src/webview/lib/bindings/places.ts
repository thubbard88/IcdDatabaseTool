import type { Frame, Project, Realization } from '../../../core/model/types';
import { frameSignals } from '../frames';
import { busByName, carrierBuses, realizationsOf } from '../routing';
import type { ValueRow } from './rows';

/** Where a value is sent: each frame, or analog channel, that carries it on a bus that reaches the LRU. */
export interface Place {
  messageId: string;
  realization: Realization;
  /** Absent on an analog link. */
  frame?: Frame;
  /** ARINC 429 label, or the address of another frame. */
  label?: string;
  rateHz?: number;
  encoding?: string;
}

export function placesOf(p: Project, row: ValueRow): Place[] {
  const id = row.signal.id;
  return row.messages.flatMap((m) => {
    const buses = new Set(carrierBuses(p, m.id, row.device));
    return realizationsOf(p, m.id).filter((r) => buses.has(r.bus)).flatMap((realization): Place[] => {
      const channel = realization.channels?.find((c) => c.signalId === id);
      if (channel) return [{ messageId: m.id, realization }];
      return realization.frames.filter((f) => frameSignals(p, realization, f).signalIds.includes(id)).map((frame) => ({
        messageId: m.id, realization, frame, rateHz: frame.rateHz,
        label: frame.address === undefined ? undefined : `${busByName(p, realization.bus)?.protocol === 'ARINC 429' ? 'Label' : 'Frame ID'} ${frame.address}`,
        encoding: frame.layout?.fields.find((x) => x.signalId === id)?.detail,
      }));
    });
  });
}
