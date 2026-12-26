import { compareDesigns, kindLabel } from '../webview/lib/changes';
import { keptToShow } from '../storage/records';
import { diff } from '../webview/lib/diff';
import { plural } from '../webview/lib/routing';
import { countedWords, unsavedIntegration } from '../webview/lib/bindings/words';
import { emptyProject } from '../webview/model/empty';
import type { Found, Unsaved } from './keptEdits';

/** What people read about edits that were kept, before they decide. */

const SHOWN = 6;
const two = (n: number) => String(n).padStart(2, '0');

/** "14:05", or with the day when it is not today. */
export function timeText(t: Date, now = new Date()): string {
  const clock = `${two(t.getHours())}:${two(t.getMinutes())}`;
  return t.toDateString() === now.toDateString() ? clock : `${t.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}, ${clock}`;
}

/** Parts of a project that are not its design. */
const BESIDE: Record<string, string> = { history: 'commits', committed: 'commits', baselines: 'releases', dispositions: 'accepted warnings', approvalRecords: 'approvals', approvals: 'approvals', commitDraft: 'the text of the next commit', library: 'the library' };
/** Counted, as the save bar counts them. */
const COUNTED = ['targets', 'signalBindings', 'configurations', 'symbolLists'];
const ITS_OWN = ['lastChanged', 'removedIds', 'oldNames', 'integrationNewer'];

/** One line for each record that was changed, and one for what else was. */
export function changeLines({ stored = emptyProject(), project }: Unsaved): string[] {
  const items = compareDesigns(stored, project);
  const lines = items.map((i) => {
    const fields = [...new Set(i.rows.map((r) => r.field))];
    return `${kindLabel(i.collection)} ${i.name}: ${i.kind === 'modified' ? `${fields.slice(0, 3).join(', ')}${fields.length > 3 ? ` and ${fields.length - 3} more` : ''}` : i.kind}`;
  });
  const [a, b] = [keptToShow(stored), keptToShow(project)] as unknown as Record<string, unknown>[];
  const collections = new Set(items.flatMap((i) => i.changes.map((c) => c.path[0])));
  const beside = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !ITS_OWN.includes(k) && !COUNTED.includes(k) && !collections.has(k) && diff(a[k], b[k], [k]).length).map((k) => BESIDE[k] ?? 'the settings of the project');
  const counted = unsavedIntegration(stored, project);
  const rest = [...(counted.length ? [countedWords(counted)] : []), ...new Set(beside)].join(', ');
  const also = !rest ? [] : lines.length ? [`Also ${rest}`] : [rest[0].toUpperCase() + rest.slice(1)];
  const more = lines.length - SHOWN;
  return [...lines.slice(0, SHOWN), ...(more > 0 ? [`And ${plural(more, 'more record')}`] : []), ...also];
}

export interface Question { message: string; detail: string }

export function restoreQuestion(f: Found & { edits: Unsaved }, where: string | undefined, changed: boolean): Question {
  return {
    message: `Edits from ${timeText(f.time)} were not saved.`,
    detail: [
      where ? `They belong to ${where}.` : 'They belong to a project that has no folder yet.', '', ...changeLines(f.edits), '',
      changed ? 'What is stored has changed since. Restore combines the two, and asks where both changed the same value. Nothing is saved until you save.' : 'Restore puts them back in the workbench, still unsaved.',
      'Discard gives them up. Cancel keeps them, and asks again the next time the project is opened.',
    ].join('\n'),
  };
}
