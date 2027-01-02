/**
 * One list of requirements from the texts of several files, with the rules of the
 * user. A reader of another format is added to READERS, by the end of the file
 * name. It gets one text and gives what it found and what it did not understand.
 */
import { readCsv } from './csv';
import { readSdoc } from './sdoc';
import type { Found, Item, Level, LevelRule, ListedRequirement, Problem } from './types';

const READERS = new Map<string, (text: string, file: string) => Found>([['sdoc', readSdoc], ['csv', readCsv]]);

export interface SourceFile {
  /** Relative path with /. The level rule by file looks at it. */
  file: string;
  text: string;
}

export interface Rules {
  level: LevelRule;
  /** A requirement with one of these statuses is retired. Upper and lower case do not matter. */
  retired: readonly string[];
}

export interface RequirementList {
  requirements: ListedRequirement[];
  /** How many requirements were left out because they are retired. */
  retired: number;
  problems: Problem[];
}

function levelOf(rule: LevelRule, id: string, file: string): Level | undefined {
  const fits = (entry: string) => (rule.by === 'id' ? id.startsWith(entry) : file === entry || file.startsWith(`${entry}/`));
  // A / at the end of a folder does not count, or it would decide between two equal entries.
  const plain = (entry: string) => (rule.by === 'id' ? entry : entry.replace(/\/+$/, ''));
  const longest = (entries: readonly string[]) => Math.max(0, ...entries.map(plain).filter(fits).map((e) => e.length));
  const high = longest(rule.high);
  const low = longest(rule.low);
  return high === low ? undefined : high > low ? 'high' : 'low';
}

export function readRequirements(files: readonly SourceFile[], rules: Rules): RequirementList {
  const problems: Problem[] = [];
  const all: (Item & { file: string })[] = [];
  for (const { file, text } of files) {
    const reader = READERS.get(file.slice(file.lastIndexOf('.') + 1).toLowerCase());
    if (!reader) { problems.push({ file, line: 1, text: 'This kind of file is not known. It is not read.' }); continue; }
    const found = reader(text, file);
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
  for (const item of all) {
    if (retiredWords.has(item.status.toLowerCase())) continue;
    const level = item.level ?? levelOf(rules.level, item.id, item.file);
    requirements.push({
      id: item.id, title: item.title, ...(level ? { level } : {}),
      parents: [...new Set([...item.parents, ...(named.get(item) ?? [])])], status: item.status, file: item.file,
    });
  }
  return { requirements, retired: all.length - requirements.length, problems };
}
