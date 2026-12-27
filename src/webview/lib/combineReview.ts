import { designOfStored, keptToShow } from '../../core/stored/records';
import { editRecords } from '../../core/editRecords';
import type { Project } from '../../core/model/types';
import { codegenBuses } from '../../core/codegen';
import { isCombined, planOf, publishedBy, rebaseCombination, type CombineDraft, type Plan, type StepId } from './combine';
import type { InstanceDesign } from '../../core/instances/types';
import { definitionRevision, deviceOf } from '../../core/instances/values';
import type { Finding } from '../../core/checks';
import { effectOf, type Effect } from './guided/review';
import { applyReviewed, type Applied, type Problem } from './guided/steps';
import { routeChanges, type RouteChange } from '../../core/interfaces';
import { delayChanges, headerChanges, requirementChanges, type DelayChange, type RequirementChanges } from './replaceLru';
import { list, plural } from '../../core/routing';
import { instanceIds } from '../../core/usedIds';

/** Combine LRUs, seen from the project: what lib/combine.ts works out on the records, and what that does to everything else. */

export const designIn = (p: Project): InstanceDesign => designOfStored(keptToShow(p));

/** A draft is replaced on every edit and never changed, so what was worked out for one holds as long as the project does. */
const worked = new WeakMap<CombineDraft, { p: Project; plan: Plan }>();
export function planFor(p: Project, x: CombineDraft): Plan {
  const had = worked.get(x);
  if (had?.p === p) return had.plan;
  const plan = planOf(designIn(p), x, instanceIds(p));
  worked.set(x, { p, plan });
  return plan;
}

export interface CombineReview extends Effect<StepId> {
  candidate: Project;
  blocking: { step: StepId; problem: Problem }[];
  plan: Plan;
  /** Everything is delivered as before, and as fast. */
  same: boolean;
  /** Transmissions of theirs, which all stay. */
  transmissions: number;
  routes: RouteChange[];
  delays: DelayChange[];
  requirements: RequirementChanges;
  /** Header files that would be generated differently, and how many the LRUs have a part in. */
  headers: string[];
  headersOf: number;
}

export function reviewCombination(p: Project, x: CombineDraft): CombineReview {
  const plan = planFor(p, x);
  const { project: candidate, result } = plan.design ? editRecords(p, () => ({ design: plan.design!, problems: [], notes: plan.notes })) : { project: p, result: undefined };
  const d = designIn(p);
  const all = [x.model, ...x.others];
  const messages = all.flatMap((id) => publishedBy(d, id));
  const sent = d.realizations.filter((r) => messages.some((m) => m.id === r.messageId));
  const buses = [...new Set(sent.map((r) => r.bus))].flatMap((id) => d.buses.find((b) => b.id === id)?.name ?? []);
  const names = new Set(all.map((id) => deviceOf(d, id)?.name ?? id));
  const effect = effectOf<StepId>(p, candidate, (f: Finding) => (f.rule === 'interface' && f.devices.some((y) => names.has(y)) ? 2 : undefined));
  const [routes, delays] = [routeChanges(p, candidate), delayChanges(p, candidate)];
  const moved = routes.filter((r) => r.lost.length || r.gained.length);
  const problems = (Object.entries(plan.problems) as unknown as [string, Problem[]][]).flatMap(([step, all]) => all.map((problem) => ({ step: Number(step) as StepId, problem })));
  return {
    ...effect, candidate, plan, same: !moved.length && !delays.length, transmissions: sent.length, routes, delays,
    blocking: [
      ...problems,
      ...(result?.problems ?? []).map((text) => ({ step: 1 as const, problem: { text } })),
      // The hardware that is chosen can say that a port does not do what it is used for.
      ...(moved.length ? [{ step: 2 as const, problem: { text: `With this hardware ${plural(moved.length, 'received message')} would be delivered another way: ${list(moved.map((r) => `${r.name} to ${r.receiver}`))}. Choose other ports or another LRU type.` } }] : []),
      // No test reaches this one: no hardware is known that changes a delay and still delivers everything the same way.
      ...(delays.length && !moved.length ? [{ step: 2 as const, problem: { text: `With this hardware ${plural(delays.length, 'delay')} would change. Choose another LRU type.` } }] : []),
    ],
    requirements: requirementChanges(p, candidate, [...new Set(messages.flatMap((m) => definitionRevision(d, m.definition)?.signalIds ?? []))]),
    headers: headerChanges(p, candidate, buses), headersOf: codegenBuses(p).filter((b) => buses.includes(b.name)).length,
  };
}

/** The changed project, or why the draft cannot be applied to the project as it is now. */
export const applyCombination = (same: boolean, p: Project, x: CombineDraft, accepted?: string): Applied => applyReviewed(same, () => reviewCombination(p, x), accepted);
// Functions, and not constants: the store imports every workflow, and this imports the store.
export function isApplied(live: Project, x: CombineDraft): boolean { return isCombined(designIn(live), x); }
export function rebase(p: Project, x: CombineDraft) { return rebaseCombination(designIn(p), x); }
