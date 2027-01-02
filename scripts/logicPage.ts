import { caseType, type ElementCase } from '../src/core/blocks/logic/cases';
import type { Definition } from '../src/core/blocks/logic/definition';
import { ELEMENTS, type ElementOptions } from '../src/core/blocks/logic/elements';
import { isEnumeration, shown } from '../src/core/blocks/logic/values';

/** The parts of docs/design/software-blocks-logic.md that come from the definitions of the elements: the list, and the entry of each. `node scripts/writeLogicPage.mjs` writes them. */

type Any = Definition<ElementOptions>;
type Case = ElementCase<ElementOptions>;

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const row = (cells: readonly string[]) => `| ${cells.map(cell).join(' | ')} |`;
const table = (head: readonly string[], rows: readonly (readonly string[])[]) => [row(head), `|${head.map(() => '---|').join('')}`, ...rows.map(row)];
/** The first sentence. */
const first = (text: string) => /^.*?[.](?=\s|$)/.exec(text)?.[0] ?? text;
/** As GitHub makes it from a heading. */
const anchor = (heading: string) => heading.toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s/g, '-');
const LIST = ELEMENTS as readonly Any[];
const headingOf = (d: Any) => (d.name === d.kind ? d.name : `${d.name}: \`${d.kind}\``);

function list(): string[] {
  const ports = (d: Any) => (typeof d.ports === 'number' ? String(d.ports) : d.ports === 'inputs' ? '1 or more' : [...new Set(d.cases.map((c) => c.in.length))].sort().join(' or '));
  return table(['Element', 'Kind', 'Group', 'Ports', 'Gives'], LIST.map((d) => [`[${d.name}](#${anchor(headingOf(d))})`, `\`${d.kind}\``, d.group, ports(d), first(d.help.text)]));
}

/** An option as a person reads it: a time with its unit, the name of a value of an enumeration, a type in one word. */
function optionText(c: Case, key: string): string {
  const options = c.options as Record<string, unknown>, v = options[key];
  if (key === 'type') { const { base, length } = v as ReturnType<typeof caseType>; return `${isEnumeration(base) ? base.name : base}${length === undefined ? '' : `[${length}]`}`; }
  if (v && typeof v === 'object' && 'unit' in v) return Object.values(v).join(' ');
  const type = options.type as ReturnType<typeof caseType> | undefined;
  return Array.isArray(v) || typeof v === 'string' ? shown(type ?? { base: 'boolean' }, [v].flat()) : String(v);
}
const keysOf = (c: Case) => Object.keys(c.options);
const label = (d: Any, c: Case, key: string) => `${(d.controls as Record<string, { label: string }>)[key].label}: ${optionText(c, key)}`;
const said = (d: Any, c: Case, keys: readonly string[]) => keys.map((k) => label(d, c, k)).join(', ');

/** Cases one after the other with the same words, types and values that go in stand in one table, with a column for each. */
function together(cases: readonly Case[]): Case[][] {
  const given = (c: Case) => JSON.stringify([c.says, c.dt, c.in, c.out, c.rows.map((r) => r.split('|')[0])]);
  return cases.reduce<Case[][]>((all, c) => { const last = all.at(-1); if (last && given(last[0]) === given(c)) last.push(c); else all.push([c]); return all; }, []);
}

function caseTable(d: Any, group: readonly Case[]): string[] {
  const [c] = group;
  const keys = [...new Set(group.flatMap(keysOf))];
  const differ = group.length > 1 ? keys.filter((k) => new Set(group.map((x) => (keysOf(x).includes(k) ? optionText(x, k) : ''))).size > 1) : [];
  // The number of ports and the type are seen in the head of the table.
  const all = keys.filter((k) => !differ.includes(k) && k !== 'inputs' && k !== 'type' && keysOf(c).includes(k));
  const notes = [...(all.length ? [said(d, c, all)] : []), ...(c.dt && d.time ? [`One step is ${c.dt} s`] : [])];
  const fed = c.in.map((t, i) => `${d.portNames?.[i] ?? `port ${i + 1}`}: ${t}`);
  const gives = group.length > 1 ? group.map((x) => said(d, x, differ.filter((k) => keysOf(x).includes(k)))) : [`gives: ${c.out}`];
  const steps = d.memory !== undefined;
  const rows = c.rows.map((r, i) => [...(steps ? [String(i + 1)] : []), ...r.split('|')[0].trim().split(/\s+/).filter(Boolean), ...group.map((x) => x.rows[i].split('|')[1].trim())]);
  return [`**${c.says}.**${notes.length ? ` ${notes.join('. ')}.` : ''}`, '', ...table([...(steps ? ['Step'] : []), ...fed, ...gives], rows), ''];
}

const entry = (d: Any): string[] => [
  `### ${headingOf(d)}`, '',
  d.help.text, '',
  ...(d.help.formula ? [`Formula: ${d.help.formula}`, ''] : []),
  ...(d.help.limits ? [`**Limits.** ${d.help.limits}`, ''] : []),
  ...together(d.cases).flatMap((g) => caseTable(d, g)),
];

const PARTS: Record<string, () => string[]> = { 'list of elements': () => [...list(), ''], 'entries of the elements': () => LIST.flatMap(entry) };

/** The page with its two parts as the definitions say now. The text around them stays. */
export function withElements(page: string): string {
  return Object.entries(PARTS).reduce((text, [name, lines]) => {
    const from = `<!-- ${name}: written by node scripts/writeLogicPage.mjs -->\n`, to = `<!-- end: ${name} -->`;
    const [a, b] = [text.indexOf(from), text.indexOf(to)];
    if (a < 0 || b < a) throw new Error(`The marks for the ${name} are missing in the page.`);
    return `${text.slice(0, a)}${from}\n${lines().join('\n')}\n${text.slice(b)}`;
  }, page);
}
