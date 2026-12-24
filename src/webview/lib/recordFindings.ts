import type { Project } from '../model/types';
import type { Finding } from './checks';
import { sortFindings } from './dispositions';
import { once } from './once';
import { messagesOf } from './review';
import { checksOf } from './shared';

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
}

/** Signals a finding is directly about, from the places it leads to. */
export const signalsAbout = (p: Project, f: Finding): string[] => {
  const known = new Set(f.targets.flatMap((t) => [t.target?.signal, t.screen === 'signals' || t.screen === 'timing' ? t.param : undefined]).filter((x) => x !== undefined));
  return known.size ? p.signals.filter((s) => known.has(s.id)).map((s) => s.id) : [];
};

const indexOf = once((p: Project): Index => {
  const out: Index = { signal: new Map(), message: new Map() };
  const put = (at: Map<string, About[]>, id: string, x: About) => { const here = at.get(id); if (here) here.push(x); else at.set(id, [x]); };
  const { open, accepted } = sortFindings(checksOf(p), p.dispositions);
  for (const x of [...open.map((finding) => ({ finding, accepted: false })), ...accepted.map((a) => ({ finding: a.finding, accepted: true }))]) {
    const signals = signalsAbout(p, x.finding);
    signals.forEach((id) => put(out.signal, id, x));
    if (!signals.length) messagesOf(p, x.finding).forEach((id) => put(out.message, id, x));
  }
  return out;
});

export interface SignalFindings {
  own: About[];
  /** Of the messages that carry it, and so not about this signal alone. */
  inherited: { message: string; found: About[] }[];
}

export function findingsOfSignal(p: Project, id: string): SignalFindings {
  const { signal, message } = indexOf(p);
  return {
    own: signal.get(id) ?? [],
    inherited: p.messages.filter((m) => m.signalIds.includes(id) && message.has(m.id)).map((m) => ({ message: m.name, found: message.get(m.id)! })),
  };
}
