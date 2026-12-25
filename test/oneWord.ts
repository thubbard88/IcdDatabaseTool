const SAID: [RegExp, string][] = [
  // Not in the ID of a finding, which keeps the old words.
  [/(?<!\/)\bRefers to device\b/g, 'Refers to LRU'],
  [/(?<!\/)\bMore than one device has\b/g, 'More than one LRU has'],
  [/,"Devices",/g, ',"LRUs",'],
  [/\b(\d+) device(s?)\b/g, '$1 LRU$2'],
  [/\bOnly one device is attached\b/g, 'Only one LRU is attached'],
  [/\bno device subscribes\b/g, 'no LRU subscribes'],
  [/\bjoins this device to\b/g, 'joins this LRU to'],
];
/** Recorded answers in the words of today (#261). What a warning was accepted on keeps its words, so `evidence` is left as it is. */
export const inWordsOfToday = <T>(v: T, key = ''): T => (typeof v === 'string' ? (key === 'evidence' ? v : SAID.reduce((t, [was, now]) => t.replace(was, now), v as string))
  : Array.isArray(v) ? v.map((x) => inWordsOfToday(x as unknown))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, inWordsOfToday(x as unknown, k)])) : v) as T;
