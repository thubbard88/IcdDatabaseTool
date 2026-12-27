import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { addDevice, removeDevice } from '../src/core/deviceEdit';
import { connectorsOf, emptyForm, formOf, freePins, NEW, removeDiscrete, saveDiscrete, withDevice, type DiscreteForm } from '../src/core/discreteEdit';
import type { Project } from '../src/core/model/types';
import { SHEETS, type SheetKey } from '../src/core/sheets/columns';
import { rowsOf } from '../src/core/sheets/rows';
import { sampleProject } from '../src/webview/model/sample';
import { folder } from './checkAnswers';
import before from './discreteDoorAnswers.json';
import { dice, type Dice } from './instances/fixtures';
import { toFiles } from './present';
import { planCsv } from './sheetFixture';

/*
 * Issue 408: discrete links and connectors are written through core/designEdits.ts. discreteDoorAnswers.json holds what the
 * writers made before they did: the same project has to come out, to the byte.
 * RECORD=1 npx vitest run test/discreteDoor.test.ts records it again.
 */

// New numbers are random. One above the highest makes a run repeatable.
vi.mock('../src/core/newNumbers', async (original) => {
  const source = (prefix: string, taken: ReadonlySet<string>) => {
    let top = 0;
    for (const id of taken) if (id.startsWith(prefix) && /^\d+$/.test(id.slice(prefix.length))) top = Math.max(top, Number(id.slice(prefix.length)));
    return () => prefix + String(++top).padStart(4, '0');
  };
  const NUMBERS = { source, take: (prefix: string, taken: ReadonlySet<string>) => source(prefix, taken)(), offered: () => ({}), offer: () => {} };
  return { ...await original<typeof import('../src/core/newNumbers')>(), NUMBERS };
});

const sum = (p: Project) => createHash('sha256').update(JSON.stringify([p, toFiles(p)])).digest('hex').slice(0, 16);

/** A form for a new discrete, or for one that is there, with things chosen at random. Some of them are refused, which counts too. */
function randomForm(p: Project, r: Dice, n: number): DiscreteForm {
  const all = p.discreteLinks.flatMap((l) => l.discretes);
  let f = all.length && r.chance(0.4) ? formOf(p, r.pick(all).id)! : { ...emptyForm(p), name: `Wire ${n}`, activeState: 'Ground' as const, unpoweredSource: 'Open' as const, trueLabel: 'On', falseLabel: 'Off' };
  if (!f.own || r.chance(0.2)) {
    const from = p.discreteLinks.length && r.chance(0.6) ? r.pick(p.discreteLinks) : undefined;
    const [a, b] = from ? [from.from, from.to] : [r.pick(p.devices).id, r.pick(p.devices).id];
    f = withDevice(p, withDevice(p, f, 'from', a), 'to', b);
    f.link = from && r.chance(0.7) ? from.bus : NEW;
  }
  if (r.chance(0.3)) f = { ...f, name: `Renamed ${n}` };
  for (const side of ['from', 'to'] as const) {
    if (!r.chance(0.6)) continue;
    const have = connectorsOf(p, f[side].device).map((c) => c.ref);
    const connector = r.pick([...have, NEW, '']);
    const end = { ...f[side], connector, pin: '' };
    end.pin = freePins(p, end)[0] ?? '';
    f = { ...f, [side]: end };
  }
  if (r.chance(0.3)) f = { ...f, source: { ...f.source, 'Voltage when closed': r.pick(['0.5 V', '400 mV', '']) } };
  if (r.chance(0.3)) f = { ...f, receiver: { ...f.receiver, 'Reads ground below': r.pick(['1.5 V', '2 V', '']) } };
  return f;
}

/** The sheets about wires and connectors as the project would be exported, with some cells changed and a row more. */
async function imported(p: Project, r: Dice, n: number): Promise<Project> {
  const rows = rowsOf(p);
  const csv: Record<string, string> = {};
  for (const key of ['connectors', 'pins', 'discretes', 'discreteSettings'] as SheetKey[]) {
    const sheet = SHEETS.find((s) => s.key === key)!;
    const out = rows[key].map((x) => ({ ...x }));
    if (out.length && r.chance(0.8)) {
      const x = r.pick(out);
      if (key === 'connectors') x.gender = 'socket';
      if (key === 'pins') x[sheet.columns.at(-1)!.key] = `changed ${n}`;
      if (key === 'discretes') x.trueLabel = `Yes ${n}`;
      if (key === 'discreteSettings') x.value = `${n} mV`;
    }
    if (key === 'connectors') out.push({ lru: r.pick(p.devices).id, ref: `X${n}`, type: 'DE-9', gender: 'pin' });
    if (key === 'discretes' && out.length) out.push({ ...r.pick(out), id: '', name: `Imported ${n}`, pins: '' });
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    csv[key] = [sheet.columns.map((c) => cell(c.heading)).join(','), ...out.map((x: Record<string, unknown>) => sheet.columns.map((c) => cell(x[c.key])).join(','))].join('\n');
  }
  return (await planCsv(p, csv)).project;
}

/** The sum after each of a long series of edits, and how many of each kind changed something. */
async function series(start: Project, seed: number) {
  const r = dice(seed);
  let p = start;
  const sums: string[] = [];
  const done = { saved: 0, removed: 0, device: 0, imported: 0 };
  for (let n = 1; n <= 60; n++) {
    const was = p;
    const kind = n % 20 === 0 ? 'imported' : n % 9 === 0 ? 'device' : r.chance(0.2) ? 'removed' : 'saved';
    if (kind === 'imported') p = await imported(p, r, n);
    else if (kind === 'device') {
      const q = addDevice(p, `BOX-${n}`, 'Box', undefined, { uid: `ICD-DEV-9${String(n).padStart(3, '0')}` });
      p = removeDevice({ ...q, connectors: [...q.connectors, { dev: `BOX-${n}`, ref: 'J1', type: 'DE-9', gender: 'pin', pins: {} }] }, `BOX-${n}`);
    } else if (kind === 'removed') {
      const link = p.discreteLinks.length ? r.pick(p.discreteLinks) : undefined;
      if (link) p = removeDiscrete(p, link.bus, r.chance(0.3) || !link.discretes.length ? undefined : r.pick(link.discretes).id);
    } else p = saveDiscrete(p, randomForm(p, r, n));
    if (sum(p) !== sum(was)) done[kind] += 1;
    sums.push(sum(p));
  }
  return { sums, done };
}

const starts: [string, () => Project | Promise<Project>][] = [['sample', sampleProject], ['puffin', () => folder('samples/puffin-p212/icd')]];
const answers: Record<string, string[]> = {};

describe('writing discrete links and connectors', () => {
  it.each(starts)('gives what it gave before: %s', async (name, start) => {
    for (const seed of [1, 2, 3]) {
      const { sums, done } = await series(await start(), seed);
      // Every kind of writer has been at work.
      for (const [kind, count] of Object.entries(done)) expect(count, `${kind} in ${name}, ${seed}`).toBeGreaterThan(0);
      answers[`${name} ${seed}`] = sums;
      if (!process.env.RECORD) expect(sums).toEqual((before as Record<string, string[]>)[`${name} ${seed}`]);
    }
    if (process.env.RECORD) writeFileSync(join(import.meta.dirname, 'discreteDoorAnswers.json'), `${JSON.stringify(answers, null, 1)}\n`);
  }, 120_000);
});
