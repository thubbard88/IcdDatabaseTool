/**
 * The text of people.json: who last changed each record. One line for each,
 * sorted, so that Git merges two people's work on different records.
 *
 * Two branches that add a line in the same place still conflict in Git. Here
 * there is nothing to choose, as both lines hold: the later one, where they are
 * about the same record. So this one file is read even with a merge unfinished
 * in it, or put together by Git's own `merge=union`, which can lose a comma.
 */

export const PEOPLE_FILE = 'people.json';

type Obj = Record<string, unknown>;

const LINE = /^("(?:[^"\\]|\\.)*"):\s*(\{.*\}),?$/;
const MARKER = /^(<{7}|\|{7}|={7}|>{7})( |$)/;

export function writePeople(value: Obj): string {
  const lines = Object.keys(value).sort().map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(value[k])}`);
  return lines.length ? `{\n${lines.join(',\n')}\n}\n` : '{}\n';
}

const timeOf = (v: unknown) => String((v as Obj).at ?? '');

/** The marks in a text of one line each, whatever a merge did to it. Undefined when it holds anything else. */
export function readPeople(text: string): Obj | undefined {
  const out = new Map<string, unknown>();
  for (const line of text.replace(/^\uFEFF/, '').split('\n').map((x) => x.trim())) {
    if (!line || line === '{' || line === '}' || MARKER.test(line)) continue;
    const parts = LINE.exec(line);
    if (!parts) return undefined;
    try {
      const [key, value] = [JSON.parse(parts[1]) as string, JSON.parse(parts[2]) as unknown];
      if (!out.has(key) || timeOf(value) >= timeOf(out.get(key))) out.set(key, value);
    } catch {
      return undefined;
    }
  }
  return Object.fromEntries(out);
}
