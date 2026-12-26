import type { Device, Project } from '../../model/types';
import type { InterfaceInput } from '../instances/types';
import { deviceById } from '../lookup';
import type { ScreenId } from '../checks';
import type { Target } from '../router';
import type { WireRow } from './compare';
import { verdictIn, type Verdict } from './source';

/** What is sent held against what an input expects, for a screen: every field, and where each side is changed. */
export interface Wire {
  input: InterfaceInput;
  /** Accepted without being named: the same on the wire. */
  same: boolean;
  accepted: boolean;
  /** The bus of the path that differs, where that is another than the one asked about. */
  on?: string;
  rows: WireRow[];
  sender: { screen: ScreenId; param: string; target?: Target };
  expected: { screen: ScreenId; target: Target };
}

export const inputsOnScreen = (p: Project, d: Device): InterfaceInput[] => p.records?.interfaces.flatMap((x) => x.revisions).find((r) => r.id === d.interfaceRevision)?.inputs ?? [];

const off = (v: Verdict) => v.paths.flatMap((x) => x.compared.rows).filter((x) => !x.same).length;
const alike = (v: Verdict) => v.paths.flatMap((x) => x.compared.rows).filter((x) => x.same).length;

function wireOf(p: Project, input: InterfaceInput, messageId: string, v: Verdict, asked?: string): Wire | undefined {
  const own = asked === undefined ? undefined : v.paths.find((x) => x.realization === asked);
  // Of a message, the path that differs most. Of one path itself, unless it is another one that is not accepted.
  const path = asked !== undefined && (v.accepted || own?.compared.equal === false) ? own : [...v.paths].sort((a, b) => b.compared.rows.filter((x) => !x.same).length - a.compared.rows.filter((x) => !x.same).length)[0];
  const owner = path && p.records?.definitions.find((d) => d.revisions.some((r) => r.id === path.expected.id));
  if (!path || !owner) return undefined;
  return {
    input, same: v.by === 'wire', accepted: v.accepted, rows: path.compared.rows, ...(asked !== undefined && path !== own ? { on: path.bus.name } : {}),
    sender: { screen: 'messages', param: messageId, ...(path.realization ? { target: { realization: path.realization } } : {}) },
    expected: { screen: 'messages', target: { definition: owner.id, revision: path.expected.id } },
  };
}

/** At one input, or at the one that it reads the message for, or else at the one that comes nearest. Undefined where there is nothing to tell. `path` is a Realization.id. */
export function wireAt(p: Project, device: string, messageId: string, input?: string, path?: string): Wire | undefined {
  const d = deviceById(p, device);
  if (!d) return undefined;
  const id = input ?? p.records?.subscriptions.find((s) => s.messageId === messageId && s.device === (d.uid ?? d.id))?.input;
  const all = inputsOnScreen(p, d).filter((i) => id === undefined || i.id === id).map((i) => ({ i, v: verdictIn(p, i, d, messageId) })).filter((x) => x.v.paths.length);
  all.sort((a, b) => Number(b.v.accepted) - Number(a.v.accepted) || off(a.v) - off(b.v) || alike(b.v) - alike(a.v));
  return all[0] && wireOf(p, all[0].i, messageId, all[0].v, path);
}
/** Whether a field differs, so that somebody has to look. */
export const differs = (w: Wire | undefined): w is Wire => !!w && w.rows.some((x) => !x.same);
