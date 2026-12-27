import type { Message, Project, Requirement } from '../../core/model/types';
import { editDefinition } from './designEdits';

/** Links from a message to requirements kept in another database: an ID, a title and, if there is one, a web address. */

/**
 * The address as something that is safe to open, or undefined. Project files
 * are shared, so an address in them may have been written by anyone: only web
 * pages are opened, never a script, a file or a command of the editor.
 */
export function webAddress(text: string | undefined): string | undefined {
  try {
    const url = new URL((text ?? '').trim());
    return ['https:', 'http:'].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** What is typed in the form. */
export interface LinkForm {
  id: string;
  title: string;
  url: string;
}
export type LinkProblems = Partial<Record<keyof LinkForm, string>>;

export const oneLine = (s: string) => s.trim().replace(/\s+/g, ' ');

export function linkProblems(m: Message, f: LinkForm): LinkProblems {
  const out: LinkProblems = {};
  const id = oneLine(f.id);
  if (!id) out.id = 'Enter the requirement ID.';
  // The requirements export writes the IDs a requirement traces to as one list.
  else if (id.includes(';')) out.id = 'Leave out the semicolon. Exports use it to separate IDs.';
  else if (m.requirements.some((r) => oneLine(r.id).toLowerCase() === id.toLowerCase())) out.id = `${id} is already linked to ${m.name}.`;
  if (!oneLine(f.title)) out.title = 'Enter the requirement title.';
  if (f.url.trim() && !webAddress(f.url)) out.url = 'Enter a full web address that starts with https:// or http://.';
  return out;
}

const edit = (p: Project, messageId: string, change: (xs: Requirement[]) => Requirement[]): Project => editDefinition(p, messageId, (m) => ({ ...m, requirements: change(m.requirements) }));

/** The project with the link added. Unchanged when the form has a problem or the message is gone. */
export function addLink(p: Project, messageId: string, f: LinkForm): Project {
  const m = p.messages.find((x) => x.id === messageId);
  if (!m || Object.keys(linkProblems(m, f)).length) return p;
  const url = webAddress(f.url);
  return edit(p, messageId, (xs) => [...xs, { id: oneLine(f.id), title: oneLine(f.title), ...(url ? { url } : {}) }]);
}

/** The project with one link removed. If the stored data repeats an ID, only the first goes. */
export function removeLink(p: Project, messageId: string, id: string): Project {
  const at = p.messages.find((m) => m.id === messageId)?.requirements.findIndex((r) => r.id === id) ?? -1;
  return at < 0 ? p : edit(p, messageId, (xs) => xs.filter((_, i) => i !== at));
}
