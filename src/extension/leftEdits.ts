import { diff } from '../core/diff';
import type { Project } from '../core/model/types';
import { withMarks } from '../core/people';
import { keptToShow } from '../core/stored/records';
import { EMPTY, type Stored } from '../storage/repository';
import type { Ui } from './desk';
import type { Draft } from './heldEdits';
import { restoreQuestion, timeText } from './keptWords';
import { alsoKnown, NOTHING_KNOWN, type Session } from './openProject';
import type { EditKeeper } from './unsavedEdits';

/** The same project, whoever is recorded as having changed it. */
export const sameContent = (a: Project, b: Project) => diff(withMarks(keptToShow(a), undefined), withMarks(keptToShow(b), undefined)).length === 0;

/**
 * Asks about edits that a window left when it ended, before the project is shown for the first time. Gives those to be put
 * back, which go the way of edits from a workbench that was closed. Without an answer they stay, and are asked about again.
 * Nothing is taken once `overtaken`, and nothing can come in between taking them and the end of this.
 */
export async function askAboutLeft(keeper: EditKeeper, ui: Ui, s: Session, stored: Stored | undefined, overtaken: () => boolean): Promise<Draft | undefined> {
  try {
    for (const f of await keeper.find(s.at)) {
      if (overtaken()) return undefined;
      if (!f.edits) {
        ui.error(`Edits of ${s.label ?? 'a project with no folder'} from ${timeText(f.time)} were not saved, and cannot be put back. ${f.problem}`);
        continue;
      }
      const { edits } = f;
      // They were saved, and the window ended before that was noted. Or what was being saved had been taken back.
      if ([stored?.project, edits.stored].some((p) => p && sameContent(p, edits.project))) {
        await keeper.drop(f);
        continue;
      }
      const { message, detail } = restoreQuestion({ ...f, edits }, s.label, (stored?.revision ?? EMPTY) !== edits.base);
      const choice = await ui.ask(message, detail, 'Restore', 'Discard');
      if (overtaken()) return undefined;
      if (choice === 'Discard') await keeper.drop(f);
      else if (choice !== 'Restore') return undefined;
      else if (await keeper.adopt(f, () => !overtaken())) return { session: { ...s, known: alsoKnown(NOTHING_KNOWN, edits.base, edits.stored) }, version: 0, base: edits.base, project: edits.project, asks: edits.asks };
      else if (overtaken()) return undefined;
      else ui.error('Another window has taken these edits.');
    }
  } catch (e) {
    ui.error(`Edits that were kept could not be looked at. They stay where they are. ${(e as Error).message}`);
  }
  return undefined;
}
