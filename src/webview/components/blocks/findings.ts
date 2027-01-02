import type { Finding } from '../../../core/checks/types';
import { linesOf } from '../../../core/blocks/find';
import type { Project } from '../../../core/model/types';
import type { Drawing } from './drawing';

/** A finding of the checks, as the screen Blocks says it. */
export interface Mark { id: string; rule: string; level: 'Error' | 'Warning'; text: string }
export type Marks = ReadonlyMap<string, readonly Mark[]>;

/**
 * Where the findings stand on what is open, each in one place, the worst first. One about a line that is shown stands at the
 * line, and not at the block whose port it feeds as well. One about a set order against the data is found at a line, but the
 * block with that order is its cause, and says so already: it stands there. All else of a port counts for its block.
 */
export interface Placed {
  blocks: Marks;
  lines: Marks;
  /** All of what has this ID, for the inspector. */
  items: Marks;
}

export function placeFindings(p: Project, findings: Finding[], open: string | undefined, drawing: Pick<Drawing, 'against'> | undefined): Placed {
  const [blocks, lines, items] = [new Map<string, Mark[]>(), new Map<string, Mark[]>(), new Map<string, Mark[]>()];
  const shown = new Set(open === undefined ? [] : linesOf(p, open).map((l) => l.id));
  const put = (to: Map<string, Mark[]>, id: string, mark: Mark) => {
    const held = to.get(id);
    if (!held) to.set(id, [mark]); else if (!held.some((x) => x.id === mark.id)) held.push(mark);
  };
  for (const f of findings) {
    if (f.level === 'Info') continue;
    const mark: Mark = { id: f.id, rule: f.rule, level: f.level, text: f.text };
    for (const t of f.targets) {
      const at = t.screen === 'blocks' ? t.target?.item ?? t.target?.block : undefined;
      const block = at === undefined ? undefined : /^ICD-BLK-\d+/.exec(at)?.[0];
      if (at === undefined || block === undefined) continue;
      put(items, at, mark);
      const cause = f.rule === ORDER ? drawing?.against.get(at) : undefined;
      if (cause !== undefined) put(blocks, cause, mark); else if (shown.has(at)) put(lines, at, mark); else put(blocks, block, mark);
    }
  }
  for (const map of [blocks, lines, items]) for (const marks of map.values()) marks.sort((a, b) => Number(b.level === 'Error') - Number(a.level === 'Error'));
  return { blocks, lines, items };
}

const ORDER = 'block-order';
/** What says that the set order of a block is against the data. */
export const saysOrder = (marks: readonly Mark[] | undefined, against: boolean) => against && !!marks?.some((m) => m.rule === ORDER);

/** Whether a finding begins with what the screen says of the line anyway, as of two types that differ. */
export const repeats = (mark: Mark, said: string | undefined) => said !== undefined && mark.text.startsWith(said);

/** The sentence of a finding, without what is said before it. */
export const wordsOf = (mark: Mark, said?: string) => (repeats(mark, said) ? mark.text.slice(said!.length).trim() : mark.text);

/** For a screen reader: what the shape is, and each finding about it. */
export const withFindings = (label: string, marks: readonly Mark[] | undefined, said?: string) => marks?.length
  ? `${[label, ...marks.map((m) => `${m.level}: ${wordsOf(m, said)}`)].map((x) => x.replace(/\.$/, '')).join('. ')}.` : label;
