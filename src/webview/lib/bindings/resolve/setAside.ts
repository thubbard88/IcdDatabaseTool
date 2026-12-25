import type { Project, SignalBinding, Target } from '../../../model/types';
import { signalById } from '../../lookup';
import type { Add } from './diagnostics';
import { subscriptionById } from './routes';
import type { SetAside } from './types';
import { idOf, keyOf, type Value } from './values';

/** Step 10: the bindings of values that are not in this design, whatever the configuration. */

const WHY: Record<SetAside, string> = {
  'lru-gone': 'the LRU is not in this design. Move the binding to another LRU, or remove it',
  'signal-gone': 'the signal is not in this design. Move the binding to another value, or remove it',
  'subscription-gone': 'the source it was for is gone. Move the binding to another value, or remove it',
  'not-sent': 'the LRU no longer sends the signal. Move the binding to another value, or remove it',
  'not-received': 'the LRU no longer receives the signal from that source. Move the binding to another value, or remove it',
};

export function setAside(p: Project, bindings: readonly SignalBinding[], values: Value[], targets: Target[], add: Add): void {
  const there = new Set(values.map((v) => v.key));
  const received = new Set(values.flatMap((v) => (v.subscription === undefined ? [] : [keyOf(v.lru, v.signal.id)])));
  const devices = new Map(p.devices.map((d) => [idOf(d), d]));
  const names = new Map(targets.map((t) => [t.id, t.name]));
  for (const b of bindings) {
    const cell = { record: b.id, lru: b.device, signal: b.signalId, subscription: b.subscriptionId, target: b.target };
    const who = `${devices.get(b.device)?.id ?? b.device}, ${signalById(p, b.signalId)?.name ?? b.signalId}, ${b.path}`;
    if (!names.has(b.target)) {
      add({ code: 'target-gone', level: 'warning', ...cell, message: `${who}: the binding is for ${b.target}, a target that is not there. Restore the target, or remove the binding.` });
      continue;
    }
    if (there.has(keyOf(b.device, b.signalId, b.subscriptionId))) continue;
    if (b.subscriptionId === undefined && received.has(keyOf(b.device, b.signalId))) {
      add({ code: 'source-not-named', level: 'warning', ...cell, message: `${who}: the ${names.get(b.target)} binding names no source. Move it to the source it is for.` });
      continue;
    }
    const reason: SetAside = !devices.has(b.device) ? 'lru-gone' : !signalById(p, b.signalId) ? 'signal-gone'
      : b.subscriptionId === undefined ? 'not-sent' : subscriptionById(p, b.subscriptionId)?.device !== b.device ? 'subscription-gone' : 'not-received';
    add({ code: 'set-aside', level: 'warning', ...cell, reason, message: `${who}: the ${names.get(b.target)} binding is set aside, because ${WHY[reason]}.` });
  }
}
