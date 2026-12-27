import type { Device, Project, Signal, SourceNeed } from './model/types';
import { numberOf } from './instances/form';
import { deviceOf, signalById } from './lookup';
import { LOSS_KINDS } from './sourceLoss';

/**
 * The needs for independent sources that a design holds (issue #406, section 1 of docs/design/source-loss.md). This is the
 * only place that writes them. Each edit gives another project, or says why it is not made. Whether a need is met is
 * worked out in sourceLoss.ts.
 */

export const sourceNeedId = (signalId: string, receiver: string): string => `ICD-SRC-${numberOf(signalId, 'ICD-SIG-')}-${numberOf(receiver, 'ICD-DEV-')}`;

/** What a person enters. An LRU can go by its name or its permanent ID. */
export type SourceNeedFields = Omit<SourceNeed, 'id' | 'separateBuses'> & { separateBuses?: boolean };
export type NeedField = 'signalId' | 'receiver' | 'nominal' | 'minimum' | 'losses' | 'own';
/** By field. Empty when the need can be entered. */
export type NeedProblems = Partial<Record<NeedField, string>>;
export type NeedEdited = { project: Project; id: string; refused?: never } | { refused: string; project?: never; id?: never };

/** In a project as it is stored, the ID of an LRU is the permanent one. */
const uidOf = (p: Project, ref: string): string | undefined => { const d = deviceOf(p, ref); return d && (d.uid ?? d.id); };

/** The need of this LRU for this signal. `receiver` is a name or a permanent ID. */
export function sourceNeedOf(p: Project, signalId: string, receiver: string): SourceNeed | undefined {
  if (!p.sourceNeeds) return undefined;
  const uid = uidOf(p, receiver);
  return p.sourceNeeds.find((n) => n.signalId === signalId && n.receiver === uid);
}

/** What is wrong with what a person entered. A need for a signal that the LRU does not receive yet is none: Checks says that it is not met. */
export function sourceNeedProblems(p: Project, f: SourceNeedFields): NeedProblems {
  const out: NeedProblems = {};
  const signal = signalById(p, f.signalId);
  if (!signal) out.signalId = 'Choose a signal of this project.';
  else if (signal.retiredBy) out.signalId = `${signal.id} is retired. Enter the need for ${signal.retiredBy}.`;
  const receiver = uidOf(p, f.receiver);
  if (receiver === undefined) out.receiver = 'Choose an LRU of this project.';
  if (!Number.isSafeInteger(f.nominal) || f.nominal < 1) out.nominal = 'Enter a whole number, 1 or more.';
  if (!Number.isSafeInteger(f.minimum) || f.minimum < 1) out.minimum = 'Enter a whole number, 1 or more.';
  else if (!out.nominal && f.minimum > f.nominal) out.minimum = `Enter ${f.nominal} or less. After a loss there cannot be more sources than before it.`;
  if (f.losses?.some((x) => !LOSS_KINDS.includes(x))) out.losses = 'Choose from LRU, bus and connection.';
  const seen = new Set<string>();
  for (const { device, reason } of f.own ?? []) {
    const uid = uidOf(p, device);
    if (uid === undefined) out.own ??= 'Choose an LRU of this project.';
    else if (uid === receiver) out.own ??= 'The LRU that receives the signal is not one of its own sources.';
    else if (seen.has(uid)) out.own ??= 'Each LRU can be here once.';
    else if (!reason.trim()) out.own ??= 'Give a reason for each LRU that makes the value itself.';
    if (uid !== undefined) seen.add(uid);
  }
  return out;
}

const inOrder = (needs: SourceNeed[]): SourceNeed[] => [...needs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** The project with these needs. Without any it has no list, as one that never had a need. */
export function withSourceNeeds<P extends Pick<Project, 'sourceNeeds'>>(p: P, needs: SourceNeed[]): P {
  const { sourceNeeds: _had, ...rest } = p;
  return (needs.length ? { ...rest, sourceNeeds: inOrder(needs) } : rest) as P;
}

/** Enters the need of one LRU for one signal, in place of the one that it has. The very same project when nothing is different. */
export function setSourceNeed(p: Project, f: SourceNeedFields): NeedEdited {
  const [problem] = Object.values(sourceNeedProblems(p, f));
  if (problem) return { refused: problem };
  const receiver = uidOf(p, f.receiver)!;
  // All kinds is what a need without a list says, so there is one way to say it.
  const losses = f.losses && LOSS_KINDS.filter((k) => f.losses!.includes(k));
  const own = (f.own ?? []).map((x) => ({ device: uidOf(p, x.device)!, reason: x.reason.trim() })).sort((a, b) => (a.device < b.device ? -1 : 1));
  const next: SourceNeed = {
    id: sourceNeedId(f.signalId, receiver), signalId: f.signalId, receiver, nominal: f.nominal, minimum: f.minimum,
    ...(f.separateBuses ? { separateBuses: true } : {}), ...(losses && losses.length < LOSS_KINDS.length ? { losses } : {}), ...(own.length ? { own } : {}),
  };
  const isIt = (n: SourceNeed) => n.id === next.id || (n.signalId === next.signalId && n.receiver === receiver);
  const had = (p.sourceNeeds ?? []).filter(isIt);
  if (had.length === 1 && JSON.stringify(had[0]) === JSON.stringify(next)) return { project: p, id: next.id };
  return { project: withSourceNeeds(p, [...(p.sourceNeeds ?? []).filter((n) => !isIt(n)), next]), id: next.id };
}

/** Takes a need out, by its ID. */
export function removeSourceNeed(p: Project, id: string): NeedEdited {
  if (!p.sourceNeeds?.some((n) => n.id === id)) return { refused: 'That need is not there any more.' };
  return { project: withSourceNeeds(p, p.sourceNeeds.filter((n) => n.id !== id)), id };
}

/** The needs with each signal that was replaced as the one that took its place. */
export function needsWithSuccessors(needs: readonly SourceNeed[], to: ReadonlyMap<Signal['id'], Signal['id']>): SourceNeed[] {
  return inOrder(needs.map((n) => { const signalId = to.get(n.signalId); return signalId === undefined ? n : { ...n, id: sourceNeedId(signalId, n.receiver), signalId }; }));
}

/** The needs without an LRU: its own go, and what others say of it. */
export function needsWithoutDevice(needs: readonly SourceNeed[], uid: Device['uid']): SourceNeed[] {
  return needs.filter((n) => n.receiver !== uid).map((n) => {
    if (!n.own?.some((x) => x.device === uid)) return n;
    const { own, ...rest } = n;
    const left = own.filter((x) => x.device !== uid);
    return left.length ? { ...rest, own: left } : rest;
  });
}
