/** How long a record can be, and which characters people see. The program and the server of a governed project go by the same. */

/**
 * How long what is recorded can be, in characters. It stays for good, so a governed project does not take any amount. Far
 * more than people write. The server goes by the same (postgresProtection.ts), and there an old record can be longer.
 */
export const LIMITS = {
  /** The message of a commit. */
  message: 100_000,
  /** Why something was decided, taken back or set. */
  reason: 10_000,
  /** A label, an ID, the name of an approval. */
  name: 200,
  /** Which warning it is. It is in every list of events. */
  finding: 10_000,
  /** What is said about one warning, or about what the checks found, as JSON. */
  record: 1_000_000,
  /** How many approvals can be asked for. */
  roles: 50,
  /** A list of names of a software endpoint, as JSON: some 200,000 names. */
  list: 20_000_000,
  design: 200_000_000,
  /** A commit with its list of changes: this, and so many times the design before and after it. */
  changes: 5_000_000, changesTimes: 6,
  /**
   * How deep a record can be nested. The known fields of a design go 17 deep, and the examples 14. The page and the extension
   * cannot take a project apart any more from about 2,300 on (measured with Node, whose stack is as large as that of the
   * editor), so one deeper record would keep everybody from opening it.
   */
  depth: 64,
} as const;
/** "at most 10,000", for "can have … characters". */
export const said = (n: number) => `at most ${n.toLocaleString('en-US')}`;

/** Characters that people do not see, or cannot tell from a plain space. */
const UNSEEN: [from: number, to: number][] = [[0x1, 0x1f], [0x7f, 0xa0], [0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x1680, 0x1680], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x2000, 0x200f], [0x2028, 0x202f],
  [0x205f, 0x206f], [0x2800, 0x2800], [0x3000, 0x3000], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff0, 0xfffc], [0x1d173, 0x1d17a], [0xe0000, 0xe0fff]];
const ranges = (of: (code: number) => string) => UNSEEN.map(([a, b]) => (a === b ? of(a) : `${of(a)}-${of(b)}`)).join('');
/** The same characters in a regular expression of PostgreSQL, within E''. */
export const UNSEEN_SQL = ranges((c) => (c > 0xffff ? `\\\\U${c.toString(16).padStart(8, '0')}` : `\\\\u${c.toString(16).padStart(4, '0')}`));
const HIDDEN = new RegExp(`[${ranges((c) => `\\u{${c.toString(16)}}`)}]`, 'u');
/** Text that people tell apart by looking at it, as the server asks for in a label and in the name of an approval. */
export const visible = (text: string): boolean => text !== '' && text === text.trim() && !HIDDEN.test(text);
/** Text without a single character that people see. */
export const blank = (text: string): boolean => [...text].every((c) => c === ' ' || HIDDEN.test(c));
