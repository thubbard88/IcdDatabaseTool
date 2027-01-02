import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseAst } from 'vite';
import { describe, expect, it } from 'vitest';

/** Where "target" means something else: MATLAB's target, a link inside an Excel file, SQL. */
const OTHER = ['core/simulink/', 'core/sheets/xlsx.ts', 'storage/postgresProtection.ts', 'storage/protection/', 'storage/postgresShapes1.ts', 'storage/postgresShapes2.ts', 'storage/postgresShapes4.ts'];
/** Names that files and commands have, which a text may say. */
const NAMES = /--target|\(target\)|\(column target\)|\btarget column\b|\bcolumns? target\b/g;

interface Node { type: string; value?: unknown; callee?: { name?: string }; arguments?: Node[] }

/** The texts of a source file that a user may read: prose, a label of one word, and a word that is counted. */
function texts(file: string): string[] {
  const out: string[] = [];
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== 'object') return;
    const n = x as Node;
    const said = n.type === 'TemplateElement' ? (n.value as { cooked?: string }).cooked : n.type === 'Literal' || n.type === 'JSXText' ? n.value : undefined;
    if (typeof said === 'string' && (/\s/.test(said.trim()) || /^\s|\s$/.test(said) || /^Targets?$/.test(said.trim()))) out.push(said);
    if (n.type === 'CallExpression' && n.callee?.name === 'plural') out.push(...(n.arguments ?? []).flatMap((a) => (typeof a.value === 'string' ? [a.value] : [])));
    Object.values(n).forEach(walk);
  };
  walk(parseAst(readFileSync(file, 'utf8'), { lang: file.endsWith('x') ? 'tsx' : 'ts' }));
  return out;
}

describe('the word for a software endpoint (#373)', () => {
  it('is in no text that a user reads as "target"', () => {
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => /\.tsx?$/.test(f) && !OTHER.some((o) => f.startsWith(o)));
    expect(files.length).toBeGreaterThan(200);
    const found = files.flatMap((f) => texts(join('src', f)).filter((t) => /\btargets?\b/i.test(t.replace(NAMES, ''))).map((t) => `${f}: ${t.trim()}`));
    expect(found).toEqual([]);
  });
});
