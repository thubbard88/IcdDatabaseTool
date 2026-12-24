import type { WireBus, WireField } from './wireFrames';

/** What the generators of Python and Lua share. */

/** Text of the design on one line, without characters that end a line, hide text or are none. */
export const cleanText = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+/gu, ' ');

/** The same as a string, which Python and Lua write alike. */
export const quoted = (s: string) => `"${cleanText(s).replace(/["\\]/g, '\\$&')}"`;

/** The values of an enumeration, each count once. */
export const byCount = (x: WireField) => x.values!.filter((v, i, all) => all.findIndex((y) => y.count === v.count) === i);

export const incompleteText = (w: WireBus) =>
  (w.refused.length ? ['INCOMPLETE. NOT FOR INTEGRATION.', 'Left out:', ...w.refused.map((r) => `  ${r.title} (${r.frameId}): ${r.reasons.join(' ')}`), ''] : []);

/** What a file says about where it comes from. */
export interface Identity { source: string; generator: string; options: string }
