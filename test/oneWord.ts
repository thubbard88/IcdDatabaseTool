const SAID: [RegExp, string][] = [
  [/\b(\d+) device(s?)\b/g, '$1 LRU$2'],
  [/\bOnly one device is attached\b/g, 'Only one LRU is attached'],
  [/\bno device subscribes\b/g, 'no LRU subscribes'],
  [/\bjoins this device to\b/g, 'joins this LRU to'],
  // The screen that a finding leads to, in the CSV of Checks (#278).
  [/"Software"(?=,"[^"]*","[^"]*","[^"]*","(?:unmapped:|reference:Mapping ))/g, '"Signal bindings"'],
];
/** Recorded answers in the words of today (#261). What a warning was accepted on keeps its words, so `evidence` is left as it is. */
export const inWordsOfToday = <T>(v: T, key = ''): T => (typeof v === 'string' ? (key === 'evidence' ? v : SAID.reduce((t, [was, now]) => t.replace(was, now), v as string))
  : Array.isArray(v) ? v.map((x) => inWordsOfToday(x as unknown))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, inWordsOfToday(x as unknown, k)])) : v) as T;
