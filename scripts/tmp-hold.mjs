import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { rename, open } from 'node:fs/promises';
import { tmpdir, cpus } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
const dir = mkdtempSync(join(tmpdir(), 'hold-'));
const file = join(dir, 'a.json');
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));
const WAYS = { 'Start-Sleep': 'Start-Sleep -Milliseconds 500', 'Thread.Sleep': '[Threading.Thread]::Sleep(500)' };
async function one(way, share) {
  writeFileSync(file, 'old');
  const t0 = performance.now();
  const p = spawn('powershell', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${file}', 'Open', 'Read', '${share}'); 'held'; ${WAYS[way]}; $f.Close()`]);
  await new Promise((d) => p.stdout.once('data', d));
  const t1 = performance.now();
  let tries = 0, why = '';
  for (;;) {
    writeFileSync(file + '.new', 'new');
    try { await rename(file + '.new', file); break; } catch (e) { why = e.code; tries++; await sleep(20); }
  }
  const t2 = performance.now();
  await new Promise((d) => (p.exitCode !== null ? d() : p.once('exit', d)));
  return { start: Math.round(t1 - t0), held: Math.round(t2 - t1), tries, why };
}
const row = (rs, k) => rs.map((r) => r[k]).sort((a, b) => a - b).join(' ');
for (const load of [0, 8]) {
  const ws = Array.from({ length: load }, () => new Worker('for(;;);', { eval: true }));
  for (const share of ['Read', 'ReadWrite, Delete']) for (const way of Object.keys(WAYS)) {
    const rs = [];
    for (let i = 0; i < (share === 'Read' ? 15 : 4); i++) rs.push(await one(way, share));
    console.log(`busy threads ${load} of ${cpus().length}, share ${share}, ${way}: start ${row(rs, 'start')} | held ${row(rs, 'held')} | refused ${[...new Set(rs.map((r) => r.why))]}`);
  }
  for (const w of ws) await w.terminate();
}
// An own reader in a tight loop: how often is a rename refused, and for how long?
writeFileSync(file, 'old');
let busy = true;
const readers = Array.from({ length: 3 }, async () => { while (busy) { const h = await open(file, 'r'); await h.readFile(); await h.close(); } });
let refused = 0; const waits = [];
for (let i = 0; i < 300; i++) { writeFileSync(file + '.new', 'new' + i); const t = performance.now(); for (;;) { try { await rename(file + '.new', file); break; } catch { refused++; await sleep(5); } } waits.push(performance.now() - t); }
busy = false; await Promise.all(readers);
console.log(`node readers in a loop: refused ${refused} times in 300, longest wait ${Math.round(Math.max(...waits))} ms`);
