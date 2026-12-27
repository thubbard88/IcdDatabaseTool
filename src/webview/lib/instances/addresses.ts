import type { Bus, Frame } from '../../../core/model/types';
import { addressProblem, addressTwins, frameAddress, parseAddress } from '../frames';
import { addressWords, withBusTypes } from '../../../core/protocols';
import { setValue } from './installations';
import type { Edited, InstanceDesign, Transmission } from './types';
import { configurable, definitionRevision, deviceName, deviceOf, effectiveFrame, messageLabel, messageOf } from './values';

/** Installations of one definition that share a bus send their frames under one address, until all but one get another. */

export interface AddressChange {
  /** Frame ID of the transmission. */
  frame: string;
  /** "ADC-C.AirData_Status" */
  label: string;
  from: string;
  /** Absent when it cannot be given one here. */
  to?: string;
  why?: string;
}
export interface SharedAddress {
  address: string;
  /** Who keeps it: the first in the project. */
  keeps: string;
  changes: AddressChange[];
}

/** Far enough for any free place, and an end where there is none. */
const TRIES = 2048;

/** The addresses on a bus that several instances of one definition use, with a free one for each but the first. */
export const sharedAddresses = (d: InstanceDesign, busId: string): SharedAddress[] => withBusTypes(d.busTypes, () => {
  const bus = d.buses.find((b) => b.id === busId);
  if (!bus) return [];
  const owner = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, x.id] as const)));
  const here = d.realizations.filter((r) => r.bus === busId && !r.example).flatMap((r) => r.frames.flatMap((own) => {
    const f = effectiveFrame(d, r, own);
    return f && frameAddress(bus, f) ? [{ r, f }] : [];
  }));
  const definitionOf = (r: Transmission) => owner.get(messageOf(d, r.messageId)?.definition ?? '');
  const taken = here.map(({ f }) => ({ f }));
  const settled = new Set<Frame>();
  const out: SharedAddress[] = [];
  for (const { r, f } of here) {
    if (settled.has(f) || !definitionOf(r)) continue;
    const twins = addressTwins(bus, here, f).filter((x) => !settled.has(x.f) && x.r.messageId !== r.messageId && definitionOf(x.r) === definitionOf(r));
    if (!twins.length) continue;
    const label = (x: Transmission) => { const m = messageOf(d, x.messageId); return m ? messageLabel(d, m) : x.messageId; };
    const from = frameAddress(bus, f)!;
    const changes = twins.map((x): AddressChange => {
      settled.add(x.f);
      const row = { frame: x.f.id, label: label(x.r), from };
      const why = refusal(d, bus, x.r);
      if (why) return { ...row, why };
      const to = freeAddress(bus, taken, x.f, from);
      if (to === undefined) return { ...row, why: `No free ${addressWords(bus).noun} was found. Choose one by hand.` };
      taken.push({ f: { ...x.f, address: to } });
      return { ...row, to };
    });
    out.push({ address: from, keeps: label(r), changes });
  }
  return out;
});

function refusal(d: InstanceDesign, bus: Bus, r: Transmission): string | undefined {
  const m = messageOf(d, r.messageId);
  const { noun, isName } = addressWords(bus);
  if (isName) return `The ${noun} belongs to the definition, so it is the same for every LRU.`;
  if (configurable(d, m).includes('address')) return undefined;
  const pinned = deviceOf(d, m?.publisher)?.interfaceRevision !== undefined;
  const name = m?.publisher === undefined ? definitionRevision(d, m?.definition ?? '')?.name ?? r.messageId : deviceName(d, m.publisher);
  return pinned ? `The description of ${name} does not let an LRU set its own ${noun}. That takes a new revision of it.` : `No description for ${name} lets it set its own ${noun}.`;
}

/** The next one up, and only then one below. */
function freeAddress(bus: Bus, taken: { f: Frame }[], f: Frame, from: string): string | undefined {
  const start = parseAddress(from);
  if (start === undefined) return undefined;
  const width = /^0x([0-9a-f]+)/i.exec(from)?.[1].length;
  const text = (n: number) => (width ? `0x${n.toString(16).toUpperCase().padStart(width, '0')}` : String(n));
  const fits = (n: number) => { const next = { ...f, address: text(n) }; return n >= 0 && !addressProblem(bus, text(n)) && !addressTwins(bus, taken, next).length; };
  for (const step of [1, -1]) for (let i = 1; i <= TRIES; i++) if (fits(start + step * i)) return text(start + step * i);
  return undefined;
}

/** Sets the proposed addresses, as one edit. Those without one stay as they are. */
export const giveAddresses = (d: InstanceDesign, changes: AddressChange[]): Edited =>
  changes.filter((c) => c.to !== undefined).reduce<Edited>((x, c) => {
    if (x.problems.length) return { ...x, design: d };
    const priority = x.design.realizations.flatMap((r) => r.frames).find((f) => f.id === c.frame)?.priority;
    const next = setValue(x.design, c.frame, 'address', { address: c.to, ...(priority === undefined ? {} : { priority }) });
    return next.problems.length ? { ...next, design: d } : next;
  }, { design: d, problems: [], notes: [] });
