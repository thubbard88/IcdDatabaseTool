import type { Project, Signal } from '../../model/types';
import type { InterfaceInput, InterfaceRevision } from '../instances/types';
import { once } from '../once';
import { deviceById } from '../lookup';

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
  // By name: what is read goes by it.
  const inputs = new Map<string, { input: InterfaceInput; revision: InterfaceRevision }>();
  const names = new Map(p.devices.map((d) => [d.uid ?? d.id, d]));
  for (const s of p.records?.subscriptions ?? []) {
    const d = names.get(s.device);
    const revision = revisions.get(d?.interfaceRevision ?? '');
    const input = revision?.inputs.find((i) => i.id === s.input);
    if (d && input) inputs.set(`${s.messageId} ${d.id}`, { input, revision: revision! });
  }
  return inputs;
});

/** The input at which an LRU reads a message, by the name of the LRU. Undefined where no interface says it. */
export const inputAt = (p: Project, messageId: string, receiver: string): { input: InterfaceInput; revision: InterfaceRevision } | undefined =>
  readers(p).get(`${messageId} ${deviceById(p, receiver)?.id ?? receiver}`);

/** The slowest rate that is enough for a signal at a receiver, and whether it is a figure of the unit itself. */
export function neededRate(p: Project, messageId: string, receiver: string, s: Signal): { hz?: number; own: boolean } {
  const hz = inputAt(p, messageId, receiver)?.input.minRateHz;
  return hz === undefined ? { hz: s.rateHz, own: false } : { hz, own: true };
}
/** The coarsest step that is enough for a signal at a receiver. */
export function neededStep(p: Project, messageId: string, receiver: string, s: Signal): { step?: number; own: boolean } {
  const own = inputAt(p, messageId, receiver)?.input.resolution?.find((x) => x.signalId === s.id)?.value;
  if (own !== undefined) return { step: own, own: true };
  const step = s.resolution?.trim() ? Number(s.resolution) : NaN;
  return { ...(step > 0 ? { step } : {}), own: false };
}
/** The signal as the given receivers need it. Only where each of them says so itself does the figure of the aircraft give way. */
export function neededBy(p: Project, messageId: string, receivers: string[], s: Signal): Signal {
  if (!receivers.length || !p.records) return s;
  const steps = receivers.map((r) => neededStep(p, messageId, r, s));
  const rates = receivers.map((r) => neededRate(p, messageId, r, s));
  const next = { ...s };
  if (steps.some((x) => x.own) && steps.every((x) => x.step !== undefined)) next.resolution = String(Math.min(...steps.map((x) => x.step!)));
  if (rates.some((x) => x.own) && rates.every((x) => x.hz !== undefined)) next.rateHz = Math.max(...rates.map((x) => x.hz!));
  return next.resolution === s.resolution && next.rateHz === s.rateHz ? s : next;
}

/** What is wrong with the figures of an input. */
export function limitProblems(i: Limits & { name: string }): string[] {
  const figures = [['The slowest rate', i.minRateHz], ['The time-out', i.timeoutMs], ...(i.resolution ?? []).map((x) => ['The step of a signal', x.value] as const)] as const;
  return figures.flatMap(([what, x]) => (x !== undefined && !(x > 0) ? [`${what} of ${i.name.trim() || 'the input'} has to be above zero.`] : []));
}
