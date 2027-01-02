// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';
import { CIRCLES } from './importCycles';

/* Issue #387: which folder may import which. docs/design/architecture.md says why. */

interface Import { from: string; to: string; typeOnly: boolean }

/** What a folder of src/ may import beside itself: other folders, and packages by the start of their name. */
const MAY: Record<string, string[]> = {
  core: [],
  storage: ['core', 'node:', 'pg/'],
  cli: ['core', 'storage', 'node:'],
  checker: ['core', 'storage', 'node:'],
  extension: ['core', 'storage', 'node:', 'vscode'],
  webview: ['core', 'react', 'react-dom', 'katex', '@fontsource/'],
};

/** Imports of today that go past the rule. The list may only get shorter. */
const EXCEPTIONS: [from: string, to: string, why: string][] = [
  ['core/released.ts', 'package.json', 'The version of the program, which a baseline keeps.'],
  ['cli/run.ts', 'package.json', 'The version of the program, for --version.'],
  ['checker/run.ts', 'package.json', 'The version of the program, which its report names.'],
  ['cli/assess.ts', 'extension/explorerFindings.ts', 'The records that a finding is about. It needs nothing of VS Code, and can go to the core.'],
  ['extension/extension.ts', 'webview/lib/help.ts', 'The names of the help pages.'],
  ['extension/lastPlace.ts', 'webview/lib/screens.ts', 'The screens and their groups, for the page that was open last.'],
  ['extension/sidebarTree.ts', 'webview/lib/screens.ts', 'The screens and their groups, for the sidebar.'],
  ['webview/App.tsx', 'storage/messages.ts', 'What the page and its host say to each other: types only.'],
  ['webview/model/cutOff.ts', 'storage/messages.ts', 'What the page and its host say to each other: types only.'],
  ['webview/model/handOver.ts', 'storage/messages.ts', 'What the page and its host say to each other: types only.'],
  ['webview/model/host.ts', 'storage/messages.ts', 'What the page and its host say to each other: types only.'],
  ['webview/model/store.tsx', 'storage/messages.ts', 'What the page and its host say to each other: types only.'],
];

/** Every import of a source: static, of types only, dynamic, inside a type, `import x = require()`, and what is passed on by an export. */
function importsIn(name: string, code: string): { spec: string; typeOnly: boolean }[] {
  const { program, errors } = parseSync(name, code);
  if (errors.length) throw new Error(`${name}: ${errors[0].message}`);
  const found: { spec: string; typeOnly: boolean }[] = [];
  const visit = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(visit); return; }
    if (typeof x !== 'object' || x === null) return;
    const n = x as Record<string, any>;
    const source = ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression', 'TSImportType'].includes(n.type) ? n.source
      : n.type === 'TSExternalModuleReference' ? n.expression
        : n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 'require' ? n.arguments[0] : undefined;
    if (source) {
      // A name that is put together only when the program runs cannot be checked.
      if (source.type !== 'Literal' || typeof source.value !== 'string') throw new Error(`${name} imports something by a name that is not written out.`);
      const all = n.specifiers as { importKind?: string; exportKind?: string }[] | undefined;
      found.push({ spec: source.value, typeOnly: n.type === 'TSImportType' || n.importKind === 'type' || n.exportKind === 'type' || (!!all?.length && all.every((s) => s.importKind === 'type' || s.exportKind === 'type')) });
    }
    Object.values(n).forEach(visit);
  };
  visit(program);
  return found;
}

const SRC = join(__dirname, '../src');
/** The file that an import leads to, below src/, "package.json", or the package as it is written. */
function leadsTo(from: string, spec: string): string {
  if (!spec.startsWith('.')) return spec;
  const at = posix.join(posix.dirname(from), spec.replace(/\?.*$/, ''));
  const file = ['', '.ts', '.tsx', '.d.ts', '/index.ts', '/index.tsx'].map((end) => at + end).find((f) => { const full = join(SRC, f); return existsSync(full) && statSync(full).isFile(); });
  if (!file) throw new Error(`${from} imports ${spec}, which is not there.`);
  return file.replace(/^\.\.\//, '');
}

const FILES = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => /\.tsx?$/.test(f)).sort();
const ALL: Import[] = FILES.flatMap((from) => importsIn(from, readFileSync(join(SRC, from), 'utf8')).map(({ spec, typeOnly }) => ({ from, to: leadsTo(from, spec), typeOnly })));

const folderOf = (file: string) => file.split('/')[0];
const allowed = ({ from, to }: Import) => {
  const own = folderOf(from);
  return folderOf(to) in MAY ? own === folderOf(to) || (MAY[own] ?? []).includes(folderOf(to))
    : (MAY[own] ?? []).some((p) => !(p in MAY) && (p.endsWith(':') || p.endsWith('/') ? to.startsWith(p) : to === p || to.startsWith(`${p}/`)));
};
const past = (imports: Import[]) => [...new Set(imports.filter((i) => !allowed(i)).map((i) => `${i.from} -> ${i.to}`))].sort();

/** The groups of files that lead back to themselves, without the imports named in `but`. */
function circles(imports: Pick<Import, 'from' | 'to'>[], but: Record<string, string[]>): string[][] {
  const next = new Map<string, string[]>();
  for (const { from, to } of imports) if (!but[from]?.includes(to)) next.set(from, [...(next.get(from) ?? []), to]);
  const index = new Map<string, number>(), low = new Map<string, number>(), open: string[] = [], found: string[][] = [];
  const go = (v: string) => {
    index.set(v, index.size);
    low.set(v, index.get(v)!);
    open.push(v);
    for (const w of next.get(v) ?? []) {
      if (!index.has(w)) { go(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); } else if (open.includes(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) !== index.get(v)) return;
    const group = open.splice(open.indexOf(v));
    if (group.length > 1 || next.get(v)?.includes(v)) found.push(group.sort());
  };
  for (const v of next.keys()) if (!index.has(v)) go(v);
  return found;
}

describe('the borders between the folders of src', () => {
  it('has no two files whose names differ only in upper and lower case, which macOS and Windows take for one', () => {
    // Asked of Git: such a disk shows only one of them.
    const files = execFileSync('git', ['ls-files'], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean);
    const small = [...new Set(files)].map((f) => f.toLowerCase());
    expect(files.length).toBeGreaterThan(0);
    expect(small.filter((f, i) => small.indexOf(f) !== i)).toEqual([]);
  });

  it('has only folders that a rule is written for', () => {
    expect([...new Set(FILES.map(folderOf))].sort()).toEqual(Object.keys(MAY).sort());
  });

  it('are kept, but for the exceptions that are named, and each of these is still needed', () => {
    expect(past(ALL)).toEqual(EXCEPTIONS.map(([from, to]) => `${from} -> ${to}`).sort());
  });

  it('gives the webview nothing of storage but types', () => {
    expect(ALL.filter((i) => folderOf(i.from) === 'webview' && folderOf(i.to) === 'storage' && !i.typeOnly)).toEqual([]);
  });
});

/** What the program leads to when it runs, types left out. */
const reached = (starts: string[]): Set<string> => {
  const seen = new Set<string>();
  const go = (file: string) => { if (seen.has(file)) return; seen.add(file); for (const i of ALL) if (i.from === file && !i.typeOnly) go(i.to); };
  starts.forEach((f) => { expect(FILES).toContain(f); go(f); });
  return seen;
};

/** Issue #405: the second check is a program of its own. docs/design/release-policy.md, section 4. */
describe('the checker', () => {
  it('holds nothing that saves a project or sets up the protection', () => {
    expect([...reached(['checker/main.ts'])].filter((f) => f.startsWith('storage/')).sort()).toEqual(['storage/checked.ts', 'storage/location.ts', 'storage/newerForms.ts', 'storage/postgresDriver.ts', 'storage/repository.ts']);
  });

  it('is part of no other program', () => {
    expect(ALL.filter((i) => folderOf(i.to) === 'checker' && folderOf(i.from) !== 'checker')).toEqual([]);
  });
});

/** Issue #389: what can become of an open project, a save and unsaved edits is worked out in these, without a page, an editor or a file. docs/design/session.md. */
const TRANSITIONS = ['extension/heldEdits.ts', 'extension/openProject.ts', 'extension/outcome.ts', 'webview/model/workingCopy.ts', 'webview/model/source.ts', 'webview/model/said.ts'];

describe('the modules that hold only transitions', () => {
  it('lead to nothing that draws, asks, reads or writes', () => {
    expect([...reached(TRANSITIONS)].filter((f) => !FILES.includes(f)).sort()).toEqual(['node:util']);
  });
});

describe('imports that lead back to the file they are in', () => {
  it('are no more than those of today', () => {
    expect(circles(ALL, CIRCLES)).toEqual([]);
  });

  it('are still there where the list names them', () => {
    const gone = Object.entries(CIRCLES).flatMap(([from, tos]) => tos.filter((to) => {
      // Taken off the list, an entry has to close a circle again. Otherwise it is not needed.
      const rest = { ...CIRCLES, [from]: tos.filter((x) => x !== to) };
      return !circles(ALL, rest).length;
    }).map((to) => `${from} -> ${to}`));
    expect(gone).toEqual([]);
  });
});

describe('the check itself', () => {
  it('sees every form of an import', () => {
    const code = `import a from './a'; import type { B } from './b'; import { type C } from './c'; import './d'; export { e } from './e'; export * from './f'; export type { G } from './g';
      const h = await import('./h'); type I = import('./i').I; import j = require('./j'); const k = require('./k'); // import './not'`;
    expect(importsIn('x.ts', code).map((i) => i.spec).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'].map((x) => `./${x}`));
    expect(importsIn('x.ts', code).filter((i) => i.typeOnly).map((i) => i.spec).sort()).toEqual(['./b', './c', './g', './i']);
    expect(() => importsIn('x.ts', 'const at = "./a"; void import(at);')).toThrow('not written out');
  });

  it('refuses what goes past a border', () => {
    const one = (from: string, to: string) => past([{ from, to, typeOnly: true }]).length === 1;
    const [core, storage, cli, extension, webview] = ['core/checks.ts', 'storage/layout.ts', 'cli/run.ts', 'extension/session.ts', 'webview/lib/router.tsx'];
    for (const to of [storage, cli, extension, webview, 'react', 'vscode', 'node:fs', 'pg/lib/x', 'fs']) expect(one(core, to), to).toBe(true);
    for (const from of [storage, cli]) for (const to of [webview, 'react', 'vscode']) expect(one(from, to), `${from} ${to}`).toBe(true);
    for (const to of [extension, 'vscode', 'node:fs', 'reactive']) expect(one(webview, to), to).toBe(true);
    for (const [from, to] of [[core, 'core/changes.ts'], [storage, core], [cli, storage], [extension, 'vscode'], [webview, 'react-dom/client'], [webview, core]]) expect(one(from, to), `${from} ${to}`).toBe(false);
  });

  it('finds a circle, however long, and a file that imports itself', () => {
    const way = (...files: string[]) => files.slice(1).map((to, i) => ({ from: files[i], to }));
    expect(circles(way('a', 'b', 'c', 'a'), {})).toEqual([['a', 'b', 'c']]);
    expect(circles(way('a', 'b', 'c', 'a'), { c: ['a'] })).toEqual([]);
    expect(circles(way('a', 'a'), {})).toEqual([['a']]);
    expect(circles([...way('a', 'b', 'd'), ...way('a', 'c', 'd')], {})).toEqual([]);
  });
});
