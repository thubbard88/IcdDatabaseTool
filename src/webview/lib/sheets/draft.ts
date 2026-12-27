import type { Project } from '../../../core/model/types';
import type { Finding } from '../../../core/checks';
import { effectOf, type Effect } from '../guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed, type Problem, type Step, type StepState, type Verdict } from '../guided/steps';
import { list, plural } from '../../../core/routing';
import { sheetOf } from '../../../core/sheets/columns';
import type { ReadFile } from '../../../core/sheets/files';
import { columnName } from '../../../core/sheets/grid';
import { infoOf, missingColumns, openColumns, openUnits, propose, rowsIn, sourcesOf, unread, writtenHere, type Use } from '../../../core/sheets/mapping';
import { planImport, type Choices, type Plan } from '../../../core/sheets/plan';
import { SPEED } from '../../../core/sheets/planner';

/** The draft of an import: which files, how they are read, and what a person decided about them. */

export type StepId = 1 | 2 | 3 | 4;
export const STEPS: Step<StepId>[] = [{ id: 1, label: 'File' }, { id: 2, label: 'Sheets and columns' }, { id: 3, label: 'Compare and decide' }, { id: 4, label: 'Review and apply' }];

/** What is in a file is not part of the draft, which is written down with every change to it. */
const held = new Map<string, ReadFile>();
export const hold = (f: ReadFile): void => { held.set(f.sum, f); };

export interface SheetDraft extends Choices {
  files: { name: string; sum: string }[];
  uses: Use[];
}
export const newImport = (): SheetDraft => ({ files: [], uses: [], answers: {}, without: [] });

const read = new WeakMap<SheetDraft['files'], ReadFile[]>();
/** The files with their content. Undefined while that of one is not here, as after the workbench was closed. */
export function filesOf(d: SheetDraft): ReadFile[] | undefined {
  const had = read.get(d.files);
  if (had) return had;
  const out = d.files.map((f) => held.get(f.sum));
  if (!out.length || out.some((f) => !f)) return undefined;
  read.set(d.files, out as ReadFile[]);
  return out as ReadFile[];
}

/** The draft with these files in place of any others. What was decided about other files is not an answer for them. */
export function withFiles(d: SheetDraft, files: ReadFile[]): SheetDraft {
  infoOf(files);
  files.forEach(hold);
  const next = files.map(({ name, sum }) => ({ name, sum }));
  if (JSON.stringify(next.map((f) => f.sum)) === JSON.stringify(d.files.map((f) => f.sum))) return { ...d, files: next };
  return { files: next, uses: propose(files), answers: {}, without: [] };
}

/** Another way to read the files makes other rows, so what was decided about the old ones is gone. */
export const withUses = (d: SheetDraft, change: (uses: Use[]) => Use[]): SheetDraft => ({ ...d, uses: change(d.uses), answers: {}, without: [] });

const rows = new WeakMap<Use[], ReturnType<typeof rowsIn>>();
const plans = new WeakMap<SheetDraft, WeakMap<Project, Plan>>();
/** Worked out once for a draft and a project, so that the review and what is applied have the same new IDs. */
export function planOf(p: Project, d: SheetDraft): Plan | undefined {
  const files = filesOf(d);
  if (!files || readProblems(d, files).length) return undefined;
  const had = plans.get(d)?.get(p);
  if (had) return had;
  if (!rows.has(d.uses)) rows.set(d.uses, rowsIn(files, d.uses));
  const plan = planImport(p, rows.get(d.uses)!, d);
  const all: Plan = { ...plan, notes: [...plan.notes, ...unread(files, d.uses)] };
  plans.set(d, (plans.get(d) ?? new WeakMap<Project, Plan>()).set(p, all));
  return all;
}

export const useField = (i: number, what: string) => `use${i}.${what}`;

const found = new WeakMap<Use[], Problem[]>();
/** What has to be said before the rows can be read. */
function readProblems(d: SheetDraft, files: ReadFile[]): Problem[] {
  const had = found.get(d.uses);
  if (had) return had;
  const sources = new Map(sourcesOf(files).map((s) => [s.from, s]));
  const native = writtenHere(files);
  const out = d.uses.flatMap((use, i): Problem[] => {
    const s = sources.get(use.from);
    if (!s || !use.to) return [];
    const missing = missingColumns(use);
    return [
      ...missing.map((c) => ({ field: useField(i, `same.${c.key}`), text: `${s.place}, read as ${sheetOf(use.to as never).name}: choose the column for ${c.heading}, or give one text for all rows.` })),
      ...openColumns(d.uses, use, s.grid, native(use.from)).map((c) => ({ field: useField(i, `col.${c.at}`), text: `${s.place}, column ${columnName(Number(c.at))}, ${c.heading}: say what it is, or skip it.` })),
      ...openUnits(use, s.grid).map((c) => ({ field: useField(i, `unit.${c.key}`), text: `${s.place}: say what the numbers of ${c.heading} are in.` })),
    ];
  });
  if (!d.uses.some((u) => u.to)) out.push({ field: useField(0, 'to'), text: 'Choose what at least one sheet is read as.' });
  found.set(d.uses, out);
  return out;
}

export function importProblems(p: Project, d: SheetDraft): Record<1 | 2 | 3, Problem[]> {
  const files = filesOf(d);
  if (!files) return { 1: [{ field: 'file', text: d.files.length ? `Choose ${list(d.files.map((f) => f.name))} again. A draft that was kept does not hold the content of a file.` : 'Choose a workbook or CSV files.' }], 2: [], 3: [] };
  const one: Problem[] = files.some((f) => f.grids.some((g) => g.rows.length)) ? [] : [{ field: 'file', text: `There is nothing in ${list(files.map((f) => f.name))}.` }];
  const two = one.length ? [] : readProblems(d, files);
  const plan = one.length || two.length ? undefined : planOf(p, d);
  if (!plan) return { 1: one, 2: two, 3: [] };
  const three: Problem[] = plan.conflicts.filter((c) => !c.choice).map((c) => ({ field: c.key, text: `${c.place}: decide what to do.` }));
  if (plan.faults.length) three.push({ text: `The result could not be stored. ${plan.faults[0]}` });
  if (!three.length && plan.project === p) three.push({ text: 'Nothing would change. The project already has what can be taken from this file.' });
  return { 1: one, 2: two, 3: three };
}

const inputs = (d: SheetDraft, step: StepId): Record<string, string> => ({
  ...(step >= 2 ? { 'the file': d.files.map((f) => f.sum).join() } : {}),
  ...(step >= 2 ? { 'the sheets and columns': JSON.stringify(d.uses) } : {}),
  ...(step >= 3 ? { 'what was decided': JSON.stringify([d.answers, d.without]) } : {}),
});
export const confirmImport = (_p: Project, d: SheetDraft, step: StepId, so: Confirmed<StepId>): Confirmed<StepId> => ({ ...so, [step]: inputs(d, step) });
export const importStates = (p: Project, d: SheetDraft, so: Confirmed<StepId>, problems = importProblems(p, d)): Record<StepId, StepState> => statesOf(STEPS, so, (step) => inputs(d, step), problems);

export interface SheetReview extends Verdict<StepId>, Effect<StepId> { plan?: Plan }

const reviews = new WeakMap<SheetDraft, WeakMap<Project, SheetReview>>();
export function reviewImport(p: Project, d: SheetDraft): SheetReview {
  const had = reviews.get(d)?.get(p);
  if (had) return had;
  const problems = importProblems(p, d);
  const plan = planOf(p, d);
  const candidate = plan?.project ?? p;
  const out: SheetReview = {
    ...effectOf<StepId>(p, candidate, (_f: Finding) => undefined), candidate, ...(plan ? { plan } : {}),
    blocking: ([1, 2, 3] as const).flatMap((step) => problems[step].map((problem) => ({ step, problem }))),
  };
  if (plan) reviews.set(d, (reviews.get(d) ?? new WeakMap<Project, SheetReview>()).set(p, out));
  return out;
}
export const applyImport = (same: boolean, p: Project, d: SheetDraft, accepted?: string): Applied => applyReviewed(same, () => reviewImport(p, d), accepted);

/** Whether the project holds everything the file would bring: importing it again would change nothing. */
export const isImported = (p: Project, d: SheetDraft): boolean => planOf(p, d)?.project === p;

export function rebaseImport(p: Project, d: SheetDraft): { draft: SheetDraft; notes: string[] } {
  const draft = { ...d };
  const [was, now] = [Object.keys(d.answers).filter((k) => !k.startsWith(SPEED)).length, planOf(p, draft)?.conflicts.filter((c) => c.choice).length ?? 0];
  return { draft, notes: filesOf(d) && now < was ? [`${plural(was - now, 'decision')} no longer ${was - now === 1 ? 'applies' : 'apply'}.`] : [] };
}
