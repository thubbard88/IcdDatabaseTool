import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseAst } from 'vite';
import { describe, expect, it } from 'vitest';

/** The how-to pages in docs/help name what is in the program, and link to what is there. */

type Node = { type?: string; value?: unknown } | null;

const DIR = 'docs/help';
const PAGES = ['start.md', 'describe-an-lru.md', 'install-and-connect.md', 'subscribe.md', 'software-endpoints.md', 'check.md', 'commit-and-release.md', 'upgrade.md'];
const read = (page: string) => readFileSync(path.join(DIR, page), 'utf8');

/** A button that the program puts together, for example with a number or a name in it: the fixed texts that it is made of. */
const PUT_TOGETHER: Record<string, string[]> = {
  'Save word': ['Save', 'word'],
  'Save 2 signals': ['Save', 'signal'],
  'Change all 2': ['Change all'],
  'Apply 3 variables': ['Apply', 'variable'],
  'Apply 2 variables': ['Apply', 'variable'],
  '+ Integration bench': ['+', 'Integration bench'],
  'Upgrade 1 LRU': ['Upgrade', 'LRU'],
  'Release 1.1': ['Release'],
  'Open in Installed LRUs': ['Open in', 'Installed LRUs'],
  'Back to PFD-1': ['Back to'],
  'Back to Checks': ['Back to', 'Checks'],
  'Back to End to end': ['Back to', 'End to end'],
  'Change how PFD-1 reads': ['Change how', 'reads'],
};
/** The command comes with the part of #384 that puts the sample in the package. When it is there, take this line and its test out. */
const NOT_YET = ['ICD Workbench: Open the Sample Aircraft…'];

/** What the program can show: its strings, the text in its JSX and the fixed parts of its templates. Comments do not count. */
function textsOfTheProgram(): Set<string> {
  const texts = new Set<string>();
  const add = (text: string) => texts.add(text.replace(/\s+/g, ' ').trim());
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
  for (const file of files) {
    JSON.stringify(parseAst(readFileSync(path.join('src', file), 'utf8'), { lang: file.endsWith('x') ? 'tsx' : 'ts' }), (_key, node: Node) => {
      if (node?.type === 'Literal' && typeof node.value === 'string') add(node.value);
      if (node?.type === 'JSXText') add(node.value as string);
      if (node?.type === 'TemplateElement') add((node.value as { cooked: string }).cooked);
      return typeof node === 'bigint' ? String(node) : node;
    });
  }
  const { commands } = (JSON.parse(readFileSync('package.json', 'utf8')) as { contributes: { commands: { title: string }[] } }).contributes;
  for (const { title } of commands) add(title);
  return texts;
}

/** Words in bold that are no name on a screen: the terms a page explains, and the problems under "If it does not work". */
const TERMS = ['description', 'installed LRU', 'subscribe', 'software endpoint', 'configuration', 'baseline'];
const isProse = (bold: string) => /[.,:?]"?$/.test(bold) || TERMS.includes(bold);
const boldOf = (page: string) => [...read(page).matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1]).filter((b) => !isProse(b));
const wordsOf = (text: string) => text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').split(/\s+/).filter((w) => /\w/.test(w)).length;

describe('the help pages', () => {
  it('are the eight that the program links to', () => {
    expect(readdirSync(DIR).filter((f) => f.endsWith('.md')).sort()).toEqual([...PAGES].sort());
  });

  it('name only buttons, tabs, fields and screens that are in the program', () => {
    const texts = textsOfTheProgram();
    const missing = PAGES.flatMap((page) => boldOf(page).filter((b) => !(PUT_TOGETHER[b] ?? [b]).every((t) => texts.has(t)) && !NOT_YET.includes(b)).map((b) => `${page}: ${b}`));
    expect(missing).toEqual([]);
  });

  it('has no exception that is not needed', () => {
    const all = new Set(PAGES.flatMap(boldOf));
    expect(Object.keys(PUT_TOGETHER).filter((b) => !all.has(b))).toEqual([]);
    const texts = textsOfTheProgram();
    expect(NOT_YET.filter((b) => texts.has(b)), 'it is in the program now: take it out of NOT_YET').toEqual([]);
  });

  it.each([...PAGES.map((p) => `${DIR}/${p}`), 'README.md'])('%s links only to files that are there', (file) => {
    const links = [...readFileSync(file, 'utf8').matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]).filter((l) => !/^(https?:|#|mailto:)/.test(l));
    expect(links.filter((l) => !existsSync(path.join(path.dirname(file), l.split('#')[0])))).toEqual([]);
  });

  it('show every picture that is there, with words for who cannot see it', () => {
    const shown = PAGES.flatMap((page) => [...read(page).matchAll(/!\[([^\]]*)\]\(pictures\/([^)]+)\)/g)]);
    for (const [, alt, file] of shown) expect(alt.length, file).toBeGreaterThan(25);
    expect(shown.map((m) => m[2]).sort()).toEqual(readdirSync(`${DIR}/pictures`).sort());
    for (const [, , file] of shown) expect(statSync(`${DIR}/pictures/${file}`).size, file).toBeLessThan(150_000);
  });

  it.each(PAGES)('%s is short, says what to do when it fails, and names no path of a computer', (page) => {
    const text = read(page);
    expect(wordsOf(text)).toBeGreaterThanOrEqual(300);
    expect(wordsOf(text)).toBeLessThanOrEqual(600);
    expect(text).toContain('## If it does not work');
    expect(text).toMatch(/(Next page:|Back to) \[/);
    expect(text).not.toMatch(/\/Users\/|\/home\/|\/private\/|\/tmp\/|[A-Z]:\\/);
    expect(text).not.toMatch(/—|#\d/);
  });
});
