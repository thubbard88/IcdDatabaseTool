#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { readFile, run } from './harness.mjs';

/** Runs the harness on a file, with faults from the command line. See docs/simulation.md. */

const USAGE = `node run.mjs <file> [--until <ms>] [--cut <LRU>/<port>[@<from>-<to>]]... [--cut <bus>[@...]]...
                     [--drop <LRU>[@<from>-<to>]]... [--freeze <LRU>[@<from>-<to>]]... [--jitter <ms>]

Times are in ms. LRUs, ports and buses are given by name or by ID.
  --cut     the wire at this port, or the whole bus, is open
  --drop    what this LRU sends is lost
  --freeze  this LRU goes on sending the values it had
  --jitter  every second frame is sent this much later`;

function main() {
  const { values: o, positionals: [path] } = parseArgs({
    allowPositionals: true,
    options: { until: { type: 'string', default: '1000' }, cut: { type: 'string', multiple: true, default: [] }, drop: { type: 'string', multiple: true, default: [] }, freeze: { type: 'string', multiple: true, default: [] }, jitter: { type: 'string', default: '0' } },
  });
  if (!path) throw new Error(USAGE);
  const file = readFile(readFileSync(path, 'utf8'));
  const number = (text, what) => { const n = Number(text); if (!text.trim() || !(n >= 0)) throw new Error(`${what} has to be a number of ms, not "${text}".`); return n; };
  const find = (list, ref, what) => { const x = list.find((y) => y.id === ref || y.name === ref); if (!x) throw new Error(`There is no ${what} ${ref} in the file.`); return x; };
  const timed = (text) => {
    const [, ref, span] = /^(.*?)(?:@(.*))?$/.exec(text);
    const [from, to] = span === undefined ? ['0', undefined] : span.split('-');
    return { ref, fromMs: number(from, 'The start'), toMs: to ? number(to, 'The end') : Infinity };
  };
  const cuts = o.cut.map(timed).map(({ ref, ...when }) => {
    const at = ref.lastIndexOf('/');
    if (at < 0) return { bus: find(file.buses, ref, 'bus').id, ...when };
    const lru = find(file.lrus, ref.slice(0, at), 'LRU');
    return { lru: lru.id, port: find(lru.ports, ref.slice(at + 1), `${lru.name} port`).id, ...when };
  });
  const from = (list) => { const xs = list.map(timed).map(({ ref, ...when }) => ({ lru: find(file.lrus, ref, 'LRU').id, ...when })); return (e) => xs.some((x) => x.lru === e.source && e.tMs >= x.fromMs && e.tMs < x.toMs); };
  const jitter = number(o.jitter, 'The jitter');

  const result = run(file, { untilMs: number(o.until, 'The time'), cuts, drop: from(o.drop), freeze: from(o.freeze), ...(jitter ? { jitterMs: (e) => (e.n % 2) * jitter } : {}) });
  const name = (list, id) => list.find((x) => x.id === id)?.name ?? id ?? 'nobody';
  console.log(`${[file.source.kind, file.source.label].filter(Boolean).join(' ')}, checksum ${file.source.checksum.slice(0, 12)}, made by ${file.generator}`);
  for (const s of file.subscriptions) {
    const mine = result.reads.filter((r) => r.subscription === s.id);
    const count = ['ok', 'unjudged', 'stale', 'invalid', 'none'].flatMap((state) => { const n = mine.filter((r) => r.state === state).length; return n ? [`${n} ${state}`] : []; }).join(', ');
    const oldest = Math.max(0, ...mine.map((r) => r.ageMs ?? 0));
    console.log(`${name(file.lrus, s.lru)} reads ${name(file.messages, s.message)} from ${name(file.lrus, s.source)}: ${result.received.filter((r) => r.subscription === s.id).length} frames, reads ${count || 'nothing'}, oldest value ${Number(oldest.toFixed(3))} ms`);
  }
  console.log('\nAssumed, because the file does not say or this example does not model it:');
  for (const a of result.assumptions) console.log(`- ${a}`);
  console.log(`\nNot modelled, says the file: ${file.notModelled.map((g) => `${g.code}${g.items.length ? ` (${g.items.length})` : ''}`).join(', ')}`);
}

try { main(); } catch (e) { console.error(e instanceof Error ? e.message : e); process.exitCode = 2; }
