#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { readFile, run } from './harness.mjs';
import { readPlan, readTable, runPlan } from './plan.mjs';

/** Runs the harness on a file, or a connection plan with it, with faults from the command line. See docs/simulation.md. */

const USAGE = `node run.mjs <file> [--until <ms>] [--cut <LRU>/<port>[@<from>-<to>]]... [--cut <bus>[@...]]...
                     [--drop <LRU>[@<from>-<to>]]... [--freeze <LRU>[@<from>-<to>]]... [--jitter <ms>]
                     [--plan <plan> --values <table.csv> [--out <writes.csv>]]

Times are in ms. LRUs, ports and buses are given by name or by ID.
  --cut     the wire at this port, or the whole bus, is open
  --drop    what this LRU sends is lost
  --freeze  this LRU goes on sending the values it had
  --jitter  every second frame is sent this much later
  --plan    run the connection plan: <file> is the file for simulation that it was made with
  --values  what the senders' variables hold: lru,variable,value and, if wanted, time_ms and unit
  --out     every value written into a receiver's variable, as CSV`;

function main() {
  const { values: o, positionals: [path] } = parseArgs({
    allowPositionals: true,
    options: { until: { type: 'string', default: '1000' }, cut: { type: 'string', multiple: true, default: [] }, drop: { type: 'string', multiple: true, default: [] }, freeze: { type: 'string', multiple: true, default: [] }, jitter: { type: 'string', default: '0' }, plan: { type: 'string' }, values: { type: 'string' }, out: { type: 'string' } },
  });
  if (!path || !o.plan !== !o.values || (o.out && !o.plan)) throw new Error(USAGE);
  const bytes = readFileSync(path);
  const connected = o.plan ? readPlan(readFileSync(o.plan, 'utf8'), bytes) : undefined;
  const file = connected?.file ?? readFile(bytes.toString('utf8'));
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

  const options = { untilMs: number(o.until, 'The time'), cuts, drop: from(o.drop), freeze: from(o.freeze), ...(jitter ? { jitterMs: (e) => (e.n % 2) * jitter } : {}) };
  if (connected) return report(runPlan(file, connected.plan, readTable(readFileSync(o.values, 'utf8')), options), connected.plan, o.out);
  const result = run(file, options);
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

/** What a connection plan wrote: the last value of each variable, and the states it went through. */
function report(result, plan, out) {
  console.log(`Configuration ${plan.configuration.name}, checksum ${plan.source.checksum.slice(0, 12)}, made by ${plan.generator}`);
  const last = new Map();
  for (const w of result.writes) {
    const key = `${w.lru} ${w.variable}`;
    const states = last.get(key)?.states ?? new Map();
    states.set(w.state, (states.get(w.state) ?? 0) + 1);
    last.set(key, { ...w, states });
  }
  for (const [key, w] of last) console.log(`${key} = ${w.value === null ? 'no value' : `${Number(Number(w.value).toPrecision(9))} ${w.unit ?? ''}`.trim()} (${w.state} at ${w.tMs} ms; writes ${[...w.states].map(([state, n]) => `${n} ${state}`).join(', ')})`);
  if (!last.size) console.log('Nothing is written.');
  if (out) {
    const cell = (x) => (/[",\n]/.test(x) ? `"${x.replaceAll('"', '""')}"` : x);
    writeFileSync(out, `time_ms,lru,variable,value,unit,state\n${result.writes.map((w) => [w.tMs, w.lru, w.variable, w.value ?? '', w.unit ?? '', w.state].map((x) => cell(String(x))).join(',')).join('\n')}\n`);
  }
  const recorded = new Map();
  for (const s of result.records) {
    const key = `${s.target} ${s.variable} of ${s.lru}`;
    recorded.set(key, [...(recorded.get(key) ?? []), s]);
  }
  if (recorded.size) console.log('\nRecorded:');
  for (const [key, all] of recorded) console.log(`- ${key}: ${all.length} samples, ${['ok', 'unjudged', 'invalid', 'stale'].flatMap((state) => { const n = all.filter((x) => x.state === state).length; return n ? [`${n} ${state}`] : []; }).join(', ')}`);
  const list = (title, lines) => { if (lines.length) console.log(`\n${title}:\n${lines.map((x) => `- ${x}`).join('\n')}`); };
  list('Not sent', result.problems.map((x) => `${x.tMs} ms: ${x.message}`));
  list('Left out', result.leftOut);
  list('Assumed, because the files do not say or this example does not model it', result.assumptions);
  if (result.problems.length) process.exitCode = 1;
}

try { main(); } catch (e) { console.error(e instanceof Error ? e.message : e); process.exitCode = 2; }
