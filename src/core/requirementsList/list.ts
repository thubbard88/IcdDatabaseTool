/**
 * One list of requirements from the texts of several files, with the rules of the
 * user. A reader of another format is added to READERS, by the end of the file
 * name. It gets one text and gives what it found and what it did not understand.
 */
import { readCsv } from './csv';
import { readSdoc } from './sdoc';
import { LISTED, Problems, type Found, type Item, type Level, type LevelRule, type ListedRequirement, type Problem } from './types';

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
  /** A file, or a part of the requirements, was left out. `problems` says which. */
  cut?: true;
}

/** More requirements than this are not read. No project has so many, but a file that is no list can. */
const MOST = 200_000;

// A / at the end of a folder does not count, or it would decide between two equal entries.
function plain(rule: LevelRule, entry: string): string {
  let end = entry.length;
  // Not with a pattern: one goes through a long run of / again and again.
  if (rule.by === 'file') while (entry[end - 1] === '/') end -= 1;
  return entry.slice(0, end);
}
/**
 * Gives the entries, without a / at the end, that fit an ID or a file, the longest first. An empty one fits nothing. They are
 * looked up by their length: to hold every entry against every requirement takes very long when there are many of both.
 */
function fitting(rule: LevelRule, entries: readonly string[]): (id: string, file: string) => string[] {
  const known = new Set(entries.map((e) => plain(rule, e)).filter(Boolean));
  const lengths = [...new Set([...known].map((e) => e.length))].sort((a, b) => b - a);
  return (id, file) => {
    const of = rule.by === 'id' ? id : file;
    return lengths.filter((n) => (rule.by === 'id' ? n <= of.length : n === of.length || of[n] === '/') && known.has(of.slice(0, n))).map((n) => of.slice(0, n));
  };
}

/** The entries of the level rule that fit no requirement of this list, each once. */
export function idleEntries(rule: LevelRule, requirements: readonly { id: string; file: string }[]): string[] {
  const entries = [...new Set([...rule.high, ...rule.low])];
  const fits = fitting(rule, entries);
  const used = new Set<string>();
  for (const r of requirements) for (const e of fits(r.id, r.file)) used.add(e);
  return entries.filter((entry) => !used.has(plain(rule, entry)));
}

function levelsBy(rule: LevelRule): (id: string, file: string) => Level[] {
  const [high, low] = [fitting(rule, rule.high), fitting(rule, rule.low)];
  return (id, file) => {
    const longest = { high: high(id, file)[0]?.length ?? 0, low: low(id, file)[0]?.length ?? 0 };
    const most = Math.max(longest.high, longest.low);
    return most === 0 ? [] : (['high', 'low'] as const).filter((level) => longest[level] === most);
  };
}

export function readRequirements(files: readonly SourceFile[], rules: Rules, most = MOST): RequirementList {
  const problems = new Problems(LISTED.all);
  let cut = false;
  const all: (Item & { file: string })[] = [];
  for (const { file, text } of files) {
    const reader = READERS.get(file.slice(file.lastIndexOf('.') + 1).toLowerCase());
    if (!reader) { problems.add({ file, line: 1, text: 'This kind of file is not known. It is not read.' }); continue; }
    let found: Found;
    try {
      found = reader(text, file, rules.requirementBlocks ?? []);
    } catch (e) {
      // A reader never should. If one does, the other files still count, and nobody takes this one for read.
      problems.add({ file, line: 0, text: `This file could not be read: ${(e as Error).message}` });
      cut = true;
      continue;
    }
    for (const p of found.problems) problems.add(p);
    const over = found.items.length > most - all.length;
    // One by one: a call with very many arguments throws.
    for (const item of found.items.slice(0, most - all.length)) all.push({ ...item, file });
    if (over) {
      problems.add({ file, line: 0, text: `There are more than ${most} requirements. Those after that are not read, from here on.` });
      cut = true;
      break;
    }
  }

  // The same ID twice stays twice in the list: nothing is merged or chosen.
  const byId = new Map<string, (Item & { file: string })[]>();
  for (const item of all) {
    const same = byId.get(item.id);
    if (same) {
      problems.add({ file: item.file, line: item.line, text: `The ID ${item.id} is also in ${same[0].file}, line ${same[0].line}.` });
      same.push(item);
    } else byId.set(item.id, [item]);
  }

  const retiredWords = new Set(rules.retired.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const gone = (item: Item) => retiredWords.has(item.status.toLowerCase());
  // A child relation says the same as a parent relation in the child. Where the ID is there several times, which is
  // reported, the first that is not retired gets it: each of them would be a list for each of them.
  const first = new Map<string, Item>();
  for (const item of all) if (!gone(item) && !first.has(item.id)) first.set(item.id, item);
  const named = new Map<Item, string[]>();
  for (const item of all) {
    for (const child of item.children) {
      if (!byId.has(child)) problems.add({ file: item.file, line: item.line, text: `${item.id} names the child ${child}, which is in no file that was read.` });
      const it = first.get(child);
      const had = it && named.get(it);
      if (had) had.push(item.id);
      else if (it) named.set(it, [item.id]);
    }
  }

  const levelsOf = levelsBy(rules.level);
  const requirements: ListedRequirement[] = [];
  /** Parents that are in no file, by file and parent: many requirements can name the same one. */
  const absent = new Map<string, { problem: Problem; text: string; others: number }>();
  for (const item of all) {
    if (gone(item)) continue;
    const say = (text: string) => { problems.add({ file: item.file, line: item.line, text }); };
    const byRule = levelsOf(item.id, item.file);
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
        problems.add(problem);
      }
    }
    requirements.push({ id: item.id, title: item.title, levels, parents, status: item.status, file: item.file });
  }
  return { requirements, retired: all.length - requirements.length, problems: problems.all(), ...(cut && { cut }) };
}
