/**
 * A short sum of what a value holds, to find out whether two programs hold the same project. It is quick, as what is known of
 * a record is kept with the record: after an edit only what the edit made anew is gone through. It guards against faults,
 * not against people; what is kept for good has the one of core/sha256.ts.
 */

const known = new WeakMap<object, number>();
/** Lists and their records, and those of the committed design one level further down. What is inside of a record is part of its sum. */
const LEVELS = 2;

const HIGH = 4294967296;
/** Two numbers of 32 bits in one that can be compared. 21 bits of the first are left. */
const joined = (a: number, b: number): number => {
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return HIGH * (a & 2097151) + (b >>> 0);
};
function ofText(text: string, seed: number): number {
  let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return joined(a, b);
}

function sumIn(v: unknown, levels: number): number {
  if (typeof v === 'string') return ofText(v, 1);
  // As text there is one zero.
  if (typeof v !== 'object' || v === null) return ofText(String(v === 0 ? 0 : v), 2);
  const had = known.get(v);
  if (had !== undefined) return had;
  let sum: number;
  if (Array.isArray(v)) {
    let a = 7, b = v.length;
    for (const x of v as unknown[]) {
      const s = sumIn(x, levels - 1);
      a = Math.imul(a ^ (s >>> 0), 2654435761) ^ (a >>> 15);
      b = Math.imul(b ^ ((s / HIGH) >>> 0) ^ a, 1597334677);
    }
    sum = joined(a, b);
  } else {
    // In any order: a key that is taken out and put back comes last on one side only. One without a value counts as none.
    let a = 11, b = 0;
    for (const k of Object.keys(v)) {
      const x = (v as Record<string, unknown>)[k];
      if (x === undefined) continue;
      const [key, s] = [ofText(k, 3), sumIn(x, k === 'committed' ? levels : levels - 1)];
      const one = joined(Math.imul((key >>> 0) ^ (s >>> 0), 2654435761), Math.imul(((key / HIGH) >>> 0) + ((s / HIGH) >>> 0), 1597334677) ^ (key >>> 0));
      a = (a + (one >>> 0)) | 0;
      b = (b + Math.imul((one / HIGH) >>> 0, 31)) | 0;
    }
    sum = joined(a, b);
  }
  if (levels >= 0) known.set(v, sum);
  return sum;
}

export const contentSum = (v: unknown): number => sumIn(v, LEVELS);
/** The same for one record, or one value of a project. */
export const recordSum = (v: unknown): number => sumIn(v, 0);

/** With fewer records than this the first edit does not notice. */
const MANY = 2000;
const SLICE_MS = 8;
/**
 * Works out the sums of a project that was just opened in small parts, so that the first edit does not wait for them.
 * `soon` calls back in a quiet moment.
 */
export function sumsAhead(project: object, soon: (goOn: () => void) => void): void {
  const { committed } = project as { committed?: object };
  const lists = [project, committed ?? {}].flatMap((d) => Object.values(d)).filter((v): v is unknown[] => Array.isArray(v));
  if (lists.reduce((n, l) => n + l.length, 0) < MANY) return;
  let [list, i] = [0, 0];
  const goOn = () => {
    // Whatever cannot be read here is met again, and told of, by whoever needs it.
    try { go(); } catch { /* not worked out ahead */ }
  };
  const go = () => {
    const end = Date.now() + SLICE_MS;
    for (; list < lists.length; list++, i = 0) {
      for (; i < lists[list].length; i++) {
        if (i % 50 === 49 && Date.now() > end) { i++; return soon(goOn); }
        recordSum(lists[list][i]);
      }
    }
  };
  soon(goOn);
}
