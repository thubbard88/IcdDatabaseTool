// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from '../package.json';

/** The guides for agents, CLAUDE.md and .claude/skills, name files and commands. A guide that leads nowhere is worse than none. */

const ROOT = join(import.meta.dirname, '..');
const SKILLS = '.claude/skills';
const skills = readdirSync(join(ROOT, SKILLS));
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const GUIDES = ['CLAUDE.md', ...skills.map((s) => `${SKILLS}/${s}/SKILL.md`)];

describe.each(GUIDES)('%s', (file) => {
  const text = read(file);
  it('names only files and folders that are there', () => {
    const paths = [...text.matchAll(/(?<![\w/.])(?:src|test|docs|scripts)\/[\w./-]*[\w-]/g)].map((m) => ({ path: m[0], next: text[m.index + m[0].length] }));
    // Not one with a pattern in it: "test/format*.test.ts", "components/<subject>/".
    const plain = paths.filter(({ path, next }) => next !== '*' && !text.includes(`${path}/<`)).map((x) => x.path);
    expect(plain.filter((p) => !existsSync(join(ROOT, p)))).toEqual([]);
  });
  it('names only commands that are there', () => {
    const named = [...text.matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1]);
    expect(named.filter((n) => !(n in manifest.scripts))).toEqual([]);
  });
});

it('each skill has the name of its folder, says when to use it, and is in the table of CLAUDE.md', () => {
  const table = read('CLAUDE.md');
  for (const s of skills) {
    const head = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(read(`${SKILLS}/${s}/SKILL.md`));
    expect(head?.[1], s).toBe(s);
    expect(head![2].length, s).toBeGreaterThan(80);
    expect(table).toContain(`\`${s}\``);
  }
});
