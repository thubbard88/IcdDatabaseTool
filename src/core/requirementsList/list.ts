/**
 * One list of requirements from the texts of several files, with the rules of the
 * user. A reader of another format is added to READERS, by the end of the file
 * name. It gets one text and gives what it found and what it did not understand.
 */
import { readCsv } from './csv';
import { readSdoc } from './sdoc';
import type { Found, Item, Level, LevelRule, ListedRequirement, Problem } from './types';

/** `requirementBlocks`: see Rules. Only a format with named blocks looks at it. */
type Reader = (text: string, file: string, requirementBlocks: readonly string[]) => Found;
const READERS = new Map<string, Reader>([['sdoc', readSdoc], ['csv', readCsv]]);

export interface SourceFile {
  /** Relative path with /. The level rule by file looks at it. */
  file: string;
  text: string;
}

export interface Rules {
  level: LevelRule;
  /** A requirement with one of these statuses is retired. Upper and lower case do not matter. */
  retired: readonly string[];
  /** StrictDoc blocks that count as requirements beside REQUIREMENT, such as LOW_LEVEL. Without [ ]. */
  requirementBlocks?: readonly string[];
}

export interface RequirementList {
  requirements: ListedRequirement[];
  /** How many requirements were left out because they are retired. */
  retired: number;
  problems: Problem[];
}

// A / at the end of a folder does not count, or it would decide between two equal entries.
const plain = (rule: LevelRule, entry: string) => (rule.by === 'id' ? entry : entry.replace(/\/+$/, ''));
/** Whether an entry of the level rule, without a / at its end, fits the ID or the file of a requirement. An empty one fits nothing. */
const fits = (rule: LevelRule, entry: string, id: string, file: string) => entry !== '' && (rule.by === 'id' ? id.startsWith(entry) : file === entry || file.startsWith(`${entry}/`));

/** The entries of the level rule that fit no requirement of this list, each once. */
export function idleEntries(rule: LevelRule, requirements: readonly { id: string; file: string }[]): string[] {
  return [...new Set([...rule.high, ...rule.low])].filter((entry) => !requirements.some((r) => fits(rule, plain(rule, entry), r.id, r.file)));
}

function levelsOf(rule: LevelRule, id: string, file: string): Level[] {
  const longest = (level: Level) => Math.max(0, ...rule[level].map((e) => plain(rule, e)).filter((e) => fits(rule, e, id, file)).map((e) => e.length));
  const most = Math.max(longest('high'), longest('low'));
  // An empty entry fits nothing.
  return most === 0 ? [] : (['high', 'low'] as const).filter((level) => longest(level) === most);
}

export function readRequirements(files: readonly SourceFile[], rules: Rules): RequirementList {
  const problems: Problem[] = [];
  const all: (Item & { file: string })[] = [];
  for (const { file, text } of files) {
    const reader = READERS.get(file.slice(file.lastIndexOf('.') + 1).toLowerCase());
    if (!reader) { problems.push({ file, line: 1, text: 'This kind of file is not known. It is not read.' }); continue; }
    const found = reader(text, file, rules.requirementBlocks ?? []);
    // One by one: a call with very many arguments throws.
    for (const p of found.problems) problems.push(p);
    for (const item of found.items) all.push({ ...item, file });
  }

  // The same ID twice stays twice in the list: nothing is merged or chosen.
  const byId = new Map<string, (Item & { file: string })[]>();
  for (const item of all) {
    const same = byId.get(item.id);
    if (same) {
      problems.push({ file: item.file, line: item.line, text: `The ID ${item.id} is also in ${same[0].file}, line ${same[0].line}.` });
      same.push(item);
    } else byId.set(item.id, [item]);
  }

  // A child relation says the same as a parent relation in the child.
  const named = new Map<Item, string[]>();
  for (const item of all) {
    for (const child of item.children) {
      const found = byId.get(child);
      if (!found) problems.push({ file: item.file, line: item.line, text: `${item.id} names the child ${child}, which is in no file that was read.` });
      for (const c of found ?? []) named.set(c, [...(named.get(c) ?? []), item.id]);
    }
  }

  const retiredWords = new Set(rules.retired.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const requirements: ListedRequirement[] = [];
  /** Parents that are in no file, by file and parent: many requirements can name the same one. */
  const absent = new Map<string, { problem: Problem; text: string; others: number }>();
  for (const item of all) {
    if (retiredWords.has(item.status.toLowerCase())) continue;
    const say = (text: string) => { problems.push({ file: item.file, line: item.line, text }); };
    const byRule = levelsOf(rules.level, item.id, item.file);
    const levels = item.levels.length ? item.levels : byRule;
    if (byRule.length && levels.join() !== byRule.join()) {
      say(`The level of ${item.id} is ${levels.join(' and ')} in the file, and ${byRule.join(' and ')} by the rule. The file counts.`);
    }
    const parents = [...new Set([...item.parents, ...(named.get(item) ?? [])])];
    for (const parent of parents) {
      if (byId.has(parent)) continue;
      const space = /\s/.test(parent) ? ' It has a space in it. Is it more than one parent? Then write them apart, in a CSV file with ; between them.' : '';
      const key = JSON.stringify([item.file, parent]);
      const before = absent.get(key);
      if (before) before.problem.text = `${before.text} Others in this file that name it: ${++before.others}.`;
      else {
        const problem = { file: item.file, line: item.line, text: `${item.id} names the parent ${parent}, which is in no file that was read.${space}` };
        absent.set(key, { problem, text: problem.text, others: 0 });
        problems.push(problem);
      }
    }
    requirements.push({ id: item.id, title: item.title, levels, parents, status: item.status, file: item.file });
  }
  return { requirements, retired: all.length - requirements.length, problems };
}
