import type { InstalledDevice, InstanceDesign, InterfaceInput } from '../instances/types';
import { effectiveFrame } from '../instances/values';
import { frameAddress } from '../onWire';
import { addressesClash, addressWords } from '../../../core/protocols';

/** The ID that a unit waits for at an input where each unit has its own (issue 370). */
export const strapOf = (unit: Pick<InstalledDevice, 'strapped'> | undefined, input: InterfaceInput): string | undefined =>
  (input.configurable?.includes('address') ? unit?.strapped?.find((x) => x.input === input.id)?.address.trim() : undefined) || undefined;

/** Whether a message goes out under this ID, on this bus or on any. Undefined where it is sent on none, or has several frames. */
export function sentUnder(d: InstanceDesign, messageId: string, address: string, busId?: string): boolean | undefined {
  const all = d.realizations.filter((r) => r.messageId === messageId && !r.example && (busId === undefined || r.bus === busId)).flatMap((r) => {
    const bus = d.buses.find((b) => b.id === r.bus);
    const own = r.frames.length === 1 && bus && !addressWords(bus).isName ? effectiveFrame(d, r, r.frames[0]) : undefined;
    return own && bus ? [addressesClash(bus, frameAddress(bus, own) ?? '', address)] : [];
  });
  return all.length ? all.some(Boolean) : undefined;
}
