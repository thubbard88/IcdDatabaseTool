import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseAst } from 'vite';
import { describe, expect, it } from 'vitest';

/** The how-to pages in docs/help name what is in the program, and link to what is there. */

type Node = { type?: string; value?: unknown } | null;

const DIR = 'docs/help';
const PAGES = ['start.md', 'describe-an-lru.md', 'install-and-connect.md', 'subscribe.md', 'software-endpoints.md', 'software-blocks.md', 'draw-blocks.md', 'block-rates.md', 'block-code.md', 'state-machine.md', 'logic-block.md', 'block-tests.md', 'block-conflicts.md', 'check.md', 'commit-and-release.md', 'upgrade.md'];
const read = (page: string) => readFileSync(path.join(DIR, page), 'utf8');

/** A button that the program puts together, for example with a number or a name in it: the fixed texts that it is made of. */
const PUT_TOGETHER: Record<string, string[]> = {
  'Apply 2 signals': ['Apply', 'signal'],
  'Change all 2': ['Change all'],
  'Apply 3 variables': ['Apply', 'variable'],
  'Apply 2 variables': ['Apply', 'variable'],
  '+ Integration bench': ['+', 'Integration bench'],
  'Upgrade 1 LRU': ['Upgrade', 'LRU'],
  'Release baseline 1.1': ['Release baseline'],
  'Release revision 1.1': ['Release revision'],
  'Upgrade LRUs to 1.1': ['Upgrade LRUs to'],
  'Upgrade LRUs to 1.2': ['Upgrade LRUs to'],
  'Back to PFD-1 › Receives': ['Back to', 'Receives'],
  'Back to Checks': ['Back to', 'Checks'],
  'Back to End to end': ['Back to', 'End to end'],
  'Change how PFD-1 reads': ['Change how', 'reads'],
};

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
const TERMS = ['description', 'installed LRU', 'subscribe', 'software endpoint', 'configuration', 'baseline', 'block', 'states', 'transitions', 'low-level requirement', 'high-level requirement', 'stale'];
const isProse = (bold: string) => /[.,:?]"?$/.test(bold) || TERMS.includes(bold);
const boldOf = (page: string) => [...read(page).matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1]).filter((b) => !isProse(b));
const wordsOf = (text: string) => text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').split(/\s+/).filter((w) => /\w/.test(w)).length;

describe('the help pages', () => {
  it('are the sixteen that the program links to', () => {
    expect(readdirSync(DIR).filter((f) => f.endsWith('.md')).sort()).toEqual([...PAGES].sort());
  });

  it('name only buttons, tabs, fields and screens that are in the program', () => {
    const texts = textsOfTheProgram();
    const missing = PAGES.flatMap((page) => boldOf(page).filter((b) => !(PUT_TOGETHER[b] ?? [b]).every((t) => texts.has(t))).map((b) => `${page}: ${b}`));
    expect(missing).toEqual([]);
  });

  it('has no exception that is not needed', () => {
    const all = new Set(PAGES.flatMap(boldOf));
    expect(Object.keys(PUT_TOGETHER).filter((b) => !all.has(b))).toEqual([]);
  });

  const REFERENCE = readdirSync('docs').filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`);
  const linksOf = (file: string) => [...readFileSync(file, 'utf8').matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]).filter((l) => !/^(https?:|#|mailto:)/.test(l));
  const fileOf = (from: string, link: string) => path.posix.join(path.posix.dirname(from), link.split('#')[0]);

  it.each([...PAGES.map((p) => `${DIR}/${p}`), ...REFERENCE])('%s links only to files that are in the package', (file) => {
    // As in .vscodeignore. What is in the repository only gets a full link.
    const ships = (f: string) => /^(docs\/[^/]+\.md|docs\/help\/.+|samples\/puffin-p212\/.+|README\.md|CHANGELOG\.md|LICENSE)$/.test(f) && existsSync(f);
    expect(linksOf(file).filter((l) => !ships(fileOf(file, l)))).toEqual([]);
  });

  it('README.md links only to files that are there', () => {
    expect(linksOf('README.md').filter((l) => !existsSync(fileOf('README.md', l)))).toEqual([]);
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
