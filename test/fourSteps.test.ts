import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FIRST_ACTION, STEPS } from '../src/webview/lib/steps';

/** The program and its documents give the same advice (issue 323). */
describe('the four steps in the documents', () => {
  const readme = readFileSync('README.md', 'utf8');

  it('are in the README under the names of the screens, in order', () => {
    const section = readme.slice(readme.indexOf('### The four steps')).split('\n### ')[0];
    expect([...section.matchAll(/^\d\. \*\*(.+?)\.\*\*/gm)].map((m) => m[1])).toEqual(Object.values(STEPS));
    expect(section).toContain(`**${FIRST_ACTION}**`);
  });

  it('use no screen name that is gone', () => {
    for (const file of ['README.md', 'docs/redundant-lrus.md', 'docs/dbc.md', 'docs/spreadsheet.md']) {
      const text = readFileSync(file, 'utf8');
      // The side bar still has a heading Interfaces, so only a screen or a list of a screen is looked for.
      expect(text, file).not.toMatch(/(under|in the list under) \*\*(Interfaces|LRU types)\*\*|\b(on|the) (Buses|Connectors|Devices|LRUs|Software) screen|on \*\*(Connectors|Buses|Software)\*\*|\*\*Import DBC\*\* on Buses/);
    }
  });
});
