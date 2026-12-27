import type { Device, Project } from '../model/types';
import type { InterfaceInput } from '../instances/types';
import { deviceById } from '../lookup';
import type { ScreenId } from '../checks';
import type { Target } from '../../webview/lib/router';
import { isMismatch, type WireRow } from './compare';
import { verdictIn, type PathCompared, type Verdict } from './source';

/** What is sent held against what an input expects, for a screen: every field, and where each side is changed. */
export interface Wire {
  /** Device.id of the receiver. */
  device: string;
  input: InterfaceInput;
  /** The bus of the path that is shown. */
  bus: string;
  /** Accepted without being named: the same on the wire. */
  same: boolean;
  accepted: boolean;
  /** The bus of the path that differs, where that is another than the one asked about. */
  on?: string;
  rows: WireRow[];
  /** The other paths of the message, where none was asked about. */
  others?: Wire[];
  sender: { screen: ScreenId; param: string; target?: Target };
  expected: { screen: ScreenId; target: Target };
}

export const inputsOnScreen = (p: Project, d: Device): InterfaceInput[] => p.records?.interfaces.flatMap((x) => x.revisions).find((r) => r.id === d.interfaceRevision)?.inputs ?? [];

const off = (v: Verdict) => v.paths.flatMap((x) => x.compared.rows).filter((x) => !x.same).length;
const alike = (v: Verdict) => v.paths.flatMap((x) => x.compared.rows).filter((x) => x.same).length;

function wireOf(p: Project, device: string, input: InterfaceInput, messageId: string, v: Verdict, asked?: string): Wire | undefined {
  const own = asked === undefined ? undefined : v.paths.find((x) => x.realization === asked);
  const count = (x: PathCompared, is: (r: WireRow) => boolean) => x.compared.rows.filter(is).length;
  // Of a message, the path that differs most, and what is known to differ before what is only unknown.
  const worst = [...v.paths].sort((a, b) => count(b, isMismatch) - count(a, isMismatch) || count(b, (x) => !x.same) - count(a, (x) => !x.same));
  const one = (path: PathCompared | undefined): Wire | undefined => {
    const owner = path && p.records?.definitions.find((d) => d.revisions.some((r) => r.id === path.expected.id));
    if (!path || !owner) return undefined;
    // The word to mend: the first that is known to differ, or else the first that cannot be compared.
    const off = (path.compared.rows.find((x) => isMismatch(x) && x.frames) ?? path.compared.rows.find((x) => !x.same && x.frames))?.frames;
    return {
      device, input, bus: path.bus.name, same: v.by === 'wire', accepted: v.accepted, rows: path.compared.rows, ...(asked !== undefined && path !== own ? { on: path.bus.name } : {}),
      sender: { screen: 'messages', param: messageId, ...(path.realization ? { target: { realization: path.realization, ...(off ? { frame: off.sent, show: 'word' as const } : {}) } } : {}) },
      expected: { screen: 'messages', target: { definition: owner.id, revision: path.expected.id, ...(off ? { frame: off.expected, show: 'word' as const } : {}) } },
    };
  };
  // Of one path itself, unless it is another one that is not accepted.
  if (asked !== undefined) return one(v.accepted || own?.compared.equal === false ? own : worst[0]);
  const [first, ...others] = worst.flatMap((x) => one(x) ?? []);
  return first && { ...first, ...(others.length ? { others } : {}) };
}

/** At one input, or at the one that it reads the message for, or else at the one that comes nearest. Undefined where there is nothing to tell. `path` is a Realization.id. */
export function wireAt(p: Project, device: string, messageId: string, input?: string, path?: string): Wire | undefined {
  const d = deviceById(p, device);
  if (!d) return undefined;
  const id = input ?? p.records?.subscriptions.find((s) => s.messageId === messageId && s.device === (d.uid ?? d.id))?.input;
  const all = inputsOnScreen(p, d).filter((i) => id === undefined || i.id === id).map((i) => ({ i, v: verdictIn(p, i, d, messageId) })).filter((x) => x.v.paths.length);
  all.sort((a, b) => Number(b.v.accepted) - Number(a.v.accepted) || off(a.v) - off(b.v) || alike(b.v) - alike(a.v));
  return all[0] && wireOf(p, d.id, all[0].i, messageId, all[0].v, path);
}
/** Whether a field differs, so that somebody has to look. */
export const differs = (w: Wire | undefined): w is Wire => !!w && w.rows.some((x) => !x.same);
/** "it differs from what Air data L expects on CAN-A." Where nothing is known to differ, that is not said. */
export const differsFrom = (w: Wire): string => {
  const what = `what ${w.input.name} expects${w.on ? ` on ${w.on}` : ''}`;
  return w.rows.some(isMismatch) ? `it differs from ${what}.` : `it cannot be compared with all of ${what}.`;
};
