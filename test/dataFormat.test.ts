// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from '../package.json';
import { FILES } from '../src/storage/jsonFiles';
import { LAYOUT } from '../src/storage/layout';
import { named } from '../src/core/stored/names';
import { referenceProblems } from '../src/core/stored/validate';
import { pendingItems } from '../src/core/changes';
import { sampleProject } from '../src/webview/model/sample';
import { writeFolder } from './folder';
import { fromFiles, jsonRepository, readFiles, toFiles } from './present';

/** docs/data-format.md is what people write scripts against, so it has to name every stored field, and no other. */

const root = join(__dirname, '..');
const read = (name: string) => readFileSync(join(root, name), 'utf8');
const doc = read('docs/data-format.md');

/** Heading text to what is under it, up to the next heading. */
const sections = new Map(doc.split(/^#{2,3} /m).slice(1).map((s) => [s.slice(0, s.indexOf('\n')).replace(/`/g, ''), s]));

/** Field to whether it is required, from the first table of a section that lists fields. */
function documented(heading: string): Record<string, boolean> {
  const rows = [...(sections.get(heading) ?? '').matchAll(/^\| `([^`]+)` \| .+? \| (yes|no) \|/gm)];
  return Object.fromEntries(rows.map(([, field, required]) => [field, required === 'yes']));
}

const plain = (name: string) => read(name).replace(/\/\*[\s\S]*?\*\//g, '');
const types = plain('src/core/model/types.ts');
const recordTypes = plain('src/core/instances/types.ts');

/** Splits "a: x; b?: { c: y }" at the semicolons and line ends that are not inside brackets. */
function members(body: string): string[] {
  const out = [''];
  let depth = 0;
  for (const ch of body) {
    if ('{[(<'.includes(ch)) depth++;
    if ('}])>'.includes(ch)) depth--;
    if (depth === 0 && (ch === ';' || ch === '\n')) out.push('');
    else out[out.length - 1] += ch;
  }
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Field to whether it is required, with those of a nested object as "power.supply". */
function fieldsOf(body: string, prefix = ''): Record<string, boolean> {
  return Object.assign({}, ...members(body).map((m) => {
    const [, name, optional, type] = /^(\w+)(\??):\s*([\s\S]+)$/.exec(m)!;
    const inner = /^\{([\s\S]*)\}$/.exec(type.trim())?.[1];
    return { [prefix + name]: !optional, ...(inner ? fieldsOf(inner, `${prefix}${name}.`) : {}), ...(type === 'BusDiagram' ? busDiagram(`${prefix}${name}.`) : {}) };
  })) as Record<string, boolean>;
}

/** The kinds of diagram differ in their fields. Those that not every kind has are optional. */
function busDiagram(prefix: string): Record<string, boolean> {
  const kinds = [...types.slice(types.indexOf('type BusDiagram')).split(/\n\n/)[0].matchAll(/\| \{([^}]*)\}/g)].map((k) => fieldsOf(k[1], prefix));
  return Object.fromEntries(kinds.flatMap((k) => Object.keys(k)).map((f) => [f, kinds.every((k) => k[f])]));
}

const interfacesIn = (text: string) => new Map([...text.matchAll(/^export interface (\w+)(?: extends \w+)? \{\n([\s\S]*?)\n\}/gm)].map(([, name, body]) => [name, fieldsOf(body)]));
const interfaces = interfacesIn(types);
/** "PortType" is described under "Port type". */
const headingOf = (name: string) => name === 'RequirementIds' ? 'Requirement IDs' : name[0] + name.slice(1).replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase());

/** `custom` is set on methods while the program runs, and is not stored. */
interfaces.set('SamplingMethod', Object.fromEntries(Object.entries(interfaces.get('SamplingMethod')!).filter(([k]) => k !== 'custom')));

// Only in memory: what is stored of it has files of its own.
interfaces.set('Design', Object.fromEntries(Object.entries(interfaces.get('Design')!).filter(([k]) => k !== 'records')));
const records = interfacesIn(recordTypes);
const revision = (content: string) => ({ ...records.get('RevisionHead'), ...records.get(content) });
/** Fields that the page describes in one place for all, or refers to another for. */
const without = (fields: Record<string, boolean>, ...names: string[]) => Object.fromEntries(Object.entries(fields).filter(([k]) => !names.some((n) => k === n || k.startsWith(`${n}.`))));

const example = (heading: string) => /```json\n([\s\S]*?)```/.exec(sections.get(heading) ?? '')?.[1];

describe('the data format reference', () => {
  it('is compared with every record type there is', () => {
    expect(interfaces.size).toBeGreaterThan(25);
    expect(interfaces.get('Device')).toMatchObject({ id: true, supplier: false, 'power.supply': false, 'sampling.method': true });
    expect(interfaces.get('Bus')).toMatchObject({ 'diagram.kind': true, 'diagram.x': false });
  });

  // Project is spread over the files, which are checked one by one below.
  it.each([...interfaces.keys()].filter((name) => name !== 'Project'))('names every field of %s, and says which are required', (name) => {
    expect(documented(headingOf(name))).toEqual(interfaces.get(name));
  });

  it.each<[string, Record<string, boolean>]>([
    ['Definition revision', revision('DefinitionContent')],
    ['Interface revision', { ...without(revision('InterfaceContent'), 'released', 'basedOn', 'origin'), supplierSheets: false }],
    ['Supplier sheet', records.get('SupplierSheet')!],
    ['Row left out', records.get('LeftRow')!],
    ['Origin', records.get('Origin')!],
    ['Encoding', records.get('Encoding')!],
    ['Published message', records.get('PublishedMessage')!],
    ['Subscription', records.get('Subscription')!],
    ['Receiver binding', records.get('ReceiverBinding')!],
    ['Interface output', records.get('InterfaceOutput')!],
    ['Interface input', records.get('InterfaceInput')!],
    ['Unplaced role', records.get('UnplacedRole')!],
    ['Frame assignment', { id: true, of: false }],
  ])('names every field of a record of format 4: %s', (heading, fields) => {
    expect(Object.keys(fields).length).toBeGreaterThan(1);
    expect(documented(heading)).toEqual(fields);
  });

  it.each([['devices/', 'device', 'ICD-DEV-0001'], ['messages/', 'message', 'ICD-MSG-0143'], ['subscriptions/', 'subscription', 'ICD-SUB-0142-0004'], ['definitions/', 'revision', 'ICD-DEF-0143/R1']])('gives an example of a file in %s that is the one of the sample', (folder, what, name) => {
    const shown = JSON.parse(example(folder)!) as Record<string, unknown>;
    expect(shown[what]).toBeDefined();
    const files = toFiles(sampleProject());
    expect(shown).toEqual(JSON.parse(files[`${folder}${name}.json`]));
  });

  it('has no link that leads nowhere', () => {
    const anchors = new Set([...sections.keys()].map((h) => h.toLowerCase().replace(/[^\w -]/g, '').replace(/ /g, '-')));
    expect([...doc.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]).filter((a) => !anchors.has(a))).toEqual([]);
  });

  it.each(Object.entries(FILES))('describes %s and what it holds', (file, keys) => {
    expect(sections.has(file)).toBe(true);
    if (keys.length === 1) return;
    const files = toFiles({ ...sampleProject(), samplingMethods: [], deviceTypes: [], busTypes: [], requirementIds: { scheme: 2 }, dispositions: [] });
    const whole = JSON.parse(files[file]) as Record<string, unknown>;
    const opensWithout = (key: string) => {
      const { [key]: _gone, ...rest } = whole;
      try { named(fromFiles({ ...files, [file]: JSON.stringify(rest) })); return true; } catch { return false; }
    };
    expect(documented(file)).toEqual(Object.fromEntries([...(file === 'project.json' ? ['formatVersion', 'needs', 'releases'] : []), ...keys].map((k) => [k, !opensWithout(k)])));
  });

  it.each(Object.keys(FILES))('gives an example of %s that opens', (file) => {
    const text = example(file);
    expect(text).toBeDefined();
    expect(() => fromFiles({ ...toFiles(sampleProject()), [file]: text! })).not.toThrow();
  });

  it('gives an example of a commit file that opens, and describes every folder', () => {
    const text = example('history/')!;
    const { id } = (JSON.parse(text) as { commit: { id: string } }).commit;
    const files = { ...toFiles(sampleProject()), [`history/${id}.json`]: text };
    expect(readFiles(files).warnings).toEqual([]);
    expect(fromFiles(files).history[0].id).toBe(id);
    expect([documented('history/'), documented('baselines/'), documented('Listed release'), documented('removed/')]).toEqual([{ sum: true, commit: true }, { sum: true, release: true }, { file: true, state: true }, { ids: false, changed: false }]);
    for (const p of LAYOUT.places) for (const name of p.committed ? ['committed/'] : 'folder' in p ? [`${p.folder}/`] : 'records' in p ? [...p.folders.map((f) => `${f}/`), ...p.files] : [p.file]) expect(sections.has(name), name).toBe(true);
  });

  it('gives a script that adds a signal the workbench loads', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'icd-doc-'));
    try {
      writeFolder(folder, toFiles(sampleProject()));
      const before = (await jsonRepository(folder).load())!.project;
      const script = join(folder, 'add-signal.mjs');
      writeFileSync(script, /```js\n([\s\S]*?)```/.exec(doc)![1]);
      execFileSync(process.execPath, [script, folder]);
      const after = (await jsonRepository(folder).load())!.project;
      const added = after.signals.filter((s) => !before.signals.some((x) => x.id === s.id));
      expect(added).toMatchObject([{ id: expect.stringMatching(/^ICD-SIG-[1-9]\d{5}$/), name: '[Total Air Temp]', rateHz: 5 }]);
      expect(after.signals.slice(0, -1)).toEqual(before.signals);
      expect(referenceProblems(after)).toEqual(referenceProblems(before));
      expect(pendingItems(after).filter((i) => i.kind === 'added').map((i) => i.id)).toContain(added[0].id);
      expect(readdirSync(folder).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('the README', () => {
  const readme = read('README.md');

  it('names every command and setting', () => {
    for (const c of manifest.contributes.commands) expect(readme).toContain(`**${c.title}**`);
    for (const s of Object.keys(manifest.contributes.configuration.properties)) expect(readme).toContain('`' + s + '`');
  });

  it('names every screen', () => {
    for (const s of ['Philosophy', 'Signals', 'Messages', 'LRUs', 'Buses', 'Discretes', 'Analog I/O', 'Connectors', 'Topology', 'Routing', 'Timing', 'Software', 'Requirements', 'Code', 'Checks', 'Changes', 'Baselines']) expect(readme).toContain(s);
  });

  it.each(['README.md', 'CHANGELOG.md', 'docs/data-format.md', 'docs/database.md', 'docs/install.md', 'docs/operations.md', 'docs/releasing.md', 'docs/simulink.md', 'docs/simulation.md', 'docs/connections.md', 'docs/design/simulation.md', 'docs/design/storage-backends.md'])('and %s only link to what is there', (name) => {
    const text = read(name);
    const anchors = (md: string) => [...md.matchAll(/^#+ (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-'));
    for (const [, link] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^https?:/.test(link)) continue;
      const [file, anchor] = link.split('#');
      const at = join(root, file ? join(name, '..', file) : name);
      expect(existsSync(at), link).toBe(true);
      if (anchor) expect(anchors(readFileSync(at, 'utf8')), link).toContain(anchor);
    }
  });
});
