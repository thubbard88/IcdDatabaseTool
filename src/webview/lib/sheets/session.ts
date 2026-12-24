import type { Project } from '../../model/types';
import { createGuide, type Origin, type Place } from '../guided/session';
import { confirmImport, importProblems, importStates, isImported, newImport, rebaseImport, STEPS, type SheetDraft, type StepId } from './draft';

/** Address of the workflow, below Baselines and export. */
export const IMPORT_SHEETS = 'import:spreadsheet';

export const sheetGuide = createGuide<SheetDraft, StepId>({
  key: 'import-spreadsheet', at: { screen: 'baselines', param: IMPORT_SHEETS }, noun: 'spreadsheet import', doing: 'Importing a spreadsheet', steps: STEPS,
  start: newImport, idOf: (d) => d.files[0]?.name ?? '', nameOf: (_base, d) => d.files.map((f) => f.name).join(', ') || undefined,
  isIn: isImported, confirm: confirmImport, rebase: rebaseImport,
  probe: (base, d, so) => { importProblems(base, d); importStates(base, d, so); },
});

/** From a button that starts the workflow. */
export const beginSheets = (p: Project, at: Place, origin: Origin): void => sheetGuide.start(p, at, { origin });
