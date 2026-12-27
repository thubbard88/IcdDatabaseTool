import type { Project, Realization, Signal } from '../model/types';
import type { InterfaceInput, InterfaceRevision } from '../instances/types';
import { once } from '../once';
import { connectionsOf } from '../connections';
import { faultSentence, inputLimitFaults, isPositive } from '../inputFaults';
import { deviceById } from '../lookup';
import { list } from '../routing';

/**
 * What one receiver needs of what it reads, by its own document: how often, after how long it takes the value as lost,
 * and in what steps. Each takes the place of the figure of the aircraft, at that receiver and nowhere else.
 */

type Limits = Pick<InterfaceInput, 'minRateHz' | 'timeoutMs' | 'resolution' | 'configurable'>;

/** "at least 20 Hz, times out after 150 ms, [Baro Altitude] in steps of 4 ft". Empty where the input states none. */
export function limitsText(signals: readonly Signal[], i: Limits): string {
  return [
    ...(i.minRateHz === undefined ? [] : [`at least ${i.minRateHz} Hz`]),
    ...(i.timeoutMs === undefined ? [] : [`times out after ${i.timeoutMs} ms`]),
    ...(i.resolution ?? []).map((x) => { const s = signals.find((y) => y.id === x.signalId); return `${s?.name ?? x.signalId} in steps of ${x.value}${s?.unit ? ` ${s.unit}` : ''}`; }),
    ...(i.configurable?.includes('address') ? ['ID set on each unit'] : []),
  ].join(', ');
}

const readers = once((p: Project) => {
  const revisions = new Map(p.records?.interfaces.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  // By message, and then by name of the LRU: what is read goes by it.
  const inputs = new Map<string, Map<string, { input: InterfaceInput; revision: InterfaceRevision }>>();
  const names = new Map(p.devices.map((d) => [d.uid ?? d.id, d]));
  for (const s of p.records?.subscriptions ?? []) {
    const d = names.get(s.device);
    const revision = revisions.get(d?.interfaceRevision ?? '');
    const input = revision?.inputs.find((i) => i.id === s.input);
    if (!d || !input) continue;
    const own = inputs.get(s.messageId);
    if (own) own.set(d.id, { input, revision: revision! }); else inputs.set(s.messageId, new Map([[d.id, { input, revision: revision! }]]));
  }
  return inputs;
});

/** The input at which an LRU reads a message, by the name of the LRU. Undefined where no interface says it. */
export function inputAt(p: Project, messageId: string, receiver: string): { input: InterfaceInput; revision: InterfaceRevision } | undefined {
  const own = readers(p).get(messageId);
  return own?.get(deviceById(p, receiver)?.id ?? receiver);
}

/** The slowest rate that is enough for a signal at a receiver, and whether it is a figure of the unit itself. */
export function neededRate(p: Project, messageId: string, receiver: string, s: Signal): { hz?: number; own: boolean } {
  const hz = inputAt(p, messageId, receiver)?.input.minRateHz;
  return isPositive(hz) ? { hz, own: true } : { hz: s.rateHz, own: false };
}
/** The coarsest step that is enough for a signal at a receiver. */
export function neededStep(p: Project, messageId: string, receiver: string, s: Signal): { step?: number; own: boolean } {
  const own = inputAt(p, messageId, receiver)?.input.resolution?.find((x) => x.signalId === s.id)?.value;
  if (isPositive(own)) return { step: own, own: true };
  const step = s.resolution?.trim() ? Number(s.resolution) : NaN;
  return { ...(step > 0 ? { step } : {}), own: false };
}
/** A signal with the rate and step that a path has to give it, and who needs them where that is a figure of a unit and not of the aircraft. */
export interface Needed { signal: Signal; rateBy: string[]; stepBy: string[] }

/** The strictest of what the given receivers need. Where one states a figure of its own, that of the aircraft does not count for it. */
export function neededBy(p: Project, messageId: string, receivers: readonly string[], s: Signal): Needed {
  const none: Needed = { signal: s, rateBy: [], stepBy: [] };
  if (!receivers.length || !p.records) return none;
  const steps = receivers.map((r) => ({ r, ...neededStep(p, messageId, r, s) }));
  const rates = receivers.map((r) => ({ r, ...neededRate(p, messageId, r, s) }));
  const signal = { ...s };
  let [rateBy, stepBy]: string[][] = [[], []];
  if (steps.some((x) => x.own)) {
    const least = Math.min(...steps.flatMap((x) => x.step ?? []));
    signal.resolution = String(least);
    stepBy = steps.filter((x) => x.own && x.step === least).map((x) => x.r);
  }
  if (rates.some((x) => x.own)) {
    const most = Math.max(...rates.flatMap((x) => x.hz ?? []));
    signal.rateHz = most;
    rateBy = rates.filter((x) => x.own && x.hz === most).map((x) => x.r);
  }
  return rateBy.length || stepBy.length || signal.resolution !== s.resolution || signal.rateHz !== s.rateHz ? { signal, rateBy, stepBy } : none;
}

/** The receivers that a transmission reaches. */
export const receiversOn = (p: Project, r: Realization): string[] => connectionsOf(p, r.messageId).routes.filter((x) => x.paths.some((y) => y.realization === r)).map((x) => x.receiver);
/** What a transmission has to give a signal, for all whom it reaches. */
export const neededOn = (p: Project, r: Realization) => {
  const to = receiversOn(p, r);
  // Where none of them has a need of its own, each signal is needed as it is.
  if (!to.some((d) => inputAt(p, r.messageId, d))) return (s: Signal): Needed => ({ signal: s, rateBy: [], stepBy: [] });
  return (s: Signal): Needed => neededBy(p, r.messageId, to, s);
};
/** "that FCC-A needs by its own description" */
export const ownWords = (by: string[]): string => `that ${list(by)} ${by.length === 1 ? 'needs by its' : 'need by their'} own description`;

/** Receivers that take the value as lost between two frames: the time from one to the next is longer than they wait. */
export function timedOut(p: Project, r: Realization, rateHz: number): { receiver: string; timeoutMs: number; input: InterfaceInput }[] {
  if (!(rateHz > 0)) return [];
  return receiversOn(p, r).flatMap((receiver) => {
    const input = inputAt(p, r.messageId, receiver)?.input;
    return isPositive(input?.timeoutMs) && 1000 / rateHz > input!.timeoutMs! * (1 + 1e-9) ? [{ receiver, timeoutMs: input!.timeoutMs!, input: input! }] : [];
  });
}

/** What is wrong with the figures of an input, for the form of it. */
export const limitProblems = (i: Limits & { name: string }): string[] => inputLimitFaults(i).map(faultSentence);
