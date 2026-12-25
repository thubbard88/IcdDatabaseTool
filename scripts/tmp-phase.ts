import { mkdtempSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { manyDevices } from './test/largeProject'; import { checked, jsonRepository } from './test/present';
import { JsonRepository } from './src/storage/jsonRepository'; import * as jf from './src/storage/jsonFiles';
import { named, stored } from './src/storage/names'; import { EMPTY } from './src/storage/repository';
const T: Record<string, number> = {};
const P: any = JsonRepository.prototype;
for (const k of ['read', 'names', 'checkWritable', 'recover', 'putAll', 'withLock', 'publish', 'settled', 'open', 'revision']) { const f = P[k]; P[k] = function (...a: any[]) { const t = performance.now(); const add = () => { T[k] = (T[k] ?? 0) + performance.now() - t; }; const r = f.apply(this, a); if (r?.then) return r.finally(add); add(); return r; }; }
(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'icd-ph-')); const v = stored(manyDevices(300, 60, 10_000) as any);
  const folder = () => checked(jsonRepository(join(dir, 'icd'), { lockWaitMs: 60_000 }));
  let rev = await folder().save(v as any, EMPTY);
  const ed = (p: any, i: number, d: string) => ({ ...p, signals: p.signals.map((s: any, k: number) => (k === i ? { ...s, description: d } : s)) });
  const show = (n: string, c: number, t: number) => { console.log(n, (t / c).toFixed(0), Object.entries(T).map(([k, x]) => `${k} ${(x / c).toFixed(0)}`).join(', ')); for (const k in T) delete T[k]; };
  for (const k in T) delete T[k];
  let t = performance.now(); for (let i = 0; i < 8; i++) await folder().load(); show('open', 8, performance.now() - t);
  const a = folder(), b = folder(); let pa = (await a.load())!, pb = (await b.load())!; for (const k in T) delete T[k];
  t = performance.now(); let p = pa.project; for (let i = 0; i < 8; i++) { p = ed(p, i, 's' + i); rev = await a.save(p, rev); } show('save', 8, performance.now() - t);
  t = performance.now(); let conf = 0, tc = 0; let pbp = pb.project, rb = pb.revision;
  for (let i = 0; i < 8; i++) { t = performance.now(); try { await b.save(ed(pbp, 50, 'q' + i), rb); } catch (e: any) { conf++; pbp = e.stored.project; rb = e.stored.revision; } tc += performance.now() - t; const T2 = { ...T }; p = ed(p, i, 'z' + i); rev = await a.save(p, rev); for (const k in T) delete T[k]; Object.assign(T, T2); }
  show('conflict ' + conf, 8, tc);
  rmSync(dir, { recursive: true });
})();
