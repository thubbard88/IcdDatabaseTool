import { same } from '../../../core/diff';
import { labelOf, valueText } from '../../../core/instances/hardwareUse';
import { staysBare, type PartSaid, type ShareAsk, type ShareGroup, type SharePlan, type ShareRow, type Sharing, type ValueSaid } from '../../../core/instances/shareHardware';
import type { SharedPin } from '../../../core/instances/types';
import { limitProblem } from './part';

/** What a person says while hardware data is shared (issue 408), and what of the plan has to be put before them first. */

export const nothingSaid = (revision: string): Sharing => ({ revision, devices: [], together: {}, parts: {} });

export const sayPart = (x: Sharing, group: string, said: PartSaid): Sharing => ({ ...x, parts: { ...x.parts, [group]: { ...x.parts?.[group], ...said } } });
export const saidOf = (x: Sharing, group: string, row: string): ValueSaid | undefined => x.parts?.[group]?.values?.[row];
/** Without a value, what was said of the row is taken back. */
export function sayValue(x: Sharing, group: string, row: string, value: ValueSaid | undefined): Sharing {
  const { [row]: _old, ...values } = x.parts?.[group]?.values ?? {};
  return sayPart(x, group, { values: value ? { ...values, [row]: value } : values });
}
export const sayTogether = (x: Sharing, words: Record<string, string>): Sharing => ({ ...x, together: { ...x.together, ...words } });

/** An LRU takes the shared value, or keeps its own for this reason. */
export function sayOf(said: ValueSaid | undefined, devices: string[], what: 'take' | { keep: string }): ValueSaid {
  const take = (said?.take ?? []).filter((id) => !devices.includes(id));
  const keep = Object.fromEntries(Object.entries(said?.keep ?? {}).filter(([id]) => !devices.includes(id)));
  return what === 'take' ? { ...said, take: [...take, ...devices], keep } : { ...said, take, keep: { ...keep, ...Object.fromEntries(devices.map((id) => [id, what.keep])) } };
}

// ---------------------------------------------------------------------------
// The values to choose from

export interface Choice { value: unknown; text: string; /** LRUs that have it, by name. */ names: string[]; measured: boolean }
/** Each value that an LRU has, once. For a contact whose port cannot be told, one for each port. */
function choicesOf(g: ShareGroup, row: ShareRow): Choice[] {
  const out: Choice[] = [];
  for (const c of row.cells) {
    const value = c.value === '' || c.value === undefined ? null : c.value;
    const had = out.find((x) => same(x.value, value));
    if (had) { had.names.push(c.name); had.measured ||= !!c.measured; } else out.push({ value, text: c.text, names: [c.name], measured: !!c.measured });
  }
  if (!row.among) return out;
  return out.flatMap((x) => { const pin = x.value as SharedPin | null; return pin?.port === undefined ? [x] : row.among!.map((port) => ({ ...x, value: { ...pin, port }, text: valueText(g.kind, row.field, { ...pin, port }) })); });
}
/** The choices, and the LRUs without a value where sharing that would do the same as leaving it with each LRU: a contact that the description says nothing of. */
export function offeredOf(g: ShareGroup, row: ShareRow): { choices: Choice[]; silent: string[] } {
  const all = choicesOf(g, row);
  const silent = g.kind === 'connector' && row.canStay && staysBare(g.kind, row.field) ? all.find((c) => c.value === null) : undefined;
  return { choices: all.filter((c) => c !== silent), silent: silent?.names ?? [] };
}
export const isChosen = (said: ValueSaid | undefined, value: unknown) => !!said && !said.each && Object.hasOwn(said, 'value') && same(said.value ?? null, value ?? null);
/** Left with each LRU, it needs a reason, except where the record of the LRU has always had it. */
export const needsReason = (g: ShareGroup, row: ShareRow) => !staysBare(g.kind, row.field) && row.cells.some((c) => c.value !== undefined && c.value !== '');

// ---------------------------------------------------------------------------
// What comes first

/** Whether a person has to look at it. It stays with those once it is answered, so that the answer can be seen and changed. */
export const isAsked = (x: Sharing, g: ShareGroup, row: ShareRow): boolean =>
  !row.each?.why && (!!row.open || !!saidOf(x, g.key, row.key) || row.cells.some((c) => c.differs) || (g.into === undefined && (!row.equal || !!row.ofWiring)));
export const rowTitle = (g: ShareGroup, row: ShareRow) => `${row.label}${row.mode !== undefined && g.modes.length > 1 ? `, ${g.modes[row.mode]?.name || `mode ${row.mode + 1}`}` : ''}`;
const refsOf = (g: ShareGroup) => (g.kind === 'connector' && g.into === undefined ? [...new Set(g.members.map((m) => m.title))] : []);
/** What the LRUs call the connector, where they do not agree. */
export const otherRefs = (g: ShareGroup): string[] => { const refs = refsOf(g); return refs.length > 1 ? refs : []; };
/** The part itself has something to ask: which one it is, its modes, or what it is called. */
export const asksOfPart = (x: Sharing, g: ShareGroup): boolean => g.there.length > 0 || otherRefs(g).length > 0 || !!x.parts?.[g.key]?.modes;
export const hasQuestions = (x: Sharing, g: ShareGroup): boolean => !g.out && (asksOfPart(x, g) || g.rows.some((r) => isAsked(x, g, r)));

/** A typed text that cannot be read as the figure it has to be. The core takes any text. */
export function typedProblem(x: Sharing, g: ShareGroup, row: ShareRow): string | undefined {
  const said = saidOf(x, g.key, row.key);
  const typed = g.kind === 'discrete' && row.mode !== undefined && typeof said?.value === 'string' && !row.cells.some((c) => c.value === said.value) ? said.value : undefined;
  return typed === undefined ? undefined : limitProblem(row.field, typed);
}
/** Everything that is still to be said, in the words of the plan. */
export const stillOpen = (x: Sharing, plan: SharePlan): string[] => [...plan.problems, ...plan.open, ...plan.groups.flatMap((g) => (g.out ? [] : g.rows.flatMap((r) => { const p = typedProblem(x, g, r); return p ? [`"${labelOf(g.kind, r.field)}" of ${g.name}: ${p}`] : []; })))];

// ---------------------------------------------------------------------------
// Which belongs to which

/** The words that can be given to the records of one question: those of the part, those given already, and one for each that an LRU has. */
export function wordsFor(ask: ShareAsk): { word: string; name: string }[] {
  if (ask.words) return ask.words;
  const each = new Map<string, number>();
  for (const i of ask.items) each.set(i.device, (each.get(i.device) ?? 0) + 1);
  const used = [...new Set(ask.items.flatMap((i) => (i.word ? [i.word] : [])))];
  const what = ask.kind === 'connector' ? 'Connector' : ask.kind === 'wire' ? 'Wire' : ask.side === 'source' ? 'Output' : 'Receiver';
  const more: string[] = [];
  for (let n = 1; used.length + more.length < Math.max(...each.values()); n++) { const word = `${what} ${n}`; if (!used.includes(word)) more.push(word); }
  return [...used, ...more].map((word) => ({ word, name: word }));
}
/** Records with one name on several LRUs, each at most once on one. A person can say with one click that these belong together. */
export function byName(ask: ShareAsk): Record<string, string> | undefined {
  if (ask.words) return undefined;
  const all = new Map<string, ShareAsk['items']>();
  for (const i of ask.items) all.set(i.title, [...(all.get(i.title) ?? []), i]);
  const good = [...all.values()].filter((xs) => xs.length > 1 && new Set(xs.map((i) => i.device)).size === xs.length);
  return good.length ? Object.fromEntries(good.flatMap((xs) => xs.map((i) => [i.key, i.title]))) : undefined;
}
/** Each part that is the only one of the description it could be. */
export const joinAll = (plan: SharePlan): string[] => plan.groups.filter((g) => !g.out && g.into === undefined && g.there.length === 1).map((g) => g.key);
