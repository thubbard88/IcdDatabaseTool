/**
 * An example of a reader of the file for simulation (docs/simulation.md): it drives a sender and a receiver for every
 * message in simulated time. Plain Node, no dependencies, and nothing of the workbench. The same file and options give
 * the same result.
 *
 * It is a start for a harness of your own, not a model of a bus: frames never wait for each other, and what the file does
 * not say is assumed, and listed in `assumptions`. Nothing it gives is a bound or a test result.
 */

const EPSILON = 1e-9;

/** Reads the text of a file, and refuses one that this program does not understand. */
export function readFile(text) {
  const file = JSON.parse(text);
  if (file.format !== 'icd-workbench-simulation') throw new Error('This is not a file for simulation made by ICD Workbench.');
  if (file.formatVersion !== 1) throw new Error(`The file has format version ${file.formatVersion}, and this program reads version 1.`);
  return file;
}

// ---------------------------------------------------------------------------
// Values and bytes, by the rules in docs/wire-codecs.md. A value that is not valid is null, and a whole number that is
// too large for a number to hold exactly is a BigInt.

const roundAway = (x) => { const n = Math.trunc(x); return Math.abs(x - n) >= 0.5 ? n + Math.sign(x) : n; };
const inRanges = (ranges, n) => ranges.some((r) => n >= BigInt(r.from) && n <= BigInt(r.to));
const isNoValue = (f, n) => f.invalid.some((x) => BigInt(x) === n) || inRanges(f.reserved, n);
const lowest = (f) => (f.raw.kind === 'signed' ? -(2n ** BigInt(f.bits.length - 1)) : 0n);
const highest = (f) => 2n ** BigInt(f.raw.kind === 'signed' ? f.bits.length - 1 : f.bits.length) - 1n;

function countOf(f, value) {
  if (value === null) {
    if (!f.invalid.length) throw new Error(`${f.name} has no count that says "not valid".`);
    return BigInt(f.invalid[0]);
  }
  let n = value;
  if (typeof value !== 'bigint' || f.scale !== 1 || f.offset !== 0) {
    const x = roundAway((Number(value) - f.offset) / f.scale);
    if (!Number.isFinite(x)) throw new Error(`${f.name} is ${value}, which cannot be sent.`);
    n = BigInt(x);
  }
  const range = f.range ? [f.range] : [{ from: lowest(f), to: highest(f) }];
  if (!inRanges(range, n) || isNoValue(f, n) || (f.values && !f.values.some((v) => BigInt(v.count) === n))) throw new Error(`${f.name} is ${value}, which is out of range.`);
  return n;
}
function floatBits(f, value) {
  const raw = (value - f.offset) / f.scale;
  if (value === null || !Number.isFinite(raw) || (f.limits && (raw < f.limits.min || raw > f.limits.max))) throw new Error(`${f.name} is ${value}, which cannot be sent.`);
  const view = new DataView(new ArrayBuffer(8));
  if (f.bits.length === 32) { view.setFloat32(0, raw); return BigInt(view.getUint32(0)); }
  view.setFloat64(0, raw);
  return view.getBigUint64(0);
}
const ones = (word) => [...word.toString(2)].filter((x) => x === '1').length;

/** The bytes of a frame from the values of its fields, by name. In an ARINC 429 word the lowest bits are in the first byte. */
export function encode(encoding, address, values) {
  let word = 0n;
  const put = (bits, n) => bits.forEach((p, i) => { if ((n >> BigInt(i)) & 1n) word |= 1n << BigInt(p); });
  for (const f of encoding.fields) put(f.bits, f.raw.kind === 'float' ? floatBits(f, values[f.name]) : BigInt.asUintN(f.bits.length, countOf(f, values[f.name])));
  if (encoding.label) put(encoding.label, BigInt(address));
  if (encoding.parity && ones(word) % 2 !== (encoding.parity.kind === 'odd' ? 1 : 0)) word |= 1n << BigInt(encoding.parity.bit);
  return Uint8Array.from({ length: encoding.bytes }, (_, i) => Number((word >> BigInt(8 * i)) & 255n));
}

/** The values of the fields by name. Throws when the bytes are not such a frame. */
export function decode(encoding, bytes) {
  if (bytes.length !== encoding.bytes) throw new Error(`The frame has ${bytes.length} bytes, not ${encoding.bytes}.`);
  const word = bytes.reduce((n, b, i) => n | (BigInt(b) << BigInt(8 * i)), 0n);
  if (encoding.parity && ones(word) % 2 !== (encoding.parity.kind === 'odd' ? 1 : 0)) throw new Error('The parity is wrong.');
  return Object.fromEntries(encoding.fields.map((f) => {
    const bits = f.bits.reduce((n, p, i) => n | (((word >> BigInt(p)) & 1n) << BigInt(i)), 0n);
    if (f.raw.kind === 'float') {
      const view = new DataView(new ArrayBuffer(8));
      if (f.bits.length === 32) view.setUint32(0, Number(bits)); else view.setBigUint64(0, bits);
      const raw = f.bits.length === 32 ? view.getFloat32(0) : view.getFloat64(0);
      if (!Number.isFinite(raw) || (f.limits && (raw < f.limits.min || raw > f.limits.max))) throw new Error(`${f.name} is out of range.`);
      return [f.name, raw * f.scale + f.offset];
    }
    const n = f.raw.kind === 'signed' ? BigInt.asIntN(f.bits.length, bits) : bits;
    if (isNoValue(f, n)) return [f.name, null];
    if (f.values ? !f.values.some((v) => BigInt(v.count) === n) : f.range && !inRanges([f.range], n)) throw new Error(`${f.name} is out of range.`);
    if (f.value.kind === 'bool') return [f.name, n === 1n];
    const x = Number(n) * f.scale + f.offset;
    return [f.name, f.value.kind === 'real' || Number.isSafeInteger(x) ? x : n * BigInt(f.scale) + BigInt(f.offset)];
  }));
}

// ---------------------------------------------------------------------------

/** A value for a signal when the caller gives none: a slow ramp through its range, true, or its first value. */
function sampleValue(signal, tMs) {
  if (signal.type === 'bool') return true;
  if (signal.type === 'enum') return signal.values?.find((v) => !v.reserved)?.value ?? 0;
  const [min, max] = [signal.min ?? 0, signal.max ?? signal.min ?? 0];
  return min + ((max - min) * (tMs % 10_000)) / 10_000;
}

/**
 * Runs the file for some time. Every hook is optional, and is a function of what it is given only, or the result is not
 * repeatable. `e` has: tMs, n (counted from 0), message, source (ID of the LRU), transmission, bus and frame.
 *
 *   untilMs              how long, 1000 without it
 *   values(e, signal)    value of a signal as this LRU sends it; null for "not valid"
 *   drop(e)              true: this frame is lost
 *   freeze(e)            true: the frame is sent, with the values of the one before
 *   jitterMs(e)          how much later than its period says the frame is sent
 *   phaseMs(frame)       when the first frame is sent
 *   readPhaseMs(lru)     when the LRU reads first
 *   cuts                 wires that are open: [{ lru, port, fromMs, toMs }] or [{ bus, fromMs, toMs }], by ID
 *   onFrame(e, bytes)    called for each frame as it is sent: where a driver of a real bus goes
 *
 * Gives `sent`, `received` and `reads`. A read is one signal of one subscription, so of one source, with its state:
 *   none      nothing has arrived yet
 *   ok        a value
 *   unjudged  a value, but the file does not say after what time it is stale, so it can be of any age
 *   invalid   the last frame says that the value is not valid
 *   stale     not refreshed for longer than the ICD allows
 */
export function run(file, options = {}) {
  const { untilMs = 1000, cuts = [], onFrame } = options;
  /** By what is assumed, for which records. */
  const assumed = new Map();
  const assume = (text, name) => { const names = assumed.get(text) ?? new Set(); assumed.set(text, names); if (name) names.add(name); };
  const byId = (list) => new Map(list.map((x) => [x.id, x]));
  const [lrus, signals, messages, transmissions] = [file.lrus, file.signals, file.messages, file.transmissions].map(byId);

  const during = (c, tMs) => tMs >= (c.fromMs ?? 0) && tMs < (c.toMs ?? Infinity);
  const portCut = (ref, tMs) => cuts.some((c) => c.lru === ref.lru && c.port === ref.port && during(c, tMs));
  const busCut = (bus, tMs) => cuts.some((c) => c.bus === bus && during(c, tMs));
  for (const c of cuts) {
    const known = c.bus ? file.buses.some((b) => b.id === c.bus) : lrus.get(c.lru)?.ports.some((x) => x.id === c.port);
    if (!known) throw new Error(`There is no ${c.bus ? `bus ${c.bus}` : `port ${c.port} of ${c.lru}`} in the file.`);
  }

  assume('Frames do not wait for each other. Each takes the time of its own transmission');
  if (!options.phaseMs) assume('Every frame is first sent at 0 ms');
  if (!options.readPhaseMs) assume('Every LRU reads first at 0 ms');
  if (!options.jitterMs) assume('Frames are sent without jitter');
  if (!options.values) assume('Values are made up');

  // The sender of each frame.
  const sent = [];
  const arrivals = [];
  for (const transmission of file.transmissions) for (const frame of transmission.frames) {
    const message = messages.get(transmission.message);
    const { encoding } = frame;
    if (frame.rateHz === null || frame.signals === null || message.publisher === null) { assume('Not sent, because the rate, the signals or the publisher is not known', frame.id); continue; }
    if (!transmission.from.length) { assume('Not sent, because no port of the publisher can send it', frame.id); continue; }
    if (!encoding) assume('Values arrive as they were sent, because the encoding is not known', frame.id);
    if (!frame.busTime) assume('Takes no time on the bus, because the length is not known', frame.id);
    const filler = (encoding?.fields ?? []).filter((f) => !frame.signals.includes(f.signalId));
    for (const f of filler) assume('Sent as the lowest count that is allowed, because it is no signal', `${f.name} of ${frame.id}`);

    let last;
    for (let n = 0; ; n++) {
      const plannedMs = (options.phaseMs?.(frame) ?? 0) + (n * 1000) / frame.rateHz;
      if (plannedMs > untilMs) break;
      const e = { tMs: plannedMs, n, message, source: message.publisher, transmission: transmission.id, bus: transmission.bus, frame };
      e.tMs += options.jitterMs?.(e) ?? 0;
      if (!last || !options.freeze?.(e)) {
        last = { madeMs: e.tMs, values: Object.fromEntries(frame.signals.map((id) => [id, options.values ? options.values(e, signals.get(id)) : sampleValue(signals.get(id), e.tMs)])) };
      }
      const bytes = encoding && encode(encoding, frame.address?.number, Object.fromEntries(encoding.fields.map((f) => [f.name, frame.signals.includes(f.signalId) ? last.values[f.signalId]
        : f.values ? f.values[0].count : Number(f.range?.from ?? (f.raw.kind === 'float' ? f.limits?.min ?? 0 : lowest(f))) * f.scale + f.offset])));
      const lost = options.drop?.(e) ? 'dropped' : busCut(transmission.bus, e.tMs) || transmission.from.every((x) => portCut(x, e.tMs)) ? 'cut' : undefined;
      sent.push({ tMs: e.tMs, frame: frame.id, message: message.id, source: e.source, bus: e.bus, ...(bytes ? { bytes } : {}), ...(lost ? { lost } : {}) });
      onFrame?.(e, bytes);
      if (!lost) arrivals.push({ tMs: e.tMs + (frame.busTime?.transmissionMs ?? 0), order: arrivals.length, sentMs: e.tMs, madeMs: last.madeMs, transmission: transmission.id, frame, bytes, values: last.values });
    }
  }
  arrivals.sort((a, b) => a.tMs - b.tMs || a.order - b.order);

  // Each LRU reads at its own rate. One without a rate reads whenever something arrives.
  const reading = file.subscriptions.map((subscription, order) => {
    const lru = lrus.get(subscription.lru);
    const message = messages.get(subscription.message);
    const rateHz = lru.sampling?.rateHz ?? null;
    if (rateHz === null) assume('Reads whenever a frame arrives, because its rate is not known', lru.name);
    if (lru.sampling?.method?.id !== 'zoh') assume('Uses the last value, whatever its sampling method is', lru.name);
    for (const id of message.signals) {
      const s = signals.get(id);
      if (s.stale.afterMs === null) assume('Never becomes stale, because the file does not say when', s.name);
      if (s.loss.use === null) assume('Has no value when it is lost, because the file does not say what to use', s.name);
    }
    return { subscription, lru, message, order, rateHz, cells: new Map(message.signals.map((id) => [id, {}])), next: 0 };
  });

  const received = [];
  const reads = [];
  const read = (r, tMs) => {
    for (const [id, cell] of r.cells) {
      const { stale, loss } = signals.get(id);
      const isStale = stale.afterMs !== null && tMs - (cell.arrivedMs ?? 0) > stale.afterMs + EPSILON;
      const state = isStale ? 'stale' : cell.arrivedMs === undefined ? 'none' : cell.value === null ? 'invalid' : stale.afterMs === null ? 'unjudged' : 'ok';
      const value = state === 'ok' || state === 'unjudged' ? cell.value : state === 'none' || loss.use === null ? null : loss.use.action === 'hold' ? cell.lastValid ?? null : loss.use.action === 'value' ? loss.use.value : null;
      reads.push({ tMs, lru: r.lru.id, subscription: r.subscription.id, source: r.subscription.source, signal: id, state, value, ...(cell.madeMs === undefined ? {} : { ageMs: tMs - cell.madeMs }) });
    }
  };
  const timeOf = (r) => (options.readPhaseMs?.(r.lru) ?? 0) + (r.next * 1000) / r.rateHz;
  /** Every read that is due before this moment, in the order of time. What arrives at the moment of a read is in it. */
  const readUntil = (tMs) => {
    for (;;) {
      const due = reading.filter((r) => r.rateHz !== null && timeOf(r) <= untilMs && timeOf(r) < tMs).sort((a, b) => timeOf(a) - timeOf(b) || a.order - b.order)[0];
      if (!due) return;
      read(due, timeOf(due));
      due.next++;
    }
  };
  for (const a of arrivals.filter((x) => x.tMs <= untilMs)) {
    readUntil(a.tMs);
    const { bus } = transmissions.get(a.transmission);
    for (const r of reading) {
      const path = r.subscription.paths.find((x) => x.transmission === a.transmission);
      if (!path || busCut(bus, a.tMs) || path.to.every((x) => portCut(x, a.tMs)) || path.from.every((x) => portCut(x, a.sentMs))) continue;
      const fields = a.bytes && decode(a.frame.encoding, a.bytes);
      for (const id of a.frame.signals) {
        const cell = r.cells.get(id);
        if (!cell) continue;
        const field = fields && a.frame.encoding.fields.find((f) => f.signalId === id);
        cell.value = field ? fields[field.name] : a.values[id];
        if (cell.value !== null) cell.lastValid = cell.value;
        Object.assign(cell, { arrivedMs: a.tMs, madeMs: a.madeMs });
      }
      received.push({ tMs: a.tMs, frame: a.frame.id, subscription: r.subscription.id, lru: r.lru.id, source: r.subscription.source });
      if (r.rateHz === null) read(r, a.tMs);
    }
  }
  readUntil(Infinity);
  return { sent, received, reads, assumptions: [...assumed].map(([text, names]) => (names.size ? `${text}: ${[...names].join(', ')}.` : `${text}.`)) };
}
