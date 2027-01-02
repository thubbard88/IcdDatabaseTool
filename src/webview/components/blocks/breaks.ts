import { blockRules } from '../../../core/checks/blocks';
import { chartRules } from '../../../core/checks/charts';
import { logicRules } from '../../../core/checks/logic';
import { blocksOf } from '../../../core/blocks/find';
import type { BlockType, Project } from '../../../core/model/types';

/** What the checks say of blocks, charts and logic diagrams, as sentences. */
const said = (p: Project): string[] => [...blockRules, ...chartRules, ...logicRules]
  .flatMap((rule) => (rule.applies?.({ p }) === false ? [] : rule.check({ p } as Parameters<typeof rule.check>[0]).findings ?? []))
  .map((f) => f.text);

/** A sentence of before, with the names that the types and their values have now. A new name alone breaks nothing. */
function renamed(before: Project, after: Project): (text: string) => string {
  const names = new Map<string, string>();
  for (const t of before.blockTypes ?? []) {
    const now = after.blockTypes?.find((x) => x.id === t.id);
    if (now && now.name !== t.name) names.set(t.name, now.name);
    for (const v of t.values ?? []) { const is = now?.values?.find((x) => x.id === v.id); if (is && is.name !== v.name) names.set(v.name, is.name); }
  }
  return (text) => (names.size ? text.replace(/\w+/g, (word) => names.get(word) ?? word) : text);
}

/** What is wrong after a change and was not before it. */
export function newlyWrong(before: Project, after: Project): string[] {
  const now = renamed(before, after);
  const had = new Set(said(before).flatMap((text) => [text, now(text)]));
  return [...new Set(said(after).filter((text) => !had.has(text)))];
}

const zero = (t: BlockType | undefined) => t?.values?.find((v) => v.number === '0');
/**
 * Where a first value is not set, it is the value with the number 0. Another value with that number changes what the program
 * begins with, and no check sees that.
 */
export function beginsOtherwise(before: Project, after: Project, typeId: string): string[] {
  const of = (p: Project) => p.blockTypes?.find((t) => t.id === typeId);
  const [was, is] = [zero(of(before)), zero(of(after))];
  if (!is || was?.id === is.id) return [];
  const places = [
    ...blocksOf(after).flatMap((b) => [
      ...b.ports.filter((x) => x.type?.base === typeId && x.initial === undefined && (x.direction === 'out' ? b.kind !== 'parent' && x.passesOn === undefined : b.parent === undefined || (x.optional && x.from === undefined))).map((x) => `port ${b.name}.${x.name}`),
      ...(b.logic?.elements.some((e) => e.type?.base === typeId && e.start === undefined && e.value === undefined) ? [`an element of ${b.name}`] : []),
    ]),
    ...(after.blockTypes ?? []).flatMap((t) => (t.members ?? []).filter((m) => m.type.base === typeId && m.initial === undefined).map((m) => `member ${t.name}.${m.name}`)),
  ];
  return places.map((place) => `No first value is set for ${place}, so it begins with ${is.name} now${was ? `, and not with ${was.name}` : ''}.`);
}
