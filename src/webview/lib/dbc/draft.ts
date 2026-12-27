import type { Project } from '../../../core/model/types';
import type { Finding } from '../../../core/checks';
import { NEW_SUBSYSTEM, subsystemProblem } from '../../../core/editMessage';
import { effectOf, type Effect } from '../guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed, type Problem, type Step, type StepState, type Verdict } from '../guided/steps';
import { plural } from '../../../core/routing';
import { isDbcBus } from '../../../core/dbc/export';
import { planImport, type Choices, type Plan } from './import';
import { attribute, parseDbc, type Dbc } from '../../../core/dbc/parse';
import { readBytes } from '../../../core/dbc/text';

/** The draft of an import: the file, the bus it is for, and what a person decided about it. */

export type StepId = 1 | 2 | 3;
export const STEPS: Step<StepId>[] = [{ id: 1, label: 'File and bus' }, { id: 2, label: 'Compare and decide' }, { id: 3, label: 'Review and apply' }];

export interface DbcFile {
  name: string;
  text: string;
  encoding: string;
}
export interface DbcDraft extends Choices {
  file?: DbcFile;
  /** Bus.id, or its name where it has none. */
  bus: string;
}
/** The bus it was started from. */
export type DbcStart = string;

export const dbcBuses = (p: Project) => p.buses.filter(isDbcBus);
export const busOf = (p: Project, d: Pick<DbcDraft, 'bus'>) => dbcBuses(p).find((b) => (b.id ?? b.name) === d.bus);

export function newImport(p: Project, bus?: DbcStart): DbcDraft {
  const all = dbcBuses(p);
  const own = all.find((b) => b.name === bus) ?? (all.length === 1 ? all[0] : undefined);
  return { bus: own ? own.id ?? own.name : '', answers: {}, without: [], subsystem: p.subsystems.length ? '' : NEW_SUBSYSTEM, newSubsystem: '' };
}

/** What was decided about another file is not an answer for this one. */
export function withFile(d: DbcDraft, name: string, bytes: Uint8Array): DbcDraft {
  const file = { name, ...readBytes(bytes) };
  const dbc = readDbc(file);
  const own = attribute(dbc, 'network', dbc, 'DBName')?.value;
  return { ...d, file, answers: {}, without: [], newSubsystem: d.newSubsystem || String(own ?? '') || name.replace(/\.dbc$/i, '') };
}

const read = new WeakMap<DbcFile, Dbc>();
export function readDbc(file: DbcFile): Dbc {
  const had = read.get(file);
  if (had) return had;
  const dbc = parseDbc(file.text);
  read.set(file, dbc);
  return dbc;
}

/** Worked out once for a draft and a project, so that the review and what is applied have the same new IDs. */
const plans = new WeakMap<DbcDraft, WeakMap<Project, Plan>>();
export function planOf(p: Project, d: DbcDraft): Plan | undefined {
  const bus = busOf(p, d);
  if (!d.file || !bus) return undefined;
  const had = plans.get(d)?.get(p);
  if (had) return had;
  const plan = planImport(p, bus.name, readDbc(d.file), d);
  plans.set(d, (plans.get(d) ?? new WeakMap<Project, Plan>()).set(p, plan));
  return plan;
}

export const makesMessages = (p: Project, plan: Plan) => plan.project.messages.length > p.messages.length;

export function importProblems(p: Project, d: DbcDraft): Record<1 | 2, Problem[]> {
  const one: Problem[] = [];
  if (!d.file) one.push({ field: 'file', text: 'Choose a DBC file.' });
  else if (!readDbc(d.file).messages.length) one.push({ field: 'file', text: `${d.file.name} has no message that can be read. Is it a DBC file?` });
  if (!busOf(p, d)) one.push({ field: 'bus', text: dbcBuses(p).length ? 'Choose the bus the file is for.' : 'The project has no CAN or CAN FD bus. Add one first.' });
  const plan = one.length ? undefined : planOf(p, d);
  if (!plan) return { 1: one, 2: [] };
  const two: Problem[] = plan.conflicts.filter((c) => !c.choice).map((c) => ({ field: c.key, text: `${c.item}: decide what to do.` }));
  if (makesMessages(p, plan)) {
    const bad = d.subsystem === NEW_SUBSYSTEM ? subsystemProblem(p, d.newSubsystem) : p.subsystems.some((s) => s.id === d.subsystem) ? undefined : 'Choose a subsystem.';
    if (bad) two.push({ field: d.subsystem === NEW_SUBSYSTEM ? 'newSubsystem' : 'subsystem', text: bad });
  }
  if (!two.length && plan.project === p) two.push({ text: 'Nothing would change. The project already has what can be taken from this file.' });
  return { 1: one, 2: two };
}

function inputs(d: DbcDraft, step: StepId): Record<string, string> {
  return {
    ...(step >= 2 ? { 'the file': d.file?.text ?? '', 'the bus': d.bus } : {}),
    ...(step >= 2 ? { 'what was decided': JSON.stringify([d.answers, d.without, d.subsystem, d.newSubsystem]) } : {}),
  };
}
export const confirmImport = (_p: Project, d: DbcDraft, step: StepId, so: Confirmed<StepId>): Confirmed<StepId> => ({ ...so, [step]: inputs(d, step) });
export const importStates = (p: Project, d: DbcDraft, so: Confirmed<StepId>, problems = importProblems(p, d)): Record<StepId, StepState> => statesOf(STEPS, so, (step) => inputs(d, step), problems);

export interface ImportReview extends Verdict<StepId>, Effect<StepId> {
  plan?: Plan;
}
export function reviewImport(p: Project, d: DbcDraft): ImportReview {
  const problems = importProblems(p, d);
  const plan = planOf(p, d);
  const candidate = plan?.project ?? p;
  return {
    ...effectOf<StepId>(p, candidate, (_f: Finding) => undefined), candidate, ...(plan ? { plan } : {}),
    blocking: ([1, 2] as const).flatMap((step) => problems[step].map((problem) => ({ step, problem }))),
  };
}
export const applyImport = (same: boolean, p: Project, d: DbcDraft, accepted?: string): Applied => applyReviewed(same, () => reviewImport(p, d), accepted);

/** Whether the project holds everything the file would bring: importing it again would change nothing. */
export const isImported = (p: Project, d: DbcDraft): boolean => planOf(p, d)?.project === p;

export function rebaseImport(p: Project, d: DbcDraft): { draft: DbcDraft; notes: string[] } {
  const notes: string[] = [];
  let draft = { ...d };
  if (d.bus && !busOf(p, d)) { draft = { ...draft, bus: '' }; notes.push('The bus it was for is gone. Choose another one.'); }
  if (!draft.bus && dbcBuses(p).length === 1) draft.bus = newImport(p).bus;
  if (d.subsystem !== NEW_SUBSYSTEM && d.subsystem && !p.subsystems.some((s) => s.id === d.subsystem)) { draft.subsystem = ''; notes.push('The subsystem that was chosen is gone.'); }
  const [was, now] = [Object.keys(d.answers).length, planOf(p, draft)?.conflicts.filter((c) => c.choice).length ?? 0];
  if (now < was) notes.push(`${plural(was - now, 'decision')} no longer ${was - now === 1 ? 'applies' : 'apply'}.`);
  return { draft, notes };
}
