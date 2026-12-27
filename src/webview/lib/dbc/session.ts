import type { Project } from '../../../core/model/types';
import { createGuide, type Origin, type Place } from '../guided/session';
import { confirmImport, importStates, isImported, newImport, rebaseImport, reviewImport, STEPS, type DbcDraft, type DbcStart, type StepId } from './draft';

/** Address of the workflow, below Buses. No bus can have a colon in its name. */
export const IMPORT_DBC = 'import:dbc';

export const dbcGuide = createGuide<DbcDraft, StepId, DbcStart>({
  key: 'import-dbc', at: { screen: 'buses', param: IMPORT_DBC }, noun: 'DBC import', doing: 'Importing a DBC file', steps: STEPS,
  start: newImport, idOf: (d) => d.file?.name ?? '', nameOf: (_base, d) => d.file?.name,
  isIn: isImported, confirm: confirmImport, rebase: rebaseImport,
  probe: (base, d, so) => { reviewImport(base, d); importStates(base, d, so); },
});

/** From a button that starts the workflow. */
export const beginImport = (p: Project, at: Place, origin: Origin, bus?: DbcStart): void => dbcGuide.start(p, at, { origin, how: bus });
