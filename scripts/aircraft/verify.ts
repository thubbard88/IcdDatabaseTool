import { isDeepStrictEqual } from 'node:util';
import { JsonRepository } from '../../src/storage/jsonRepository';
import { named } from '../../src/core/stored/names';
import { designOfStored, keptToShow, opened } from '../../src/core/stored/records';
import { runChecks } from '../../src/core/checks';
import type { Project } from '../../src/core/model/types';
import { readAll } from './files';

/**
 * Compares the made folder with the start data (scripts/aircraft/start):
 *   npx esbuild scripts/aircraft/verify.ts --bundle --platform=node --outfile=build/verify.js && node build/verify.js scripts/aircraft/start <made folder>
 * It lists every record of the start data that is gone or changed, and cards and bars that cover each other.
 */

const load = async (dir: string): Promise<Project> => named(opened((await new JsonRepository(dir).load())!.project));

async function main() {
  const [before, work] = process.argv.slice(2);
  let started = performance.now();
  const b = await load(work);
  console.log(`Loaded in ${Math.round(performance.now() - started)} ms`);
  started = performance.now();
  runChecks(b);
  console.log(`All checks in ${Math.round(performance.now() - started)} ms`);
  const a = await load(before);
  const [x, y] = [designOfStored(keptToShow(a)), designOfStored(keptToShow(b))] as unknown as Record<string, unknown>[];
  const keyOf = (r: Record<string, unknown>) => String(r.id ?? [r.device ?? r.dev, r.signalId ?? r.ref ?? r.bus ?? r.messageId, r.subscriptionId, r.frameId, r.from].join('|'));
  for (const [list, records] of Object.entries(x)) {
    if (!Array.isArray(records)) continue;
    const now = new Map((y[list] as Record<string, unknown>[] ?? []).map((r) => [keyOf(r), r]));
    const lost = records.filter((r) => !now.has(keyOf(r)));
    const changed = records.filter((r) => now.has(keyOf(r)) && !isDeepStrictEqual(r, now.get(keyOf(r))));
    console.log(`${list}: ${records.length} in the start data, ${lost.length} gone, ${changed.length} changed${changed.length ? ` (${changed.map(keyOf).join(', ')})` : ''}`);
  }
  for (const h of a.history) if (!isDeepStrictEqual(h, b.history.find((o) => o.rev === h.rev))) console.log(`Commit ${h.rev} differs`);
  for (const l of a.baselines) {
    const now = b.baselines.find((o) => o.label === l.label);
    const { state: _a, ...was } = l;
    const { state: _b, ...is } = now ?? { state: '' };
    if (!isDeepStrictEqual(was, is)) console.log(`Baseline ${l.label} differs`);
  }
  console.log(`Commits ${a.history.length} -> ${b.history.length}, baselines ${a.baselines.length} -> ${b.baselines.length}`);
  const files = readAll(work);
  console.log(`Text of the made folder: ${Math.round(files.length / 1024)} KiB`);

  type Box = { name: string; x: number; y: number; w: number; h: number };
  const boxes: Box[] = [
    ...b.devices.map((d) => ({ name: d.id, ...d.diagram!, w: 200, h: 88 })),
    ...b.buses.flatMap((u) => (u.diagram.kind === 'link' ? [] : [{ name: u.name, x: u.diagram.x, y: u.diagram.y, w: u.diagram.w, h: 40 }])),
  ];
  const over = boxes.flatMap((p, i) => boxes.slice(i + 1).filter((q) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h).map((q) => `${p.name} / ${q.name}`));
  console.log(`Covering each other on the Topology: ${over.length ? over.join(', ') : 'none'}`);
}

void main();
