/** What JSON.parse does not say about a text. */

/** Text Git leaves in a file it could not merge. No line of JSON can start this way. */
export const unmerged = (text: string | undefined) => text !== undefined && text.includes('<<<<<<<') && /^<{7}( |\r?$)/m.test(text) && /^>{7}( |\r?$)/m.test(text);

/**
 * A key that one object has twice, with the line it is on. JSON.parse takes
 * the last and drops the other without a word, so that what a Git merge put
 * side by side would be lost: a role that two people gave the same device, or
 * two records that `merge=union` ran together. The text has to be valid JSON.
 */
export function doubledKey(text: string): { key: string; line: number } | undefined {
  /** Keys seen in each object that is open; undefined for a list. */
  const open: (Set<string> | undefined)[] = [];
  let line = 1;
  let isKey = false;
  for (let i = 0; i < text.length; i++) {
    switch (text[i]) {
      case '\n': line += 1; break;
      case '{': open.push(new Set()); isKey = true; break;
      case '[': open.push(undefined); isKey = false; break;
      case '}': case ']': open.pop(); isKey = false; break;
      case ',': isKey = open[open.length - 1] !== undefined; break;
      case ':': isKey = false; break;
      case '"': {
        const from = i;
        for (i += 1; text[i] !== '"'; i++) if (text[i] === '\\') i += 1;
        if (!isKey) break;
        const key = JSON.parse(text.slice(from, i + 1)) as string;
        const seen = open[open.length - 1]!;
        if (seen.has(key)) return { key, line };
        seen.add(key);
      }
    }
  }
  return undefined;
}
