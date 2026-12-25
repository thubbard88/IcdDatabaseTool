/**
 * The example reader of a connection plan (docs/connections.md): it takes the plan and the file for simulation, reads
 * the variables of the senders from a table of values, and writes those of the receivers. Plain Node, no dependencies,
 * and nothing of the workbench. It is run by harness.mjs, on the frames that the plan has.
 *
 * It does only what the two files say. What they leave open, or what it cannot do, is listed in `leftOut`.
 */
import { createHash } from 'node:crypto';
import { encode, readFile, run } from './harness.mjs';

/** A read rate for an LRU that has none, so that a source that stops is seen to be stale. */
const READ_HZ = 100;
const ROUNDING = 1e-9;

/** The two files, checked against each other. Refuses a plan that is not ready, and one made for another file. */
export function readPlan(planText, simulationBytes) {
  const plan = JSON.parse(planText);
  if (plan.format !== 'icd-workbench-connections') throw new Error('This is not a connection plan made by ICD Workbench.');
  if (plan.formatVersion !== 1) throw new Error(`The plan has format version ${plan.formatVersion}, and this program reads version 1.`);
  if (plan.ready !== true) throw new Error(`The plan is not ready, so it is not run:\n${plan.diagnostics.filter((d) => d.level === 'error').map((d) => `- ${d.message}`).join('\n')}`);
  const file = readFile(Buffer.from(simulationBytes).toString('utf8'));
  const found = createHash('sha256').update(simulationBytes).digest('hex');
  const make = 'Make both from the same source with the same version, the file for simulation for the whole system.';
  if (found !== plan.simulationFile.sha256) throw new Error(`The plan goes with another file for simulation: it names ${plan.simulationFile.sha256.slice(0, 12)}, and this one is ${found.slice(0, 12)}. ${make}`);
  if (file.source.checksum !== plan.source.checksum) throw new Error(`The plan and the file for simulation are of different designs. ${make}`);
  return { file, plan };
}

/** The cells of one line of CSV. A cell in quotes may hold commas. */
const cells = (line) => [...line.matchAll(/(?:^|,)\s*("(?:[^"]|"")*"|[^,]*)/g)].map(([, x]) => (x.startsWith('"') ? x.slice(1, x.lastIndexOf('"')).replaceAll('""', '"') : x.trim()));

/**
 * A table of values as CSV: the columns lru, variable and value, and if wanted time_ms and unit. `variable` is the path
 * or the ID of the plan. A value is a number, true, false or invalid, and holds from its time until the next.
 */
export function readTable(text) {
  const [head, ...lines] = text.split(/\r?\n/).filter((line) => line.trim());
  const columns = cells(head ?? '');
  for (const needed of ['lru', 'variable', 'value']) if (!columns.includes(needed)) throw new Error(`The table has no column "${needed}".`);
  return lines.map((line) => {
    const row = Object.fromEntries(cells(line).map((x, i) => [columns[i], x]));
    const tMs = Number(row.time_ms || 0);
    const value = row.value === 'invalid' ? null : row.value === 'true' ? true : row.value === 'false' ? false : Number(row.value);
    if (!(tMs >= 0) || (typeof value === 'number' && (!row.value?.trim() || !Number.isFinite(value)))) throw new Error(`This line of the table has no time or value that can be read: ${line}`);
    return { tMs, lru: row.lru, variable: row.variable, value, ...(row.unit ? { unit: row.unit } : {}) };
  });
}

const onLine = (line, x) => (line && typeof x !== 'boolean' ? Number(x) * line.scale + line.offset : x);

/** A value that the field takes, for a field that nothing fills. It is never written to a receiver. */
function placeholder(encoding, field) {
  if (field.raw.kind !== 'float' && field.invalid.length) return null;
  const from = field.values ? field.values[0].count : field.raw.kind === 'float' ? field.limits?.min ?? 0
    : field.range?.from ?? (field.raw.kind === 'signed' ? -(2 ** (field.bits.length - 1)) : 0);
  return Number(from) * field.scale + field.offset;
}

/** Why a value cannot be sent in a field, or undefined. The rules of the field are those of the harness. */
function refusal(encoding, field, signal, value) {
  if (typeof value === 'number') {
    const slack = ROUNDING * Math.max(1, Math.abs(value));
    if ((signal.min !== null && signal.min !== undefined && value < signal.min - slack) || (signal.max !== null && signal.max !== undefined && value > signal.max + slack)) {
      return `is ${value} ${signal.unit ?? ''} in the ICD unit, out of the range ${signal.min} to ${signal.max} of ${signal.name}`;
    }
  }
  try {
    encode({ bytes: encoding.bytes, fields: [field] }, undefined, { [field.name]: value });
  } catch (e) {
    return `cannot be sent: ${e.message}`;
  }
  return undefined;
}

/** The frames of the plan that can be run, and why the rest of the plan is left out. */
function parts(file, plan) {
  const leftOut = new Set();
  const names = new Map(plan.lrus.map((l) => [l.id, l.name]));
  const signals = new Map(file.signals.map((s) => [s.id, s.name]));
  const key = (transmission, frame) => `${transmission} ${frame}`;

  const sent = new Map();
  for (const f of plan.frames) {
    const who = `${f.frame} of ${names.get(f.lru)}`;
    if (f.channel) { leftOut.add(`Analog channel ${who}: the file for simulation has no channels, and this example converts none.`); continue; }
    const frame = file.transmissions.find((t) => t.id === f.transmission)?.frames.find((x) => x.id === f.frame);
    if (!frame?.encoding) { leftOut.add(`Frame ${who}: the file for simulation has no encoding for it.`); continue; }
    sent.set(key(f.transmission, f.frame), f);
    for (const x of f.fields) if (!x.variable) leftOut.add(`${signals.get(x.signal) ?? x.signal} in ${who}: the plan names no variable that fills it, so no receiver is given it.`);
  }

  for (const e of plan.external) leftOut.add(`Real hardware: ${names.get(e.lru)} ${e.direction} ${e.frames.join(', ')} at port ${e.port} on bus ${e.bus}. It is not simulated.`);
  const deliveries = [];
  for (const d of plan.deliveries) {
    if (d.external) continue;
    const who = `${d.frame} to ${names.get(d.lru)}`;
    if (sent.has(key(d.transmission, d.frame))) deliveries.push(d);
    else leftOut.add(`Delivery of ${who}: this program does not send that frame, so nothing is written from it.`);
  }

  if (plan.notInPlan?.discretes.length) leftOut.add(`Discretes, which are not in the plan: ${plan.notInPlan.discretes.join(', ')}.`);
  leftOut.add('Not checked: the targets and bindings behind the plan, whether the software has the variables, their types, and what observers record.');
  return { sent, deliveries, leftOut: [...leftOut], key };
}

/**
 * Runs the plan for some time. `rows` is the table of values. The options are those of `run` in harness.mjs, without
 * `values`. Gives `writes`, what would be written into the receivers' variables; `problems`, the values that could not
 * be sent; `sent`, the frames; `leftOut`; and `assumptions`.
 */
export function runPlan(file, plan, rows, options = {}) {
  const { sent, deliveries, leftOut, key } = parts(file, plan);
  const variables = new Map(plan.variables.map((v) => [v.id, v]));

  // The rows of the table, by the variable of the plan that they give.
  const given = new Map();
  for (const row of [...rows].sort((a, b) => a.tMs - b.tMs)) {
    const lru = plan.lrus.find((l) => l.id === row.lru || l.name === row.lru);
    const meant = plan.variables.filter((v) => v.access === 'read' && v.lru === lru?.id && (v.id === row.variable || v.path === row.variable));
    if (!meant.length) throw new Error(`The table gives ${row.variable} of ${row.lru}, and the plan reads no such variable.`);
    for (const v of meant) given.set(v.id, [...(given.get(v.id) ?? []), row]);
  }

  const problems = new Map();
  const report = (v, row, tMs, text) => {
    const k = `${v.id} ${row?.tMs} ${text}`;
    const lru = plan.lrus.find((l) => l.id === v.lru).name;
    if (!problems.has(k)) problems.set(k, { tMs, lru, variable: v.path, message: `${lru} ${v.path} ${text}.` });
  };
  /** By transmission and frame: the event whose values were made last, and whether one of them could not be. */
  const made = new Map();
  const values = (e, signal) => {
    const at = key(e.transmission, e.frame.id);
    if (made.get(at)?.e !== e) made.set(at, { e, bad: false });
    const { encoding } = e.frame;
    const field = encoding.fields.find((f) => f.signalId === signal.id);
    const v = variables.get(sent.get(at).fields.find((x) => x.signal === signal.id)?.variable);
    if (!field) return null;
    if (!v) return placeholder(encoding, field);
    const no = (row, text) => { report(v, row, e.tMs, text); made.get(at).bad = true; return placeholder(encoding, field); };
    const row = given.get(v.id)?.findLast((x) => x.tMs <= e.tMs);
    if (!row) return no(row, 'has no value in the table');
    if (row.unit !== undefined && row.unit !== v.unit) return no(row, `is given in ${row.unit}, and the plan reads it in ${v.unit ?? 'no unit'}`);
    if (row.value === null) return field.raw.kind !== 'float' && field.invalid.length ? null : no(row, 'is invalid, and its field cannot say so');
    const value = signal.type === 'bool' ? !!row.value : onLine(v.toIcd, row.value);
    const why = refusal(encoding, field, signal, value);
    return why ? no(row, why) : value;
  };

  // The file with the frames of the plan only, and the subscriptions that are delivered to software.
  const assumed = new Set();
  const paths = new Set(deliveries.map((d) => `${d.subscription} ${d.transmission}`));
  const part = {
    ...file,
    lrus: file.lrus.map((l) => {
      if (l.sampling?.rateHz || !deliveries.some((d) => d.lru === l.id)) return l;
      assumed.add(`Reads ${READ_HZ} times a second, because its rate is not known: ${l.name}.`);
      return { ...l, sampling: { ...l.sampling, rateHz: READ_HZ } };
    }),
    transmissions: file.transmissions.map((t) => ({ ...t, frames: t.frames.filter((f) => sent.has(key(t.id, f.id))) })),
    subscriptions: file.subscriptions.map((s) => ({ ...s, paths: s.paths.filter((p) => paths.has(`${s.id} ${p.transmission}`)) })).filter((s) => s.paths.length),
  };
  const result = run(part, { ...options, values, drop: (e) => !!made.get(key(e.transmission, e.frame.id))?.bad || !!options.drop?.(e) });

  // What each receiver writes, by subscription and signal, where something fills the field at the sender.
  const writing = new Map();
  for (const d of deliveries) for (const w of d.writes) {
    const filled = sent.get(key(d.transmission, d.frame)).fields.find((x) => x.signal === w.signal)?.variable;
    if (filled) writing.set(`${d.subscription} ${w.signal}`, variables.get(w.variable));
  }
  const names = new Map(plan.lrus.map((l) => [l.id, l.name]));
  const writes = result.reads.flatMap((r) => {
    const v = writing.get(`${r.subscription} ${r.signal}`);
    if (!v || r.state === 'none') return [];
    return [{ tMs: r.tMs, lru: names.get(v.lru), variable: v.path, value: r.value === null ? null : onLine(v.fromIcd, r.value), ...(v.unit ? { unit: v.unit } : {}), state: r.state, ...(r.ageMs === undefined ? {} : { ageMs: r.ageMs }) }];
  });

  return {
    writes,
    problems: [...problems.values()],
    sent: result.sent,
    leftOut,
    assumptions: [...result.assumptions.filter((a) => !a.startsWith('Values are made up')), ...assumed, 'A frame with a value that is missing or cannot be sent is not sent.'],
  };
}
