/** A small event simulation of CAN arbitration. It only shows what can happen, so no bound may be below it. */
import type { RefMessage } from './can';

export interface SimulatedMessage extends RefMessage {
  /** Time of the first event. */
  phase: number;
  /** Delay from the event to the queue for each instance: 0 up to the jitter. */
  delay(instance: number): number;
  /** Time on the bus of each instance: at most `time`. */
  length(instance: number): number;
}

/** Longest time from event to end of frame that was seen, for each message. */
export function simulateCan(
  messages: SimulatedMessage[],
  bit: number,
  end: number,
  /** Whether this start of a frame is hit by an error, and how much of the frame was sent until then. */
  hit?: (start: number, length: number) => { sent: number; recovery: number } | null
): number[] {
  const seen = messages.map(() => 0);
  const next = messages.map(() => 0);
  const event = (at: number, instance: number) => messages[at].phase + instance * messages[at].period;
  const queued = (at: number, instance: number) => event(at, instance) + messages[at].delay(instance);
  let now = 0;
  while (now < end) {
    // One ID is one mailbox queue: its instances leave in order.
    const ready = messages.map((_, at) => queued(at, next[at]));
    const first = Math.min(...ready);
    if (first > now) now = first;
    // A frame that comes less than one bit after the start still takes part in the arbitration.
    let winner = -1;
    messages.forEach((message, at) => {
      if (ready[at] > now && ready[at] >= now + bit) return;
      if (winner < 0 || message.priority < messages[winner].priority) winner = at;
    });
    const length = messages[winner].length(next[winner]);
    const error = hit?.(now, length);
    if (error) {
      now += error.sent + error.recovery;
      continue;
    }
    now += length;
    seen[winner] = Math.max(seen[winner], now - event(winner, next[winner]));
    next[winner]++;
  }
  return seen;
}
