/**
 * The example reader of a connection plan (docs/connections.md): it takes the plan and the file for simulation, reads
 * the variables of the senders from a table of values, writes those of the receivers, and takes the samples of what
 * observers record. Plain Node, no dependencies,
 * and nothing of the workbench. It is run by harness.mjs, on the frames that the plan has.
 *
 * It does only what the two files say. What they leave open, or what it cannot do, is listed in `leftOut`.
 */
import { createHash } from 'node:crypto';
import { decode, encode, readFile, run } from './harness.mjs';

/** A read rate for an LRU that has none, so that a source that stops is seen to be stale. */
const READ_HZ = 100;
const ROUNDING = 1e-9;

/** The two files, checked against each other. Refuses a plan that is not ready, and one made for another file. */
export function readPlan(planText, simulationBytes) {
  const plan = JSON.parse(planText);
  if (plan.format !== 'icd-workbench-connections') throw new Error('This is not a connection plan made by ICD Workbench.');
  if (![2, 3].includes(plan.formatVersion)) throw new Error(`The plan has format version ${plan.formatVersion}, and this program reads versions 2 and 3.`);
  if (plan.ready !== true) throw new Error(`The plan is not ready, so it is not run:\n${plan.diagnostics.filter((d) => d.level === 'error' && !d.observer).map((d) => `- ${d.message}`).join('\n')}`);
  const file = readFile(Buffer.from(simulationBytes).toString('utf8'));
  const found = createHash('sha256').update(simulationBytes).digest('hex');
  const make = 'Make both from the same source with the same version, the file for simulation for the whole system.';
  if (found !== plan.simulationFile.sha256) throw new Error(`The plan goes with another file for simulation: it names ${plan.simulationFile.sha256.slice(0, 12)}, and this one is ${found.slice(0, 12)}. ${make}`);
  if (file.source.checksum !== plan.source.checksum) throw new Error(`The plan and the file for simulation are of different designs. ${make}`);
  checkDiscretes(plan);
  return { file, plan };
}

/** A discrete names LRUs and targets of the plan, and one that is called complete has a variable at each end that is software. */
function checkDiscretes(plan) {
  const lrus = new Map(plan.lrus.map((l) => [l.id, l]));
  const targets = new Set(plan.targets.map((t) => t.id));
  for (const d of plan.discretes ?? []) {
    const no = (why) => { throw new Error(`The discrete ${d.discrete} of the plan ${why}.`); };
    if (!lrus.has(d.from) || !lrus.has(d.to)) no('joins an LRU that the plan does not have');
    if ([...d.variables, ...d.observed].some((v) => !targets.has(v.target) || (v.lru !== d.from && v.lru !== d.to))) no('names a target or an LRU that is not its own');
    if (d.complete && [d.from, d.to].some((id) => lrus.get(id).runs === 'off' || (lrus.get(id).runs === 'software' && !d.variables.some((v) => v.lru === id)))) no('is called complete, and an end of it has no variable');
  }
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
    const who = `${d.frame} to ${names.get(d.lru)} at port ${d.port}`;
    if (sent.has(key(d.transmission, d.frame))) deliveries.push(d);
    else leftOut.add(`Delivery of ${who}: this program does not send that frame, so nothing is written from it.`);
  }

  for (const d of plan.discretes ?? []) {
    if (d.complete) continue;
    const without = d.unnamed.map((x) => `the end at ${names.get(x.lru)} has no variable${x.reason === 'not-stored' ? ', and none can be stored for it yet' : ''}`);
    leftOut.add(`Discrete ${d.discrete}, which is not complete: ${without.join(' and ') || 'see the diagnostics of the plan'}.`);
  }
  if (plan.notInPlan?.discretes.length) leftOut.add(`Discretes, which are not in the plan: ${plan.notInPlan.discretes.join(', ')}.`);
  leftOut.add('Not checked: the targets and bindings behind the plan, whether the software has the variables, their types, and whether a recorder is wired to the bus it reads from.');
  return { sent, deliveries, leftOut: [...leftOut], key };
}

/** ICD value = variable × scale + offset, the other way. */
const toVariable = (line, x) => (line && typeof x !== 'boolean' ? (Number(x) - line.offset) / line.scale : x);

/**
 * What an observer records of one value: the latest value at its own rate or at each update, with the time and validity
 * of that value. A repeated sample has the time of the first. A value that is older than the signal may be is stale, and
 * is never given as fresh. Nothing is changed by it.
 */
function samples(o, updates, staleAfterMs, untilMs) {
  const taken = (tMs, u) => {
    const stale = staleAfterMs !== null && tMs - u.tMs > staleAfterMs + ROUNDING;
    const state = stale ? 'stale' : u.state ?? (u.value === null ? 'invalid' : staleAfterMs === null ? 'unjudged' : 'ok');
    return { tMs, sampleMs: u.madeMs, value: u.value, state };
  };
  if (o.sample === 'update') return updates.map((u) => taken(u.tMs, u));
  const out = [];
  let next = 0;
  for (let n = 0; ; n++) {
    const tMs = (n * 1000) / o.sample.rateHz;
    if (tMs > untilMs) return out;
    while (next < updates.length && updates[next].tMs <= tMs) next++;
    if (next) out.push(taken(tMs, updates[next - 1]));
  }
}

/**
 * The samples of every observation. From the wire: the frames that were not lost. Inside a sender: its variable, each
 * time a frame takes it. Inside a receiver: what is written into its variable.
 */
function records({ file, plan, events, sentLog, written, given, sent, key, untilMs, freeze, leftOut }) {
  const names = new Map(plan.lrus.map((l) => [l.id, l.name]));
  const targets = new Map(plan.targets.map((t) => [t.id, t.key]));
  const signals = new Map(file.signals.map((s) => [s.id, s]));
  return plan.observations.flatMap((o) => {
    const signal = signals.get(o.signal);
    const who = `What ${targets.get(o.target)} records as ${o.path}`;
    let updates = [];
    if (o.channel && o.point === 'wire') { leftOut.push(`${who}: it is taken from an analog channel, which this example does not run.`); return []; }
    if (o.point === 'wire') {
      events.forEach((e, i) => {
        if (e.transmission !== o.transmission || e.frame.id !== o.frame || sentLog[i].lost) return;
        const field = e.frame.encoding?.fields.find((f) => f.signalId === o.signal);
        const bytes = sentLog[i].bytes;
        const filled = sent.get(key(o.transmission, o.frame))?.fields.find((x) => x.signal === o.signal)?.variable;
        if (field && bytes && filled) updates.push({ tMs: e.tMs, madeMs: e.tMs, value: decode(e.frame.encoding, bytes)[field.name] });
      });
    } else if (o.subscription) {
      // The receiver's variable, back to the ICD value.
      updates = written.filter((w) => w.id === o.reads.id && w.signal === o.signal)
        .map((w) => ({ tMs: w.tMs, madeMs: w.tMs - (w.ageMs ?? 0), value: w.value === null ? null : onLine(o.reads.toIcd, w.value), state: w.state }));
    } else {
      // The sender's variable as the table has it, in the ICD unit: when each frame takes it, and where none does, as the table changes.
      const rows = given.get(o.reads.id) ?? [];
      const carrying = events.filter((e) => e.source === o.lru && e.frame.id === o.frame);
      let last;
      updates = (carrying.length ? carrying : rows.map((r) => ({ tMs: r.tMs }))).flatMap((e) => {
        const row = rows.findLast((r) => r.tMs <= e.tMs);
        if (!row) return [];
        if (!last || !freeze?.(e)) last = { madeMs: e.tMs, value: row.value === null ? null : onLine(o.reads.toIcd, row.value) };
        return [{ tMs: e.tMs, ...last }];
      });
    }
    // A number of the ICD into the recorder's unit. A yes or no is recorded as it is.
    return samples(o, updates, signal.stale.afterMs, untilMs).map((s) => ({
      ...s, observation: o.id, target: targets.get(o.target), lru: names.get(o.lru), variable: o.path,
      value: s.value === null ? null : signal.type === 'bool' ? !!s.value : toVariable(o.fromIcd && { scale: 1 / o.fromIcd.scale, offset: -o.fromIcd.offset / o.fromIcd.scale }, s.value),
      ...(o.unit ? { unit: o.unit } : {}),
    }));
  });
}

/**
 * What the discretes carry, each change as the table has it: a value is true or false and no wire is simulated, so it
 * goes unchanged from the variable of the sender to that of the receiver and to what records it.
 */
function discreteRuns(plan, given) {
  const names = new Map(plan.lrus.map((l) => [l.id, l.name]));
  const targets = new Map(plan.targets.map((t) => [t.id, t.key]));
  const writes = [];
  const records = [];
  for (const d of plan.discretes ?? []) {
    const read = d.variables.find((v) => v.access === 'read');
    const rows = (read && given.get(read.id)) ?? [];
    const updates = rows.map((r) => ({ tMs: r.tMs, madeMs: r.tMs, value: r.value === null ? null : !!r.value }));
    const write = d.variables.find((v) => v.access === 'write');
    if (write) writes.push(...updates.map((u) => ({ tMs: u.tMs, lru: names.get(write.lru), variable: write.path, value: u.value, state: u.value === null ? 'invalid' : 'ok' })));
    for (const o of d.observed) {
      records.push(...samples(o, updates, null, rows.at(-1)?.tMs ?? 0).map((s) => ({ ...s, observation: o.id, target: targets.get(o.target), lru: names.get(o.lru), variable: o.path })));
    }
  }
  return { writes, records };
}

/**
 * Runs the plan for some time. `rows` is the table of values. The options are those of `run` in harness.mjs, without
 * `values`. Gives `writes`, what would be written into the receivers' variables; `problems`, the values that could not
 * be sent; `sent`, the frames; `records`, the samples of what observers record; `leftOut`; and `assumptions`.
 */
export function runPlan(file, plan, rows, options = {}) {
  const { sent, deliveries, leftOut, key } = parts(file, plan);
  const variables = new Map(plan.variables.map((v) => [v.id, v]));

  // The rows of the table, by the variable of the plan that they give.
  const given = new Map();
  for (const row of [...rows].sort((a, b) => a.tMs - b.tMs)) {
    const lru = plan.lrus.find((l) => l.id === row.lru || l.name === row.lru);
    // A variable that only a recorder reads can be given too.
    const read = [...plan.variables.filter((v) => v.access === 'read'), ...(plan.discretes ?? []).flatMap((d) => d.variables.filter((v) => v.access === 'read')), ...plan.observations.filter((o) => o.reads && !o.subscription && !variables.has(o.reads.id)).map((o) => ({ ...o.reads, lru: o.lru }))];
    const meant = [...new Map(read.filter((v) => v.lru === lru?.id && (v.id === row.variable || v.path === row.variable)).map((v) => [v.id, v])).values()];
    if (!meant.length) throw new Error(`The table gives ${row.variable} of ${row.lru}, and the plan reads no such variable.`);
    for (const v of meant) given.set(v.id, [...(given.get(v.id) ?? []), row]);
  }

  const problems = new Map();
  const report = (v, row, tMs, text) => {
    const k = `${v.id} ${row?.tMs} ${text}`;
    const lru = plan.lrus.find((l) => l.id === v.lru).name;
    if (!problems.has(k)) problems.set(k, { tMs, lru, variable: v.path, message: `${lru} ${v.path} ${text}.` });
  };
  /** By frame: the event whose values were made last, and whether one of them could not be. */
  const made = new Map();
  const values = (e, signal) => {
    const at = e.frame.id;
    if (made.get(at)?.e !== e) made.set(at, { e, bad: false });
    const { encoding } = e.frame;
    const field = encoding.fields.find((f) => f.signalId === signal.id);
    const v = variables.get(sent.get(key(transmissionOf.get(at), at)).fields.find((x) => x.signal === signal.id)?.variable);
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

  // The file with the frames of the plan only, and what is delivered to software. Each delivery is read by itself: a
  // value that comes by two paths is written into two variables, and one that is lost is not filled from the other. So
  // each frame is a transmission of its own here, and each delivery a subscription to the signals that it writes.
  const assumed = new Set();
  const reading = new Map(deliveries.map((d) => [JSON.stringify([d.subscription, d.frame, d.port]), d]));
  const transmissionOf = new Map(plan.frames.map((f) => [f.frame, f.transmission]));
  const subscriptions = [...reading].flatMap(([id, d]) => {
    const s = file.subscriptions.find((x) => x.id === d.subscription);
    const path = s?.paths.find((x) => x.transmission === d.transmission);
    if (!path) return [];
    return [{ ...s, id, message: id, paths: [{ ...path, transmission: d.frame, to: path.to.filter((x) => x.port === d.port) }] }];
  });
  const messages = subscriptions.map((s) => {
    const d = reading.get(s.id);
    return { ...file.messages.find((m) => m.id === file.subscriptions.find((x) => x.id === d.subscription).message), id: s.id, signals: d.writes.map((w) => w.signal) };
  });
  const part = {
    ...file,
    lrus: file.lrus.map((l) => {
      if (l.sampling?.rateHz || !deliveries.some((d) => d.lru === l.id)) return l;
      assumed.add(`Reads ${READ_HZ} times a second, because its rate is not known: ${l.name}.`);
      return { ...l, sampling: { ...l.sampling, rateHz: READ_HZ } };
    }),
    messages: [...file.messages, ...messages],
    transmissions: file.transmissions.flatMap((t) => t.frames.filter((f) => sent.has(key(t.id, f.id))).map((f) => ({ ...t, id: f.id, frames: [f] }))),
    subscriptions,
  };
  const events = [];
  // Outside, a frame is of the transmission that the files name.
  const named = (e) => ({ ...e, transmission: transmissionOf.get(e.frame.id) });
  const hooks = Object.fromEntries(['drop', 'freeze', 'jitterMs'].filter((k) => options[k]).map((k) => [k, (e) => options[k](named(e))]));
  const onFrame = (e, bytes) => { events.push(named(e)); options.onFrame?.(named(e), bytes); };
  const result = run(part, { ...options, ...hooks, values, onFrame, drop: (e) => !!made.get(e.frame.id)?.bad || !!hooks.drop?.(e) });

  // What each receiver writes, by delivery and signal, where something fills the field at the sender.
  const writing = new Map();
  for (const [id, d] of reading) for (const w of d.writes) {
    const filled = sent.get(key(d.transmission, d.frame)).fields.find((x) => x.signal === w.signal)?.variable;
    if (filled) writing.set(`${id} ${w.signal}`, variables.get(w.variable));
  }
  const names = new Map(plan.lrus.map((l) => [l.id, l.name]));
  const writes = result.reads.flatMap((r) => {
    const v = writing.get(`${r.subscription} ${r.signal}`);
    if (!v || r.state === 'none') return [];
    return [{ tMs: r.tMs, lru: names.get(v.lru), variable: v.path, value: r.value === null ? null : onLine(v.fromIcd, r.value), ...(v.unit ? { unit: v.unit } : {}), state: r.state, ...(r.ageMs === undefined ? {} : { ageMs: r.ageMs }) }];
  });

  const written = result.reads.flatMap((r) => {
    const v = writing.get(`${r.subscription} ${r.signal}`);
    if (!v || r.state === 'none') return [];
    return [{ id: v.id, signal: r.signal, tMs: r.tMs, ageMs: r.ageMs, state: r.state, value: r.value === null ? null : onLine(v.fromIcd, r.value) }];
  });
  const unrecorded = [];
  const recorded = records({ file, plan, events, sentLog: result.sent, written, given, sent, key, untilMs: options.untilMs ?? 1000, freeze: options.freeze, leftOut: unrecorded });

  const discrete = discreteRuns(plan, given);
  return {
    records: [...recorded, ...discrete.records],
    writes: [...writes, ...discrete.writes],
    problems: [...problems.values()],
    sent: result.sent,
    leftOut: [...leftOut, ...new Set(unrecorded)],
    assumptions: [...result.assumptions.filter((a) => !a.startsWith('Values are made up')), ...assumed, 'A frame with a value that is missing or cannot be sent is not sent.'],
  };
}
