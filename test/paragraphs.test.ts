// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { parseSync } from 'vite';

/* Review point 34: a paragraph holds words only. A browser refuses a fieldset or a box inside one, and says so in the console. */

const ROOT = join(import.meta.dirname, '..', 'src', 'webview');
/** These draw a fieldset or a div. */
const BOXES = new Set(['Editing', 'MayEdit', 'Releasing', 'UntilChecked', 'fieldset', 'div']);
/** Still to be changed. */
const LATER = new Set(['components/supplier/SupplierReview.tsx']);
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? files(join(dir, x.name)) : x.name.endsWith('.tsx') && !x.name.startsWith('zz') ? [join(dir, x.name)] : []));

it('has no box inside a paragraph', () => {
  const found: string[] = [];
  for (const file of files(ROOT)) {
    const name = relative(ROOT, file).replaceAll('\\', '/');
    if (LATER.has(name)) continue;
    const src = readFileSync(file, 'utf8');
    const visit = (n: unknown, inParagraph: boolean): void => {
      if (Array.isArray(n)) return n.forEach((x) => visit(x, inParagraph));
      if (!n || typeof n !== 'object') return;
      const node = n as { type?: string; start: number; openingElement?: { name: { name?: string } } };
      const tag = node.type === 'JSXElement' ? node.openingElement?.name.name : undefined;
      if (inParagraph && tag && BOXES.has(tag)) found.push(`${name}:${src.slice(0, node.start).split('\n').length} <${tag}>`);
      Object.values(n).forEach((x) => visit(x, inParagraph || tag === 'p'));
    };
    visit(parseSync(file, src).program, false);
  }
  expect(found).toEqual([]);
});
