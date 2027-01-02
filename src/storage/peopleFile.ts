import { keyOf } from '../core/diff';
import { NOT_MARKED } from '../core/people';

/**
 * The text of people.json: who last changed each record. Every record of the
 * project has its place there from the start, with nothing in it until someone
 * changes the record: a line with its key, which stays, and a line with the
 * mark, which changes. So two people's marks never touch each other, and Git
 * merges them, neighbours included.
 *
 * Two branches that mark the same record, or each add one in the same place,
 * still conflict in Git. Here there is nothing to choose, as both lines hold:
 * the later one, where they are about the same record. So this one file is read
 * even with a merge unfinished in it, or put together by Git's own
 * `merge=union`, which can lose a comma. A file from before had one line for
 * each mark, and is read as well.
 */

export const PEOPLE_FILE = 'people.json';

type Obj = Record<string, unknown>;

const LINE = /^("(?:[^"\\]|\\.)*"):\s*(\{.*\}|null),?$/;
const KEY = /^("(?:[^"\\]|\\.)*"):$/;
const MARK = /^(\{.*\}|null),?$/;
const MARKER = /^(<{7}|\|{7}|={7}|>{7})( |$)/;
/** Always last, so that no other line ever gains or loses a comma. */
const END = '~end';

/** Parts that came later (#428). A project without them has no line for them, as before. */
const ONLY_WHEN_THERE: ReadonlySet<string> = new Set(['blocks', 'blockTypes', 'blockSettings']);

/** The keys a mark can have, for every record there is. */
/** Those in `elsewhere` have the marks of single records in the files of these. */
export function markKeys(project: Obj, keys: readonly string[], elsewhere: ReadonlySet<string> = new Set()): string[] {
  return keys.filter((k) => !NOT_MARKED.has(k)).flatMap((k) => {
    const held = project[k];
    if (held === undefined && ONLY_WHEN_THERE.has(k)) return [];
    // An ID is only noted as used when its record goes, and that record has a mark of its own.
    if (k === 'removedIds' || elsewhere.has(k) || typeof held !== 'object' || held === null) return [k];
    const own = Array.isArray(held) ? held.map((x) => keyOf(k, x)) : Object.keys(held);
    return [k, ...own.flatMap((x) => (x === undefined ? [] : [`${k}/${x}`]))];
  });
}

export function writePeople(marks: Obj, places: string[] = []): string {
  const keys = [...new Set([...places, ...Object.keys(marks)])].sort();
  return `{\n${keys.map((k) => `  ${JSON.stringify(k)}:\n    ${JSON.stringify(marks[k] ?? null)},\n`).join('')}  ${JSON.stringify(END)}: null\n}\n`;
}

const timeOf = (v: unknown) => String((v as Obj).at ?? '');

/** The marks in a text in one of the two ways of writing it, whatever a merge did to it. Undefined when it holds anything else. */
export function readPeople(text: string): Obj | undefined {
  const out = new Map<string, unknown>();
  let key: string | undefined;
  const take = (k: string, mark: string) => {
    if (mark === 'null') return;
    const value = JSON.parse(mark) as unknown;
    if (!out.has(k) || timeOf(value) >= timeOf(out.get(k))) out.set(k, value);
  };
  for (const line of text.replace(/^\uFEFF/, '').split('\n').map((x) => x.trim())) {
    if (!line || line === '{' || line === '}' || MARKER.test(line)) continue;
    try {
      const whole = LINE.exec(line);
      const start = whole ? undefined : KEY.exec(line);
      const mark = whole || start ? undefined : MARK.exec(line);
      if (whole) { take(JSON.parse(whole[1]) as string, whole[2]); key = undefined; }
      else if (start) key = JSON.parse(start[1]) as string;
      // Of two marks between Git's markers both belong to the key above them.
      else if (mark && key !== undefined) take(key, mark[1]);
      else return undefined;
    } catch {
      return undefined;
    }
  }
  return Object.fromEntries(out);
}
