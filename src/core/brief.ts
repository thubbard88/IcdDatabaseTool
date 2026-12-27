/** The longest text that a message repeats. A name can be as long as somebody made it, and a message is for reading. */
export const LONGEST = 1000;

/** The start of a text that is too long to be repeated, with its length, so that nobody takes it for the whole. Never longer than `most`. */
export function brief(text: string, most = LONGEST): string {
  if (text.length <= most) return text;
  const rest = `… (${text.length} characters)`;
  const end = most - rest.length;
  // Not within a character that takes two places.
  return text.slice(0, /[\ud800-\udbff]/.test(text[end - 1]) ? end - 1 : end) + rest;
}
