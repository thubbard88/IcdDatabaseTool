// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checksum } from '../src/model/keys';
import { checked } from '../src/storage/checked';
import { JsonRepository } from '../src/storage/jsonRepository';
import { converted, designOfStored } from '../src/storage/records';
import type { StoredProject } from '../src/storage/storedProject';
import { install, renameDevice, transmit, upgrade, wire } from '../src/webview/lib/instances/installations';
import { editDefinition, reviseFrom } from '../src/webview/lib/instances/revisions';
import { changeSource, subscribe, unsubscribe } from '../src/webview/lib/instances/subscriptions';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { importPackage } from '../src/webview/lib/library/import';
import { exportPackage } from '../src/webview/lib/library/package';
import { copy, done, giver, storedSample, threeAdcs, withConfiguration, type Scenario } from './instances/fixtures';

/** The table of docs/design/redundancy.md, section 7: what Git makes of two branches in format 4. Real branches, saved with a commit each, by two people at two times. */

let dir: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
const repo = () => checked(new JsonRepository(dir));
type Edit = (d: InstanceDesign) => InstanceDesign;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'icd-format4-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'test');
  git('config', 'user.email', 'test@example.invalid');
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

const LISTS = ['definitions', 'interfaces', 'devices', 'messages', 'subscriptions', 'realizations'] as const;
/** Saves a design as someone: committed as well, and with their name on every record that changed. */
async function save(d: InstanceDesign, by: string, at: string): Promise<void> {
  const had = await repo().load();
  const before = had?.project;
  const marks = { ...before?.lastChanged };
  for (const k of LISTS) {
    const was = new Map((before?.[k] as { id: string }[] | undefined)?.map((x) => [x.id, checksum(x)]));
    if (before) for (const x of d[k]) if (was.get(x.id) !== checksum(x)) marks[`${k}/${x.id}`] = { by, at };
  }
  const next = { ...(before ?? converted(storedSample())), ...copy(d), committed: copy(d), lastChanged: marks } as StoredProject;
  await repo().save(next, had?.revision ?? 'empty');
  git('add', '-A');
  git('commit', '-qm', by);
}
const design = async () => { const x = (await repo().load())!; expect(x.warning).toBeUndefined(); return { d: designOfStored(x.project), project: x.project }; };

/** Both edits from one start, merged. Gives the files Git stopped at. */
async function branches(start: InstanceDesign, ann: Edit, ben: Edit): Promise<string[]> {
  await save(start, 'Zoe', '2026-01-01T08:00:00.000Z');
  git('checkout', '-qb', 'ann');
  await save(ann(copy(start)), 'Ann', '2026-02-01T08:00:00.000Z');
  git('checkout', '-q', 'main');
  await save(ben(copy(start)), 'Ben', '2026-02-02T08:00:00.000Z');
  try { git('merge', '-q', '--no-edit', 'ann'); } catch { /* It stopped. */ }
  return git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
}

/** One more air data computer, with its message on a bus, which an FCC reads. */
const another = (s: Scenario, name: string, from: number): Edit => (d) => {
  const newId = giver(from);
  let x = done(install(d, { name, title: 'Air data computer', typeId: 'ICD-LRU-0500', interfaceRevision: s.interface, redundancy: { group: 'ADC', channel: name }, diagram: { x: 0, y: 0 } }, newId));
  const device = x.devices.at(-1)!.id;
  x = done(wire(x, device, 'P1', s.buses[0]));
  x = done(transmit(x, x.messages.at(-1)!.id, { bus: s.buses[0], port: 'P1' }, newId));
  return done(subscribe(x, { messageId: x.messages.at(-1)!.id, device: s.fccs[0] }));
};
/** All that either added or changed is there, and nothing else is. */
const both = async (start: InstanceDesign, ann: Edit, ben: Edit) => {
  const { d } = await design();
  const [a, b] = [ann(copy(start)), ben(copy(start))];
  for (const k of LISTS) {
    const by = (x: InstanceDesign) => new Map((x[k] as { id: string }[]).map((r) => [r.id, checksum(r)]));
    const [was, one, two] = [by(start), by(a), by(b)];
    const wanted = new Map([...new Set([...one.keys(), ...two.keys()])].filter((id) => !was.has(id) || (one.has(id) && two.has(id))).map((id) => [id, one.get(id) !== was.get(id) && one.has(id) ? one.get(id) : two.get(id)]));
    expect(Object.fromEntries(by(d)), k).toEqual(Object.fromEntries(wanted));
  }
  return d;
};

describe('two branches in format 4', () => {
  it('that each add an installation that FCC-1 reads merge', async () => {
    const s = threeAdcs();
    const [ann, ben] = [another(s, 'ADC-X', 6000), another(s, 'ADC-Y', 7000)];
    expect(await branches(s.d, ann, ben)).toEqual([]);
    const d = await both(s.d, ann, ben);
    expect(d.devices.slice(-2).map((x) => x.name)).toEqual(['ADC-X', 'ADC-Y']);
    const { project } = await design();
    expect([d.devices.at(-2)!, d.devices.at(-1)!].map((x) => project.lastChanged![`devices/${x.id}`].by)).toEqual(['Ann', 'Ben']);
    // Read and saved again, no file changes.
    const x = (await repo().load())!;
    await repo().save(x.project, x.revision);
    expect(git('status', '--short')).toBe('');
  });

  it('that did so with the same number stop at the device and the message', async () => {
    const s = threeAdcs();
    const files = await branches(s.d, another(s, 'ADC-X', 6000), another(s, 'ADC-Y', 6000));
    expect(files.filter((f) => !f.startsWith('committed/')).map((f) => f.split('/')[0])).toEqual(expect.arrayContaining(['devices']));
    await expect(repo().load()).rejects.toThrow(/devices\/ICD-DEV-6001\.json.* hold a Git merge that is not finished/);
  });

  it('that each add a receiver to one message merge', async () => {
    const s = threeAdcs();
    const [ann, ben] = [2, 3].map((i): Edit => (d) => done(subscribe(d, { messageId: s.messages[0], device: s.fccs[i] })));
    expect(await branches(s.d, ann, ben)).toEqual([]);
    await both(s.d, ann, ben);
  });

  it('that both add the same receiver stop at who did, and at nothing else', async () => {
    const s = threeAdcs();
    const add: Edit = (d) => done(subscribe(d, { messageId: s.messages[0], device: s.fccs[3] }));
    const [file, ...more] = await branches(s.d, add, add);
    expect([file, more]).toEqual([expect.stringMatching(/^subscriptions\/ICD-SUB-/), []]);
    const text = readFileSync(join(dir, file), 'utf8');
    const between = text.slice(text.indexOf('<<<<<<<'), text.indexOf('>>>>>>>'));
    expect(between.split('\n').filter((l) => /"/.test(l)).every((l) => /"(by|at)":/.test(l))).toBe(true);
    git('checkout', '--ours', file);
    await both(s.d, add, add);
  });

  it('that each give one receiver another source merge', async () => {
    const s = withConfiguration();
    const mine = s.d.subscriptions.filter((x) => s.sources.includes(x.messageId)).map((x) => x.id);
    const edits = mine.map((id, i): Edit => (d) => done(changeSource(d, id, s.sources[1 - i])));
    expect(await branches(s.d, edits[0], edits[1])).toEqual([]);
    const { d } = await design();
    expect(s.adcs.slice(0, 2).map((x) => d.subscriptions.filter((y) => y.device === x).map((y) => y.messageId))).toEqual([[s.sources[1]], [s.sources[0]]]);
  });

  it('of which one edits the definition and the other adds an installation merge, and the new one has the edit', async () => {
    const s = threeAdcs({ released: false });
    const ann: Edit = (d) => done(editDefinition(d, s.definition, (c) => ({ ...c, description: 'Edited by Ann' }), giver(8000)));
    const ben = another(s, 'ADC-Y', 7000);
    expect(await branches(s.d, ann, ben)).toEqual([]);
    const d = await both(s.d, ann, ben);
    const own = d.messages.at(-1)!.definition;
    expect(d.definitions.flatMap((x) => x.revisions).find((r) => r.id === own)!.description).toBe('Edited by Ann');
  });

  it('that each upgrade another installation merge', async () => {
    const s = threeAdcs();
    const start = done(reviseFrom(s.d, s.interface, '1.3', giver(8000)));
    const next = start.interfaces[0].revisions[1].id;
    const [ann, ben] = [0, 2].map((i): Edit => (d) => done(upgrade(d, [s.adcs[i]], next, giver(9000 + i))));
    expect(await branches(start, ann, ben)).toEqual([]);
    const { d } = await design();
    expect(s.adcs.map((id) => d.devices.find((x) => x.id === id)!.interfaceRevision)).toEqual([next, s.interface, next]);
  });

  it('that each make the next revision of one definition stop there, and at no released file', async () => {
    const s = threeAdcs();
    // Both get the ID that comes next.
    const revise = (text: string): Edit => (d) => {
      const id = 'ICD-DEF-5001-R2';
      const x = done(reviseFrom(d, s.definition, '1.3', () => id));
      return done(editDefinition(x, id, (c) => ({ ...c, description: text }), giver(9500)));
    };
    const files = await branches(s.d, revise('Ann'), revise('Ben'));
    expect(files).toEqual(['committed/definitions/ICD-DEF-5001/R2.json', 'definitions/ICD-DEF-5001/R2.json']);
  });

  it('of which one renames an LRU and the other gives it a receiver merge', async () => {
    const s = threeAdcs();
    const ann: Edit = (d) => done(renameDevice(d, s.adcs[0], 'ADC-LEFT'));
    const ben: Edit = (d) => done(subscribe(d, { messageId: s.messages[0], device: s.fccs[2] }));
    expect(await branches(s.d, ann, ben)).toEqual([]);
    await both(s.d, ann, ben);
  });

  it('that each import the same library package have one record of each', async () => {
    const s = threeAdcs();
    const { pack } = exportPackage(s.d, s.interface, { namespace: 'example-avionics-482137', supplier: 'Example Avionics' });
    const start: InstanceDesign = { ...s.d, signals: [], deviceTypes: [], definitions: [], interfaces: [], messages: [], subscriptions: [], realizations: [], devices: [] };
    const take = (from: number): Edit => (d) => done(importPackage(d, pack!, { used: new Set(), subsystemId: () => 'library' }, giver(from)));
    // Only who did it, and when, differs. The workbench settles that when it reads people.json.
    expect((await branches(start, take(6000), take(7000))).filter((f) => f !== 'people.json')).toEqual([]);
    const { d } = await design();
    expect([d.interfaces.length, d.definitions.length]).toEqual([1, 1]);
    expect(d.interfaces).toEqual(take(6000)(copy(start)).interfaces);
    expect(new Set(d.signals.map((x) => x.id)).size).toBe(d.signals.length);
  });

  it('that each remove a receiver merge', async () => {
    const s = threeAdcs();
    const [ann, ben] = [0, 5].map((i): Edit => (d) => done(unsubscribe(d, d.subscriptions[i].id)));
    expect(await branches(s.d, ann, ben)).toEqual([]);
    await both(s.d, ann, ben);
  });
});
