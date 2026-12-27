import { keptDesign } from '../../core/stored/records';
import type { Project } from '../../core/model/types';
import type { Finding } from '../../core/checks';
import { editRecords } from '../../core/editRecords';
import { effectOf, type Effect } from './guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed as ConfirmedSteps, type Problem, type Step, type StepState } from './guided/steps';
import { receiversBehind, type Behind } from '../../core/instances/adoption';
import { withDefinition } from '../../core/instances/interfaceEdit';
import { nextLabel } from '../../core/instances/labels';
import { byInterface } from '../../core/instances/move';
import { editInterface, reviseFrom } from '../../core/instances/revisions';
import { definitionEdit, definitionText, trialIds, type DefinitionText, type TextProblems } from '../../core/instances/sharedEdit';
import type { DefinitionRevision, Edited, InstanceDesign, InterfaceContent, InterfaceDefinition, InterfaceRevision, MessageDefinition, NewId, Note } from '../../core/instances/types';
import { upgradeWith, type Choice, type Picks } from '../../core/instances/upgrade';
import { definitionRevision, deviceName, deviceOf, inputsOf, interfaceRevision } from '../../core/instances/values';

/**
 * Upgrade step by step: a new revision of one shared message, the interfaces that send and accept it, and the LRUs that
 * move to those, as one edit. Receivers move before senders. LRUs without an interface are left out.
 */

export type StepId = 1 | 2 | 3 | 4;
export const STEPS: Step<StepId>[] = [{ id: 1, label: 'What changes' }, { id: 2, label: 'Descriptions' }, { id: 3, label: 'LRUs' }, { id: 4, label: 'Review' }];

/** Which revision of an interface its LRUs go to. `to` is empty for a new one, which gets the label. */
interface Way { to: string; label: string }
export interface UpgradeDraft {
  /** MessageDefinition.id */
  definition: string;
  /** DefinitionRevision.id that the LRUs go to. Empty for a new one. */
  to: string;
  label: string;
  /** What was typed for a value, by "ICD-DEF-0142-E1-F1 rate". The rest stays as the revision has it. */
  typed: Record<string, string>;
  /** By InterfaceDefinition.id, where it is not what is proposed. */
  ways: Record<string, Partial<Way>>;
  /** LRUs that are ticked. Nobody moves without being chosen. */
  on: string[];
  picks: Picks;
  /** The revisions there were when the draft was checked, to notice one that was made on Messages for it. */
  known: string[];
  /** Signals or layout are being changed on Messages for it. */
  waits?: true;
}
export interface UpgradeStart { definition?: string; to?: string; /** InterfaceDefinition.id */ interface?: string }

const indexOf = (x: { revisions: { id: string }[] }, id: string | undefined) => x.revisions.findIndex((r) => r.id === id);
/** The messages of a definition that go by an interface. */
const bound = (d: InstanceDesign, x: MessageDefinition) => d.messages.filter((m) => indexOf(x, m.definition) >= 0 && byInterface(d, m));
export const upgradable = (d: InstanceDesign): MessageDefinition[] => d.definitions.filter((x) => bound(d, x).length);

/** The newest revision that LRUs send. A new one is made from it. */
const inUse = (d: InstanceDesign, x: MessageDefinition): DefinitionRevision => x.revisions[Math.max(...bound(d, x).map((m) => indexOf(x, m.definition)))];
/** The revisions that an LRU could move up to, or that can still be edited. */
export const targetsOf = (d: InstanceDesign, x: MessageDefinition) => {
  const first = Math.min(...bound(d, x).map((m) => indexOf(x, m.definition)));
  return x.revisions.filter((r, i) => i > first || (i === first && r.state === 'working'));
};

function draftOf(d: InstanceDesign, definition: string, to?: string): UpgradeDraft {
  const x = upgradable(d).find((y) => y.id === definition);
  const base = { definition: x?.id ?? '', to: '', label: '', typed: {}, ways: {}, on: [], picks: {}, known: x?.revisions.map((r) => r.id) ?? [] };
  if (!x) return base;
  const targets = targetsOf(d, x);
  return { ...base, to: (targets.find((r) => r.id === to) ?? targets.at(-1))?.id ?? '', label: nextLabel(x.revisions, inUse(d, x).label) };
}
export function newUpgrade(p: Project, how: UpgradeStart = {}): UpgradeDraft {
  const d = keptDesign(p);
  const own = d.interfaces.find((x) => x.id === how.interface)?.revisions ?? [];
  const named = new Set(own.flatMap((r) => [...r.outputs.map((o) => o.definition), ...r.inputs.flatMap((i) => i.accepts)]));
  const all = upgradable(d).filter((x) => !how.interface || x.revisions.some((r) => named.has(r.id)));
  return draftOf(d, how.definition ?? (all.length === 1 ? all[0].id : ''), how.to);
}
/** Another definition or revision. What was chosen for the interfaces and LRUs was for the one before. */
export const choose = (p: Project, definition: string, to?: string): UpgradeDraft => {
  const x = draftOf(keptDesign(p), definition, to);
  return to === '' ? { ...x, to } : x;
};

/** An interface whose LRUs send the message or receive it. */
export interface Party {
  owner: InterfaceDefinition;
  sends: boolean;
  receives: boolean;
  /** Newest revision that these LRUs have. */
  from: InterfaceRevision;
  /** Those that can be chosen: they fit, or can still be edited. */
  options: InterfaceRevision[];
  /** `from` is released, so a new one can be made from it. */
  canRevise: boolean;
  way: Way;
  /** The revision that is chosen fits as it is. */
  fits: boolean;
  /** LRUs that have it already, and change with it where it is edited. */
  has: string[];
  /** Permanent IDs of those that would move to it. */
  movable: string[];
}

export interface Plan {
  p: Project;
  before: InstanceDesign;
  definition?: MessageDefinition;
  /** The revision there is: the one to go to, or the one that a new one is made from. */
  base?: DefinitionRevision;
  isNew: boolean;
  text?: DefinitionText;
  wrong: TextProblems;
  differs: boolean;
  /** LRUs that send it already. */
  sending: string[];
  parties: Party[];
  /** Interfaces whose LRUs are all ready. */
  ready: string[];
  /** LRUs that send it and have no interface. */
  free: string[];
  /** The revision as it will be. */
  target?: DefinitionRevision;
  after: InstanceDesign;
  /** LRUs that move. */
  moved: string[];
  /** LRUs that stay and change with a revision that is edited. */
  along: string[];
  choices: Choice[];
  notes: Note[];
  /** LRUs that are not ticked and could not read what they would get. */
  behind: Behind[];
  /** Why the edits cannot be made, by the step where it is mended. */
  refused: { step: StepId; text: string }[];
}

function partyOf(d: InstanceDesign, owner: InterfaceDefinition, ids: Set<string>, target: string, chosen: Partial<Way> = {}): Party | { ready: string } | undefined {
  const devices = d.devices.filter((x) => indexOf(owner, x.interfaceRevision) >= 0);
  const sent = (id: string) => d.messages.filter((m) => m.publisher === id && ids.has(m.definition));
  const mine = new Set(d.messages.filter((m) => ids.has(m.definition)).map((m) => m.id));
  const read = (id: string) => d.subscriptions.filter((s) => s.device === id && s.input !== undefined && mine.has(s.messageId)).map((s) => s.input!);
  const [sends, receives] = [devices.some((x) => sent(x.id).length), devices.some((x) => read(x.id).length)];
  if (!sends && !receives) return undefined;
  const open = devices.filter((x) => sent(x.id).some((m) => m.definition !== target) || inputsOf(d, x.id).some((i) => read(x.id).includes(i.id) && !i.accepts.includes(target)));
  const from = owner.revisions[Math.max(...(open.length ? open : devices).map((x) => indexOf(owner, x.interfaceRevision)))];
  const fits = (r: InterfaceRevision) => {
    const outputs = r.outputs.filter((o) => ids.has(o.definition));
    return (!sends || outputs.length > 0) && outputs.every((o) => o.definition === target) && r.inputs.every((i) => !i.accepts.some((x) => ids.has(x)) || i.accepts.includes(target));
  };
  if (!open.length) return { ready: `${from.name} ${from.label}` };
  const options = owner.revisions.slice(indexOf(owner, from.id)).filter((r) => fits(r) || r.state === 'working');
  const canRevise = from.state === 'released';
  const proposed = options.filter(fits).at(-1) ?? options.at(-1);
  const to = options.some((r) => r.id === chosen.to) || (chosen.to === '' && canRevise) ? chosen.to! : proposed?.id ?? '';
  const at = options.find((r) => r.id === to);
  return {
    owner, sends, receives, from, options, canRevise, way: { to, label: chosen.label ?? nextLabel(owner.revisions, from.label) }, fits: !!at && fits(at),
    has: devices.filter((x) => x.interfaceRevision === to).map((x) => deviceName(d, x.id)), movable: devices.filter((x) => x.interfaceRevision !== to).map((x) => x.id),
  };
}

/** The interface with the new revision in it: sent instead of an older one, and accepted besides. */
const adapted = (d: InstanceDesign, ids: Set<string>, target: string) => (c: InterfaceContent): InterfaceContent => ({
  ...c, outputs: c.outputs.map((o) => (ids.has(o.definition) && o.definition !== target ? withDefinition(d, o, target) : o)),
  inputs: c.inputs.map((i) => (i.accepts.some((x) => ids.has(x)) && !i.accepts.includes(target) ? { ...i, accepts: [...i.accepts, target] } : i)),
});

/** Everything the draft says, worked out in turn. A part that cannot be done yet is left out, so that the steps before it can still be shown. */
export function planOf(p: Project, x: UpgradeDraft, d: InstanceDesign = keptDesign(p), newId: NewId = trialIds()): Plan {
  const definition = upgradable(d).find((y) => y.id === x.definition);
  const plan: Plan = { p, before: d, definition, isNew: false, wrong: {}, differs: false, sending: [], parties: [], ready: [], free: [], after: d, moved: [], along: [], choices: [], notes: [], behind: [], refused: [] };
  if (!definition) return plan;
  let now = d;
  const run = (step: StepId, edit: (d: InstanceDesign) => Edited): boolean => {
    const done = edit(now);
    plan.refused.push(...done.problems.map((text) => ({ step, text })));
    if (done.problems.length) return false;
    now = done.design;
    plan.notes.push(...done.notes);
    return true;
  };

  const there = definition.revisions.find((r) => r.id === x.to);
  const base = there ?? inUse(d, definition);
  const was = definitionText(d, base);
  const text: DefinitionText = { ...was, frames: Object.fromEntries(Object.entries(was.frames).map(([id, f]) => [id, Object.fromEntries(Object.entries(f).map(([k, v]) => [k, x.typed[`${id} ${k}`] ?? v])) as unknown as typeof f])) };
  const values = definitionEdit(d, base, text);
  const edits = base.state === 'working' || !there;
  Object.assign(plan, { base, isNew: !there, text, wrong: edits ? values.problems : {}, differs: edits && values.differs });
  plan.sending = there ? d.messages.filter((m) => m.definition === there.id && m.publisher).map((m) => deviceName(d, m.publisher!)) : [];

  if (!there && (base.state !== 'released' || !run(1, (y) => reviseFrom(y, base.id, x.label.trim(), newId)))) return plan;
  const target = there?.id ?? now.definitions.find((y) => y.id === definition.id)!.revisions.at(-1)!.id;
  if (plan.differs && !Object.keys(plan.wrong).length) run(1, (y) => definitionEdit(y, definitionRevision(y, target)!, text).edit(y, newId));
  plan.target = definitionRevision(now, target);

  const ids = new Set([...definition.revisions.map((r) => r.id), target]);
  const late = d.messages.filter((m) => ids.has(m.definition) && m.definition !== target && !byInterface(d, m));
  plan.free = late.map((m) => (m.publisher ? deviceName(d, m.publisher) : m.id));
  for (const owner of now.interfaces) {
    const party = partyOf(now, owner, ids, target, x.ways[owner.id]);
    if (party && 'ready' in party) plan.ready.push(party.ready);
    else if (party) plan.parties.push(party);
  }
  // Receivers go first, here and in the edit.
  plan.parties.sort((a, b) => Number(a.sends) - Number(b.sends));

  const goals = new Map<string, string>();
  for (const { owner, way, from, fits } of plan.parties) {
    if (!way.to && !run(2, (y) => reviseFrom(y, from.id, way.label.trim(), newId))) return { ...plan, after: now };
    const to = way.to || now.interfaces.find((y) => y.id === owner.id)!.revisions.at(-1)!.id;
    if (!fits && !run(2, (y) => editInterface(y, to, adapted(y, ids, target), newId))) return { ...plan, after: now };
    goals.set(owner.id, to);
  }
  for (const { owner, movable } of plan.parties) {
    const go = movable.filter((id) => x.on.includes(id));
    if (!go.length) continue;
    const done = upgradeWith(now, go, goals.get(owner.id)!, x.picks, newId);
    plan.choices.push(...done.choices);
    if (run(3, () => done)) plan.moved.push(...go);
    // Something has to be chosen first. The step shows the rest of the move beside it, and is still refused.
    else if (done.trial) { now = done.trial; plan.moved.push(...go); }
  }
  plan.along = [...new Set([
    ...plan.parties.filter((y) => !y.fits && y.way.to).flatMap((y) => d.devices.filter((z) => z.interfaceRevision === y.way.to).map((z) => z.id)),
    ...(there && plan.differs ? d.messages.filter((m) => m.definition === there.id).flatMap((m) => m.publisher ?? []) : []),
  ])].filter((id) => !plan.moved.includes(id));
  plan.behind = receiversBehind(now, now.messages.filter((m) => m.definition === target));
  plan.after = now;
  return plan;
}

type Problems = Record<1 | 2 | 3, Problem[]>;
const labelProblem = (field: string, label: string, revisions: { label: string }[]): Problem[] => (!label.trim() ? [{ field, text: 'Give the new revision a label.' }]
  : revisions.some((r) => r.label === label.trim()) ? [{ field, text: `There is a revision ${label.trim()} already. Choose another label.` }] : []);

export function upgradeProblems(x: UpgradeDraft, at: Plan): Problems {
  const { definition, base, isNew, parties, differs, wrong } = at;
  const out: Problems = { 1: [], 2: [], 3: [] };
  if (!definition || !base) return { ...out, 1: [{ field: 'definition', text: x.definition ? 'No LRU with a description sends that message any more. Choose another.' : 'Choose the message that changes.' }] };
  if (isNew && base.state !== 'released') out[1].push({ field: 'to', text: `${base.name} ${base.label} is not released, so it can be edited as it is. Choose it.` });
  else if (isNew) out[1].push(...labelProblem('label', x.label, definition.revisions));
  out[1].push(...Object.entries(wrong).map(([field, text]) => ({ field, text })));
  if (!Object.keys(wrong).length && !differs) {
    const [first] = Object.values(at.text!.frames).length ? [`${Object.keys(at.text!.frames)[0]} rate`] : ['to'];
    if (isNew) out[1].push({ field: first, text: 'Nothing is new in this revision yet. Change a value, or choose a revision that has the change.' });
    else if (!parties.length) out[1].push({ field: 'to', text: `Every LRU with a description is on ${base.label} already. Choose another revision, or change a value.` });
  }
  for (const y of parties) if (!y.way.to) out[2].push(...labelProblem(`label-${y.owner.id}`, y.way.label, y.owner.revisions).map((z) => ({ ...z, text: `${y.from.name}: ${z.text}` })));
  if (parties.some((y) => y.movable.length) && !at.moved.length && !at.refused.length) out[3].push({ field: `lru-${parties.flatMap((y) => y.movable)[0]}`, text: 'Tick at least one LRU.' });
  // A label that is taken is said once, at its own field.
  for (const { step, text } of at.refused) if (step < 4 && !out[step as 1 | 2 | 3].length) out[step as 1 | 2 | 3].push({ text });
  return out;
}

export interface UpgradeReviewed extends Effect<StepId> {
  candidate: Project;
  plan: Plan;
  blocking: { step: StepId; problem: Problem }[];
}
const STEP_OF: Record<string, StepId> = { address: 1, 'address-reused': 1, 'bus-load': 1, rate: 1, 'instance-input': 3, 'instance-value': 3, 'instance-hardware': 2, interface: 2, transmitters: 2 };

export function reviewUpgrade(p: Project, x: UpgradeDraft): UpgradeReviewed {
  let plan = planOf(p, x);
  const problems = upgradeProblems(x, plan);
  const blocking = ([1, 2, 3] as const).flatMap((step) => problems[step].map((problem): UpgradeReviewed['blocking'][number] => ({ step, problem })));
  let candidate = p;
  if (!blocking.length) {
    const made = editRecords(p, (d, newId) => {
      plan = planOf(p, x, d, newId);
      return { design: plan.after, problems: plan.refused.map((y) => y.text), notes: plan.notes };
    });
    candidate = made.project;
    blocking.push(...made.result.problems.map((text) => ({ step: 1 as const, problem: { text } })));
  }
  return { ...effectOf(p, candidate, (f: Finding) => STEP_OF[f.rule]), candidate, plan, blocking };
}
export const applyUpgrade = (same: boolean, p: Project, x: UpgradeDraft, accepted?: string): Applied => applyReviewed(same, () => reviewUpgrade(p, x), accepted);

export type Confirmed = ConfirmedSteps<StepId>;
/** What a step was decided on. Records that the draft makes have no lasting ID yet, so they are told by what was entered for them. */
function inputs(p: Project, x: UpgradeDraft, step: StepId): Record<string, string> {
  const { before: d, definition, parties } = planOf(p, x);
  return {
    'the message': JSON.stringify(definition?.revisions),
    ...(step > 1 ? { 'what changes in it': JSON.stringify([x.definition, x.to, x.label, x.typed]), 'the descriptions and who has them': JSON.stringify([d.interfaces, d.devices.map((y) => [y.id, y.interfaceRevision])]) } : {}),
    ...(step > 2 ? { 'the revisions of the descriptions': JSON.stringify(parties.map((y) => [y.owner.id, y.way])) } : {}),
  };
}
export const confirmUpgrade = (p: Project, x: UpgradeDraft, step: StepId, so: Confirmed): Confirmed => ({ ...so, [step]: inputs(p, x, step) });
export const upgradeStates = (p: Project, x: UpgradeDraft, so: Confirmed, problems = upgradeProblems(x, planOf(p, x))): Record<StepId, StepState> => statesOf(STEPS, so, (step) => inputs(p, x, step), problems);

/** Whether an LRU of the draft has a revision of its interface that names what it was moved to. */
export function isUpgraded(live: Project, x: UpgradeDraft): boolean {
  const d = keptDesign(live);
  const r = d.definitions.find((y) => y.id === x.definition)?.revisions.find((y) => (x.to ? y.id === x.to : y.label === x.label.trim()));
  return !!r && d.devices.some((y) => { const own = interfaceRevision(d, deviceOf(d, y.id)?.interfaceRevision); return own?.outputs.some((o) => o.definition === r.id) || own?.inputs.some((i) => i.accepts.includes(r.id)); });
}

/** A draft kept by a version that ticked every LRU by itself. Nobody has chosen those, so none is ticked now. */
export function mendUpgrade(x: UpgradeDraft): void {
  x.on ??= [];
  delete (x as { off?: unknown }).off;
}

/** Moves a draft to another version of the project. A revision that was made on Messages in the meantime is the one it waited for. */
export function rebaseUpgrade(p: Project, x: UpgradeDraft): { draft: UpgradeDraft; notes: string[] } {
  const d = keptDesign(p);
  const definition = upgradable(d).find((y) => y.id === x.definition);
  if (!definition) return { draft: x, notes: [] };
  const notes: string[] = [];
  let { to, label, waits } = x;
  const made = to && !waits ? undefined : definition.revisions.filter((r) => r.state === 'working' && !x.known.includes(r.id)).at(-1);
  if (made) { to = made.id; waits = undefined; notes.push(`${made.name} ${made.label} was made in the meantime. This upgrade now goes to it.`); }
  if (to && !definition.revisions.some((r) => r.id === to)) { to = ''; notes.push('The revision that was chosen is gone. The upgrade makes a new one.'); }
  if (!to && definition.revisions.some((r) => r.label === label.trim())) { label = nextLabel(definition.revisions, inUse(d, definition).label); notes.push(`The label ${x.label} was taken in the meantime. The new revision is now ${label}.`); }
  const there = new Set(d.devices.map((y) => y.id));
  const { waits: _was, ...rest } = x;
  return { draft: { ...rest, ...(waits ? { waits } : {}), to, label, on: x.on.filter((id) => there.has(id)), known: definition.revisions.map((r) => r.id) }, notes };
}
