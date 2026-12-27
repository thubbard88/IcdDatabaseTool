import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ACCOUNT, RECORDED, RIGHTS } from '../src/core/governed';

/** docs/approvals.md says who may approve and release. It names what the program names, and tests that are there. */

const read = (file: string) => readFileSync(file, 'utf8');
const page = read('docs/approvals.md');
const section = (title: string) => page.split(`\n## ${title}\n`)[1].split('\n## ')[0];
const firstCells = (text: string) => [...text.matchAll(/^\| ([^|]+?) \|/gm)].map((m) => m[1]).slice(1).filter((c) => !c.startsWith('-'));

describe('the page about approvals and releases', () => {
  it('lists the rights of a governed project by their names on screen', () => {
    expect(firstCells(section('Rights in a governed project'))).toEqual(Object.values(RIGHTS).map((r) => r.label));
  });

  it('quotes the marks beside names as the screens show them', () => {
    for (const mark of [ACCOUNT, RECORDED]) expect(page).toContain(`"${mark}"`);
  });

  it('names only tests that are there', () => {
    const named = [...section('State of the parts').matchAll(/`([\w/]+\.test\.tsx?)`/g)].map((m) => m[1]);
    expect(named.length).toBeGreaterThan(5);
    expect(named.filter((f) => !existsSync(`test/${f}`))).toEqual([]);
  });

  it.each(['README.md', 'docs/database.md', 'docs/git.md', 'docs/help/commit-and-release.md', 'docs/design/governed-projects.md'])('is where %s sends the reader', (file) => {
    expect(read(file)).toMatch(/\]\((\.\.\/|docs\/)?approvals\.md[)#]/);
  });
});
