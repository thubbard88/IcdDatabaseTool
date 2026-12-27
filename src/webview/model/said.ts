/** What the bar says about the stored files, and about something that was not made. Pure. */
export interface Said {
  notice?: string;
  /** What was last said about a commit, a release or a save that was not made. It stays in front until the next try. */
  notDone?: string;
  /** What the notice is about: a record on Changes, or none in particular. */
  see?: { record?: string };
}

export const say = (s: Said, notice: string | undefined): Said => ({ ...s, notice, see: undefined });
/** A save went on top of others' work. Each line says one thing. */
export const sayStored = (s: Said, lines: string[], record: string | undefined): Said => ({ ...s, notice: lines.join('\n'), see: { record } });
/** What became of the stored version takes the place of what was said, but for that something was not made. */
export const sayChanged = (s: Said, text: string): Said => ({ ...s, see: undefined, notice: s.notDone && s.notice?.startsWith(s.notDone) ? `${s.notDone} ${text}` : text });
export const sayNotDone = (s: Said, text: string): Said => ({ ...s, see: undefined, notDone: text, notice: [text, s.notice].filter(Boolean).join(' ') });
/** That an edit was refused for this reason no longer holds. */
export const unsay = (s: Said, why: string | undefined): Said => (s.notice === why ? { ...s, notice: undefined, see: undefined } : s);
