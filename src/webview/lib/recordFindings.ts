import type { Project } from '../../core/model/types';
import type { Finding } from '../../core/checks';
import { sortFindings } from '../../core/dispositions';
import { once } from '../../core/once';
import { messagesOf } from './review';
import { checksOf } from '../../core/shared';
import { messageText } from '../../core/sources';

/** The findings of the project by the record they are about, worked out once for each version of it and not for each record that is looked at. */

export interface About {
  finding: Finding;
  /** A warning someone accepted with a reason. */
  accepted: boolean;
}
interface Index {
  signal: Map<string, About[]>;
  /** About the message as a whole, or something of it that is no single signal. */
  message: Map<string, About[]>;
  /** By name, as findings go by it. */
  device: Map<string, About[]>;
  bus: Map<string, About[]>;
}
const BUS_SCREENS = ['buses', 'analog', 'discretes', 'code'];

/** Signals a finding is directly about, from the places it leads to. */
export const signalsAbout = (p: Project, f: Finding): string[] => {
  const known = new Set(f.targets.flatMap((t) => [t.target?.signal, t.screen === 'signals' || t.screen === 'timing' ? t.param : undefined]).filter((x) => x !== undefined));
  return known.size ? p.signals.filter((s) => known.has(s.id)).map((s) => s.id) : [];
};

const indexOf = once((p: Project): Index => {
  const out: Index = { signal: new Map(), message: new Map(), device: new Map(), bus: new Map() };
  const put = (at: Map<string, About[]>, id: string, x: About) => { const here = at.get(id); if (here) here.push(x); else at.set(id, [x]); };
  const { open, accepted } = sortFindings(checksOf(p), p.dispositions);
  for (const x of [...open.map((finding) => ({ finding, accepted: false })), ...accepted.map((a) => ({ finding: a.finding, accepted: true }))]) {
    const signals = signalsAbout(p, x.finding);
    new Set(x.finding.devices).forEach((name) => put(out.device, name, x));
    new Set(x.finding.targets.flatMap((t) => (t.param !== undefined && BUS_SCREENS.includes(t.screen) ? [t.param] : []))).forEach((name) => put(out.bus, name, x));
    signals.forEach((id) => put(out.signal, id, x));
    if (!signals.length) messagesOf(p, x.finding).forEach((id) => put(out.message, id, x));
  }
  return out;
});

export interface FindingsAbout {
  own: About[];
  /** Of the messages that carry a signal, and so not about it alone. */
  inherited: { message: string; found: About[] }[];
}

export const findingsOf = (kind: 'message' | 'device' | 'bus') => (p: Project, id: string): FindingsAbout => ({ own: indexOf(p)[kind].get(id) ?? [], inherited: [] });

export function findingsOfSignal(p: Project, id: string): FindingsAbout {
  const { signal, message } = indexOf(p);
  return {
    own: signal.get(id) ?? [],
    inherited: p.messages.filter((m) => m.signalIds.includes(id) && message.has(m.id)).map((m) => ({ message: messageText(p, m), found: message.get(m.id)! })),
  };
}
