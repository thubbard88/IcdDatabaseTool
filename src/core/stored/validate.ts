import { builtInProtocols } from '../protocols';
import type { InstanceDesign } from '../instances/types';
import type { Project } from '../model/types';

/**
 * Runtime checks on what was read from storage. A shape that the screens could
 * not handle is refused; a reference that leads nowhere, or a missing value
 * the user can fill in, is reported by `referenceProblems` and stays editable.
 */

export interface ShapeProblem {
  /** "[3].rateHz" */
  path: string;
  expected: string;
  actual: string;
}

/** With `strict`, a field that is not known is a problem too. With `quick`, only whether there is a problem counts, and no path is put together. */
type Found = ShapeProblem[] & { strict?: true; quick?: true };
/** What a check asks for, as data, for the server of a governed project (postgresProtection.ts), which has to refuse what could not be read here. */
export type Shape = 'text' | 'key' | 'number' | 'bool' | 'any' | 'path' | 'subject' | 'ownParts' | { oneOf: string[] } | { like: string } | { is: number | boolean } | { list: Shape } | { tuple: number } | { map: Shape } | { all: Shape[] }
  | { must: Record<string, Shape>; may: Record<string, Shape> } | { revised: Shape } | { when: 'list' | { text: string } | { has: string } | { like: Record<string, string> }; then: Shape; else: Shape };
type Check = ((value: unknown, path: string, out: Found) => void) & { shape: Shape };
const check = (shape: Shape, of: (value: unknown, path: string, out: Found) => void): Check => Object.assign(of, { shape });

export function describe(v: unknown): string {
  if (v === undefined) return 'nothing';
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'a list';
  if (typeof v === 'object') return 'an object';
  const text = JSON.stringify(v);
  return `${typeof v} ${text.length > 40 ? text.slice(0, 39) + '…' : text}`;
}

const fail = (out: ShapeProblem[], path: string, expected: string, v: unknown) => void out.push({ path, expected, actual: describe(v) });

const str = check('text', (v, path, out) => { if (typeof v !== 'string') fail(out, path, 'text', v); });
const key = check('key', (v, path, out) => { if (typeof v !== 'string' || v === '') fail(out, path, 'non-empty text', v); });
const num = check('number', (v, path, out) => { if (typeof v !== 'number' || !Number.isFinite(v)) fail(out, path, 'a number', v); });
const bool = check('bool', (v, path, out) => { if (typeof v !== 'boolean') fail(out, path, 'true or false', v); });
/** A field that is there or not, and says nothing else. The other value would say the same as no field, in a second way. */
const only = (is: boolean) => check({ is }, (v, path, out) => { if (v !== is) fail(out, path, `${is}, or no such field`, v); });
const any = check('any', () => {});
const oneOf = (...xs: string[]) => check({ oneOf: xs }, (v, path, out) => { if (typeof v !== 'string' || !xs.includes(v)) fail(out, path, `one of ${xs.map((x) => JSON.stringify(x)).join(', ')}`, v); });
const list = (item: Check) => check({ list: item.shape }, (v, path, out) => {
  if (!Array.isArray(v)) return fail(out, path, 'a list', v);
  v.forEach((x, i) => item(x, out.quick ? path : `${path}[${i}]`, out));
});
const tuple = (n: number) => check({ tuple: n }, (v, path, out) => {
  if (!Array.isArray(v) || v.length !== n || v.some((x) => typeof x !== 'string')) fail(out, path, `a list of ${n} texts`, v);
});
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const shapesOf = (of: Record<string, Check>) => Object.fromEntries(Object.entries(of).map(([k, x]) => [k, x.shape]));
const obj = (required: Record<string, Check>, optional: Record<string, Check> = {}): Check => {
  const [always, sometimes] = [Object.entries(required), Object.entries(optional)];
  return check({ must: shapesOf(required), may: shapesOf(optional) }, (v, path, out) => {
    if (!isObj(v)) return fail(out, path, 'an object', v);
    const at = (k: string) => (out.quick ? path : path ? `${path}.${k}` : k);
    for (const [k, check] of always) check(v[k], at(k), out);
    for (const [k, check] of sometimes) if (v[k] !== undefined) check(v[k], at(k), out);
    if (out.strict) for (const k of Object.keys(v)) if (!Object.hasOwn(required, k) && !Object.hasOwn(optional, k)) fail(out, at(k), 'nothing, as this version does not know it', v[k]);
  });
};
const record = (item: Check) => check({ map: item.shape }, (v, path, out) => {
  if (!isObj(v)) return fail(out, path, 'an object', v);
  for (const [k, x] of Object.entries(v)) item(x, out.quick ? path : path ? `${path}.${k}` : k, out);
});
/** `list`: it is one. `text`: it is this. `has`: an object with this field. `like`: an object with these fields, each a text of this pattern. */
const holds = (when: Extract<Shape, { when: unknown }>['when'], v: unknown): boolean =>
  (when === 'list' ? Array.isArray(v) : 'text' in when ? v === when.text : isObj(v) && ('has' in when ? v[when.has as string] !== undefined : Object.entries(when.like).every(([k, x]) => typeof v[k] === 'string' && new RegExp(x).test(v[k]))));
const either = (when: Extract<Shape, { when: unknown }>['when'], a: Check, b: Check) => check({ when, then: a.shape, else: b.shape }, (v, path, out) => (holds(when, v) ? a : b)(v, path, out));
const like = (pattern: string, expected: string) => check({ like: pattern }, (v, path, out) => { if (typeof v !== 'string' || !new RegExp(pattern).test(v)) fail(out, path, expected, v); });

const codeField = obj({ name: str, value: str, raw: str }, { unit: str, scale: num, offset: num, startBit: num, bitLength: num, signalId: str, invalid: list(num), reserved: list(obj({ from: num, to: num })) });
const layout = obj(
  { unit: oneOf('bit', 'byte'), total: num, perRow: num, major: num, reversed: bool, origin: num, colLeft: str, colRight: str, tickNote: str,
    fields: list(obj({ tag: str, name: str, start: num, len: num, color: str, detail: str }, { signalId: str, code: either('list', list(codeField), codeField) })) },
  { frame: str, byteOrder: oneOf('little', 'big'), bitNumbering: oneOf('lsb0', 'msb0') },
);
const frame = obj({ rateHz: num }, { id: key, label: str, address: str, payloadBytes: num, signalIds: list(str), layout, code: obj({}, { name: str, bytes: num, icdId: str }), priority: num, jitterMs: num });
const span = obj({ nominal: num, worst: num });

/** Analog channels: every figure that has a source carries its basis. */
const BASIS = oneOf('datasheet', 'measured', 'assumed');
const stated = obj({ value: num, basis: BASIS }, { ref: str });
const statedSpan = obj({ worst: num, basis: BASIS }, { nominal: num, ref: str });
const errorTerm = obj({ value: num, basis: BASIS, unit: oneOf('LSB', '%FS', 'ppmFS', 'abs') }, { ref: str });
const driftTerm = obj({ value: num, basis: BASIS, unit: oneOf('LSB/°C', 'ppmFS/°C', 'abs/°C') }, { ref: str });
const analogEnd = {
  required: { device: key, kind: oneOf('converter', 'direct'), wiring: oneOf('single-ended', 'differential') },
  optional: {
    port: str, description: str, converter: obj({ bits: num, coding: oneOf('unsigned', 'twos-complement') }, { description: str }), range: obj({ low: num, high: num }), impedanceOhm: stated,
    errors: obj({}, { offset: errorTerm, gain: errorTerm, linearity: errorTerm, dnl: errorTerm, reference: errorTerm, noise: errorTerm, offsetDrift: driftTerm, gainDrift: driftTerm, referenceDrift: driftTerm,
      tempC: obj({ min: num, max: num, statedAt: num }), enob: stated }),
    filter: obj({ response: oneOf('none', 'butterworth', 'other') }, { order: num, cutoffHz: stated, delayMs: statedSpan, requiredRejectionDb: stated }),
    pins: obj({ connector: str, high: str }, { low: str, shield: str }), responseMs: statedSpan,
  },
};
const ofSource = { updateRateHz: num, transferMs: statedSpan, convertMs: statedSpan, settleMs: statedSpan, clamp: bool, unpowered: oneOf('zero', 'open'), complianceV: stated };
const ofReceiver = { sampleRateHz: num, trigger: oneOf('free-running', 'software'), channelsInScan: num, muxMs: statedSpan, acquireMs: statedSpan, convertMs: statedSpan,
  transferMs: statedSpan, senseOhm: stated, openInput: oneOf('low', 'high', 'floating'), invalidBelow: num, invalidAbove: num, onInvalid: str };
const [sourceEnd, receiverEnd] = [obj(analogEnd.required, { ...analogEnd.optional, ...ofSource }), obj(analogEnd.required, { ...analogEnd.optional, ...ofReceiver })];
const quantity = oneOf('voltage', 'current');
const scaling = { engLow: num, engHigh: num, elecLow: num, elecHigh: num };
const channel = (required: Record<string, Check>, source: Check, receiver: Check) =>
  obj({ id: key, signalId: str, ...required, source, receivers: list(receiver) }, { description: str, scaling: obj(scaling), cable: obj({}, { description: str, resistanceOhm: stated }), code: obj({}, { name: str }) });
const analogChannel = channel({ quantity }, sourceEnd, receiverEnd);

/** Hardware that a description says for each unit that has it: docs/design/shared-hardware.md. What a record has from there is not in it. */
const LEVEL = oneOf('Ground', 'Open');
const use = obj({ of: key }, { mode: key, own: list(obj({ field: key, value: any, reason: str })) });
const usedEnd = obj({ device: key, use }, { description: str });
const endOrUse = (whole: Check) => either({ has: 'use' }, usedEnd, whole);
/** Only a channel whose source is described can do without its quantity. */
const storedChannel = either({ has: 'quantity' }, channel({ quantity }, endOrUse(sourceEnd), endOrUse(receiverEnd)), channel({}, either({ has: 'use' }, usedEnd, obj({ use })), endOrUse(receiverEnd)));
const hardwarePart = { id: key, name: str, configurable: list(str) };
const modesOf = (required: Record<string, Check>, optional: Record<string, Check> = {}) => list(obj({ id: key, name: str, ...required }, optional));
const side = oneOf('source', 'receiver');
const { port: _port, description: _description, ...describedEnd } = analogEnd.optional;
const { device: _device, ...neededEnd } = analogEnd.required;
const hardware = obj({}, {
  connectors: list(obj({ ...hardwarePart, ref: str, type: str, gender: oneOf('pin', 'socket'), pins: record(obj({ name: str, direction: str }, { port: key, use: str })) })),
  discretes: list(obj({ ...hardwarePart, port: key, side, modes: modesOf({ rows: list(tuple(2)) }),
    wires: list(obj({ id: key, name: str }, { activeState: LEVEL, unpowered: LEVEL, contact: obj({ connector: key, pin: str }) })) })),
  analog: list(obj({ ...hardwarePart, port: key, side, modes: modesOf({ quantity, end: obj(neededEnd, { ...describedEnd, ...ofSource, ...ofReceiver }) }, { scaling: obj({ signalId: key, ...scaling }) }) })),
});

const disposition = obj({ finding: key, item: str, text: str, evidence: str, reason: str, reviewer: str, date: str });

const approval = obj({ role: key, name: str, date: str, revision: str, checksum: str }, { policy: str });

/** A permanent ID goes with the name beside it. In an older folder a value of that name can be anything. */
const namedDevice = either({ like: { id: '^ICD-DEV-[0-9]+$' } }, either({ has: 'name' }, obj({ name: key }, { code: str }), any), any);
const both = (...checks: Check[]) => check({ all: checks.map((c) => c.shape) }, (v, path, out) => checks.forEach((c) => c(v, path, out)));

/** An ID of integration data is a part of a file's path, so it has this shape and no other. */
const idOf = (kind: 'TGT' | 'BND' | 'CFG' | 'DEV') => like(`^ICD-${kind}-[0-9]+$`, `an ID such as ICD-${kind}-123456`);
/** One that is built in may say no more than what was changed of it. */
const targetFields = { key: str, name: str, kind: oneOf('software', 'observer'), names: oneOf('lru', 'target'), place: num };
const targetMore = { description: str, adapter: str, retired: bool };
const target = either({ like: { id: '^ICD-TGT-000[12]$' } }, obj({ id: idOf('TGT') }, { ...targetFields, ...targetMore }), obj({ id: idOf('TGT'), ...targetFields }, targetMore));

/** An ID that goes into a key, whose parts are set apart by "|". */
const part = like('^[^|]+$', 'an ID: text that is not empty and has no "|" in it');
/** The physical path of a variable or a signal binding: section 6 of docs/design/signal-bindings.md. Whether there is such a path is not asked here: a name whose path is gone is kept. */
const PATH = { subscriptionId: key, frameId: part, port: part };
const pathFits = check('path', (v, path, out) => {
  if (!isObj(v)) return;
  const [sub, frame, port] = [v.subscriptionId, v.frameId, v.port].map((x) => x !== undefined);
  const at = (k: string) => (path ? `${path}.${k}` : k);
  if (v.unassigned !== undefined && v.unassigned !== true) fail(out, at('unassigned'), 'true. Leave it out where it does not hold', v.unassigned);
  else if (v.unassigned && frame) fail(out, at('unassigned'), 'nothing, because "frameId" gives it a path', v.unassigned);
  if (port && !frame) fail(out, at('port'), 'nothing, because a port says a path only together with "frameId"', v.port);
  else if (port && !sub) fail(out, at('port'), 'nothing, because a value without "subscriptionId" is one that the LRU sends, and that has no port', v.port);
  else if (frame && sub && !port) fail(out, at('port'), 'the port at which the LRU receives the frame, such as "P1"', v.port);
});
/** What a signal binding or a variable is for: a signal, or a discrete, which stands for itself. */
const subjectOf = (what: string) => check('subject', (v, path, out) => {
  if (!isObj(v)) return;
  const at = (k: string) => (path ? `${path}.${k}` : k);
  if (v.discreteId === undefined) return key(v.signalId, at('signalId'), out);
  for (const k of ['signalId', 'subscriptionId', 'frameId', 'port', 'unassigned']) if (v[k] !== undefined) fail(out, at(k), `nothing, because "discreteId" says what the ${what} is for`, v[k]);
});
const subject = subjectOf('binding');
/** A field that must not be there. */
const without = (field: string, why: string) => either({ has: field }, check({ oneOf: [] }, (v, path, out) => fail(out, path ? `${path}.${field}` : field, `nothing, because ${why}`, (v as Record<string, unknown>)[field])), any);

/** The variable of a discrete says the name alone: it has no path, is a bool, and states no unit and no requirement. The other check is for that of a signal. */
const mapping = (signal: Check) => either({ has: 'discreteId' },
  both(obj({ device: key, discreteId: part, variable: str }, { simulation: str, aside: record(any) }), subjectOf('variable'), ...['type', 'unit', 'requirement'].map((k) => without(k, 'the variable of a discrete has none'))), signal);
const MAPPING = [{ device: key, signalId: key, variable: str, type: str, requirement: str }, { simulation: str, unit: str }] as const;

/* ---------- Blocks of software: section 3 of docs/design/software-blocks.md ---------- */

/** Six digits, as newNumbers.ts gives them. The ID of a block or a type is the name of its file too, so it has this shape and no other. */
const blockId = like('^ICD-BLK-[0-9]{6}$', 'an ID such as ICD-BLK-123456');
const blockTypeId = like('^ICD-BTY-[0-9]{6}$', 'an ID such as ICD-BTY-123456');
const dataType = obj({ base: key }, { length: num, unit: str });
const blockAction = obj({ id: key, port: key, value: str }, { unit: str });
const blockRequirement = obj({ id: key }, { title: str, url: str });
const callParameter = obj({ id: key, name: str, place: num, type: dataType, direction: oneOf('in', 'out') });
const blockPort = obj({ id: key, name: str, place: num, direction: oneOf('in', 'out') }, {
  type: dataType, from: key, calls: key, call: obj({ parameters: list(callParameter) }, { returns: dataType }), optional: only(true), delayed: only(true), rateChange: only(true), passesOn: key, initial: str, description: str,
  icd: list(obj({ id: key }, { lru: key, signal: key, message: key, discrete: key })),
});
const chart = obj({
  states: list(obj({ id: key, name: str }, { description: str, outer: key, start: key, entry: list(blockAction), during: list(blockAction), exit: list(blockAction) })),
  transitions: list(obj({ id: key, from: key, to: key, order: num }, { description: str, condition: str, units: record(str) })),
}, { start: key });
/** A kind of element that is not known is a finding in Checks. */
const logicElement = obj({ id: key, kind: str }, {
  name: str, description: str, from: record(key), inputs: num, op: oneOf('==', '!=', '<', '<=', '>', '>='), value: list(str), tolerance: str, type: dataType, start: str, wins: oneOf('reset', 'set'),
  edge: oneOf('rising', 'falling', 'both'), time: obj({ value: num, unit: oneOf('ms', 's') }),
});

type Part = { id?: unknown } & Record<string, unknown>;
/** The parts of a record that have an ID of their own: where each is, what its ID has to begin with, and the letter that follows. */
type Inner = (record: Part) => { at: string; of: unknown; letter: string; part: Part }[];
const parts = (at: string, of: unknown, letter: string, xs: unknown): ReturnType<Inner> => (Array.isArray(xs) ? xs.flatMap((part, i) => (isObj(part) ? [{ at: `${at}[${i}]`, of, letter, part }] : [])) : []);
const under = (x: unknown, k: string): unknown => (isObj(x) ? x[k] : undefined);
const innerOfBlock: Inner = (b) => [
  ...parts('ports', b.id, 'P', b.ports).flatMap((x) => [x, ...parts(`${x.at}.call.parameters`, x.part.id, 'A', under(x.part.call, 'parameters')), ...parts(`${x.at}.icd`, x.part.id, 'B', x.part.icd)]),
  ...parts('chart.states', b.id, 'S', under(b.chart, 'states')).flatMap((x) => [x, ...['entry', 'during', 'exit'].flatMap((k) => parts(`${x.at}.${k}`, x.part.id, 'A', x.part[k]))]),
  ...parts('chart.transitions', b.id, 'T', under(b.chart, 'transitions')), ...parts('logic.elements', b.id, 'E', under(b.logic, 'elements')),
];
const innerOfType: Inner = (t) => [...parts('members', t.id, 'M', t.members), ...parts('values', t.id, 'V', t.values)];
/**
 * An inner ID says which record it is in, as `blockOfPort` reads it. One that begins with the ID of another record is damage.
 * Data alone cannot say this, so the server of a governed project has a function for it, which looks at the actions below too: own_parts() in storage/protection/readable.ts.
 */
const ownParts = (inner: Inner) => check('ownParts', (v, path, out) => {
  if (!isObj(v) || typeof v.id !== 'string') return;
  for (const { at, of, letter, part } of inner(v)) {
    const digits = typeof part.id === 'string' && typeof of === 'string' && part.id.startsWith(`${of}-${letter}`) ? part.id.slice(of.length + 2) : '';
    if (!/^[0-9]{6}$/.test(digits)) fail(out, out.quick ? path : `${path}.${at}.id`, `an ID that begins with that of what it is in, such as ${String(of)}-${letter}123456`, part.id);
  }
});
/** An action sets a port of its own block, and says which by its ID. Whether that port is there is a finding, as its name is not known here. */
const ownActions = check('any', (v, path, out) => {
  if (!isObj(v) || typeof v.id !== 'string') return;
  for (const s of parts('chart.states', v.id, 'S', under(v.chart, 'states'))) for (const k of ['entry', 'during', 'exit']) for (const { at, part } of parts(`${s.at}.${k}`, s.part.id, 'A', s.part[k])) {
    const port = part.port;
    if (typeof port !== 'string' || !port.startsWith(`${v.id}-P`) || !/^[0-9]{6}$/.test(port.slice(v.id.length + 2))) fail(out, out.quick ? path : `${path}.${at}.port`, `the ID of a port of this block, such as ${v.id}-P123456`, port);
  }
});
const softwareBlock = both(obj({ id: blockId, name: str, kind: oneOf('parent', 'code', 'chart', 'logic'), ports: list(blockPort) }, {
  description: str, parent: key, lrus: list(key), rateHz: num, startStep: num, order: num, source: obj({ form: oneOf('function', 'class') }, { path: str, symbol: str, target: str }),
  chart, logic: obj({ elements: list(logicElement) }), lowLevel: list(blockRequirement), highLevel: list(blockRequirement),
}), ownParts(innerOfBlock), ownActions);
const softwareType = both(obj({ id: blockTypeId, name: str, kind: oneOf('struct', 'enum', 'opaque') }, {
  description: str, members: list(obj({ id: key, name: str, place: num, type: dataType }, { initial: str })), base: str,
  values: list(obj({ id: key, name: str, place: num, number: str }, { description: str })), header: str, cppName: str, target: str, initial: str,
}), ownParts(innerOfType));

const COLLECTIONS: Record<string, Check> = {
  baselineLabel: str, baseline: str, nextRelease: str, commitDraft: str, approvals: list(str),
  samplingMethods: list(obj({ id: key, label: str, summary: str, delay: span, error: obj({ order: num, nominal: num, worst: num }) })),
  deviceTypes: list(obj({ id: key, name: str, ports: list(obj({ id: key, protocol: key },
    { variant: str, direction: oneOf('Transmit', 'Receive', 'Bidirectional'), rates: list(num), electrical: str, connectorPins: str, capacity: num, resource: str })) },
    { manufacturer: str, partNumber: str, revision: str, libraryIds: list(key), portChanges: list(obj({ text: str, reason: str })) })),
  busTypes: list(obj({ name: key, base: key, settings: list(obj({ name: key }, { unit: str, value: str, description: str })), color: str, fill: str },
    { description: str, maxPayloadBytes: num, overheadBits: num, bitsPerByte: num, address: obj({ kind: oneOf('number', 'text', 'none') }, { noun: str, max: num }) })),
  // Another scheme would give other IDs. Better not to open than to give out wrong ones.
  requirementIds: obj({ scheme: check({ is: 2 }, (v, path, out) => { if (v !== 2) fail(out, path, '2, the only way of making requirement IDs that this version knows', v); }) }, { from: key, codes: record(key) }),
  // Whether the numbers make sense is a finding in Checks, so that a need that cannot be judged does not stop the project from opening.
  sourceNeeds: list(obj({ id: key, signalId: key, receiver: key, nominal: num, minimum: num }, { separateBuses: bool, losses: list(oneOf('lru', 'bus', 'connection')), own: list(obj({ device: key, reason: str })) })),
  // Only what is damaged is refused. What makes no sense together, as after a Git merge, is a finding.
  blocks: list(softwareBlock), blockTypes: list(softwareType),
  blockPlaces: list(obj({ id: key, at: record(obj({ x: num, y: num })) })),
  blockSettings: obj({}, { sourceRoot: str, generatedFolder: str, bazel: only(false), bazelVisibility: list(str), tests: only(false), requirementFiles: list(str), requirementBlocks: list(str), requirementLevels: obj({ by: oneOf('id', 'file'), high: list(str), low: list(str) }), retiredStatuses: list(str) }),
  dispositions: list(disposition),
  targets: list(target),
  signalBindings: list(both(obj({ id: idOf('BND'), target: idOf('TGT'), device: idOf('DEV'), path: key }, {
    ...PATH, signalId: key, unassigned: any, discreteId: key, field: oneOf('value'), type: str, unit: str, conversion: obj({ scale: num, offset: num }), requirement: str, note: str, optional: bool,
    point: oneOf('variable', 'wire'), via: str, sample: either({ text: 'update' }, any, obj({ rateHz: num })), alternates: list(str),
  }), subject, either({ has: 'discreteId' }, any, pathFits))),
  configurations: list(obj({ id: idOf('CFG'), name: str, default: key, lrus: record(key) }, { observers: list(key) })),
  symbolLists: list(obj({ id: idOf('TGT'), file: key, read: str, symbols: list(obj({ name: key }, { type: str, access: oneOf('read', 'write', 'both') })) })),
  integrationNewer: num,
  approvalRecords: list(approval),
  removedIds: record(str),
  lastChanged: record(obj({ by: str, at: str }, { content: str })),
  missingApprovals: oneOf('warn', 'block'),
  library: obj({ namespace: key, supplier: str }),
  signals: list(obj({ id: key, name: str, type: oneOf('float', 'bool', 'enum', 'uint') }, {
    description: str, unit: str, range: str, resolution: str, min: num, max: num, rateHz: num, onChange: bool, latencyMs: num, endToEndMs: num, accuracy: num, bandwidthHz: num, maxRate: num,
    enumValues: list(obj({ value: num, name: str, meaning: str }, { reserved: bool })), owner: str, validWhen: str, staleAfter: str, valueOnLoss: str,
    positiveDirection: str, requirements: list(obj({ id: str, title: str }, { url: str })), retiredBy: str, replaces: str, libraryIds: list(key),
  })),
  subsystems: list(obj({ id: key, name: str }, { collapsed: bool })),
  messages: list(obj({ id: key, name: str, subsystemId: str, signalIds: list(str), requirements: list(obj({ id: str, title: str }, { url: str })) }, { description: str, status: str })),
  oldNames: obj({ devices: record(key), buses: record(key) }),
  devices: list(both(namedDevice, obj({ id: key, title: str, ports: list(obj({ name: str, bus: str }, { role: oneOf('Transmitter', 'Receiver'), portId: str })), diagram: obj({ x: num, y: num }) }, {
    subsystemId: str, typeId: str, supplier: str, hardwarePart: str, softwarePart: str, assuranceLevel: str, power: record(str), sampling: obj({ method: str }, { rateHz: num }),
  }))),
  buses: list(obj({ name: key, id: key, protocol: key, kind: str, settings: list(tuple(2)), color: str, fill: str,
    diagram: obj({ kind: oneOf('bar', 'link', 'stub') }, { x: num, y: num, w: num, route: oneOf('over', 'straight') }) }, { bitRate: num, loadLimitPct: num, draft: bool })),
  realizations: list(obj({ id: key, messageId: str, bus: str, title: str, frames: list(frame) }, {
    example: bool, rateNote: str, note: str, unassignedLayout: layout, channels: list(analogChannel),
    // Written before each frame had its own layout; moved to the frame on load.
    layout, code: obj({ id: str, bytes: num }, { name: str, icdId: str }),
  })),
  roles: record(record(oneOf('P', 'S', ''))),
  mappings: list(mapping(obj(...MAPPING))),
  discreteLinks: list(obj({ bus: key, from: str, to: str, source: list(tuple(2)), receiver: list(tuple(2)),
    discretes: list(obj({ id: key, name: str, type: str, activeState: oneOf('Ground', 'Open'), unpoweredSource: oneOf('Ground', 'Open'), pins: str, trueLabel: str, falseLabel: str })) })),
  connectors: list(obj({ dev: key, ref: key, type: str, gender: oneOf('pin', 'socket'), pins: record(tuple(5)) })),
  connectorTypes: list(obj({ id: key, label: str, family: str, standard: str, shape: oneOf('D', 'round', 'rect'), rows: list(num), labels: oneOf('numbers', 'letters', 'list') }, { list: list(str) })),
  history: list(obj({ rev: key, message: str }, { format: num, id: key, parents: list(key), design: str, author: str, date: str, request: str, items: list(str), changes: list(obj({ path: list(str) }, { before: any, after: any, prev: str })) })),
  baselines: list(obj({ label: key, state: oneOf('Released', 'Superseded') }, { date: str })),
  changes: list(any), compare: list(any),
};
/** The parts of a project that make up the design itself. */
export const DESIGN_KEYS = ['signals', 'subsystems', 'messages', 'devices', 'buses', 'realizations', 'roles', 'mappings', 'discreteLinks', 'connectors', 'connectorTypes', 'samplingMethods', 'deviceTypes', 'busTypes', 'requirementIds', 'sourceNeeds', 'blocks', 'blockTypes'] as const;
/** Those a design has only when the project uses them. */
const OPTIONAL_KEYS = ['samplingMethods', 'deviceTypes', 'busTypes', 'requirementIds', 'sourceNeeds', 'blocks', 'blockTypes'] as const;
const isOptional = (k: string) => (OPTIONAL_KEYS as readonly string[]).includes(k);
const design = obj(Object.fromEntries(DESIGN_KEYS.filter((k) => !isOptional(k)).map((k) => [k, COLLECTIONS[k]])), Object.fromEntries(OPTIONAL_KEYS.map((k) => [k, COLLECTIONS[k]])));
COLLECTIONS.committed = design;
const validation = obj({ errors: num, warnings: num }, { unassessed: num, accepted: num, reopened: num, decisions: list(disposition) });
/** What the checks found, as a release has it. */
export const VALIDATION = validation.shape;
const releaseOf = (snapshot: Check) => obj({ label: key, state: oneOf('Released', 'Superseded') }, {
  format: num, date: str, id: str, revision: str, actor: str, checksum: str, generator: str, validation, approvals: obj({ given: list(approval), missing: list(str) }), snapshot,
  // What a policy or an evaluation holds is asked by whoever reads it, so that an odd one does not keep the project closed.
  policy: obj({ number: num, checksum: str, effective: any }), evaluation: obj({ result: oneOf('passes', 'blocked'), reasons: list(any) }), checked: either({ has: 'name' }, obj({ name: str, date: str, version: str, sha256: str, event: num }), any),
});
/** A release keeps the form it was made in. */
const [inInstances, before] = [releaseOf(check('any', (v, path, out) => instanceDesign(v, path, out))), releaseOf(design)];
// Not told by data alone, so the server asks for one of RELEASES.
COLLECTIONS.baselines = list(check('any', (v, path, out) => (isObj(v) && typeof v.format === 'number' && v.format >= 4 ? inInstances : before)(v, path, out)));

/* ---------- Format 4: shared definitions, and an instance for each LRU that publishes one ---------- */

const head = { id: key, label: str, state: oneOf('working', 'released') };
const headMore = { released: obj({ by: str, date: str, checksum: str }), basedOn: key, aside: record(any), origin: obj({ id: key, label: str, supplier: str, hash: str }, { source: str }) };
/** Without anything beside its ID and revisions, as there is no file to keep it in. */
const revised = (revision: Check) => check({ revised: revision.shape }, (v, path, out) => {
  obj({ id: key, revisions: list(revision) })(v, path, out);
  if (!isObj(v)) return;
  if (Array.isArray(v.revisions) && !v.revisions.length) fail(out, `${path}.revisions`, 'at least one revision', v.revisions);
  for (const k of Object.keys(v)) if (k !== 'id' && k !== 'revisions') fail(out, `${path}.${k}`, 'nothing, as this belongs to a revision', v[k]);
});
const ends = (required: Record<string, Check>, optional: Record<string, Check> = {}) => obj({ id: key, required: bool, ports: list(str), ...required }, optional);
const levels = { activeState: LEVEL, unpoweredSource: LEVEL };
const discrete = { id: key, name: str, type: str, pins: str, trueLabel: str, falseLabel: str };
/** What an input can say of the limits of the unit. All of it may be left out. */
const limits = { minRateHz: num, timeoutMs: num, resolution: list(obj({ signalId: key, value: num })), configurable: list(oneOf('address')) };
const frameValues = { label: str, address: str, payloadBytes: num, rateHz: num, signalIds: list(str), layout, priority: num, jitterMs: num, code: obj({}, { name: str, bytes: num, icdId: str }) };
const supplierSheets = list(obj({ port: key, document: str, revision: str, file: str, sheet: str, sum: str, date: str, rows: list(str) }, { left: list(obj({ row: num, name: str, says: str, reason: str }, { id: str, page: str })) }));
const RECORD_COLLECTIONS: Record<string, Check> = {
  definitions: list(revised(obj({ ...head, name: str, subsystemId: str, signalIds: list(str), requirements: list(obj({ id: str, title: str }, { url: str })),
    encodings: list(obj({ id: key, frames: list(both(frame, obj({ id: key }))) }, { name: str })) }, { ...headMore, description: str, status: str }))),
  interfaces: list(revised(obj({ ...head, name: str, typeIds: list(str), outputs: list(ends({ definition: key, encodings: list(str), configurable: list(oneOf('address', 'rate', 'layout')) })), inputs: list(ends({ name: str, accepts: list(str) }, limits)) },
    { ...headMore, description: str, hardware, supplierSheets }))),
  messages: list(obj({ id: key, definition: key }, { publisher: key, output: key, code: str, publishersToSettle: list(key) })),
  subscriptions: list(obj({ id: key, messageId: key, device: key }, { input: key, bindings: list(obj({ realizationId: key, port: key })) })),
  devices: both(COLLECTIONS.devices, list(obj({ ports: list(obj({ id: key }, { aside: record(any) })) }, { interfaceRevision: key, redundancy: obj({ group: str, channel: str }), strapped: list(obj({ input: key, address: str })), aside: record(any) }))),
  // A frame has every value itself only where it is not one of a shared definition.
  realizations: list(obj({ id: key, messageId: str, bus: str, title: str, frames: list(either({ has: 'of' }, obj({ id: key, of: key }, frameValues), both(frame, obj({ id: key })))) },
    { port: key, encodingId: key, aside: record(any), example: bool, rateNote: str, note: str, unassignedLayout: layout, channels: list(storedChannel) })),
  // The wire of an output says its two states, where it is one of a description.
  discreteLinks: list(obj({ bus: key, from: str, to: str, source: list(tuple(2)), receiver: list(tuple(2)),
    discretes: list(either({ has: 'fromWire' }, obj({ ...discrete, fromWire: key }, { ...levels, toWire: key }), obj({ ...discrete, ...levels }, { toWire: key }))) }, { sourceUse: use, receiverUse: use })),
  connectors: list(either({ has: 'use' }, obj({ dev: key, ref: key, use, pins: record(tuple(5)) }), obj({ dev: key, ref: key, type: str, gender: oneOf('pin', 'socket'), pins: record(tuple(5)) }))),
  mappings: list(mapping(both(obj(MAPPING[0], { ...MAPPING[1], ...PATH, unassigned: any, aside: record(any) }), pathFits))),
  unplaced: list(obj({ messageId: str }, { device: str, role: str })),
};
/** The parts of a design in format 4 that hold its shared definitions and what is made of them. */
export const RECORD_KEYS = ['definitions', 'interfaces', 'devices', 'messages', 'realizations', 'subscriptions', 'unplaced'] as const;
/** The parts of a design in format 4. */
export const INSTANCE_KEYS: string[] = [...DESIGN_KEYS.filter((k) => k !== 'roles'), 'definitions', 'interfaces', 'subscriptions', 'unplaced'];
const atWill = (k: string) => isOptional(k) || k === 'unplaced';
const partsWhere = (keep: (k: string) => boolean) => Object.fromEntries(INSTANCE_KEYS.filter(keep).map((k) => [k, RECORD_COLLECTIONS[k] ?? COLLECTIONS[k]]));
const instanceDesign: Check = obj(partsWhere((k) => !atWill(k)), partsWhere(atWill));
RECORD_COLLECTIONS.committed = instanceDesign;
/** What a release has to look like, as data: one made in format 4 or later, and one from before. */
export const RELEASES: Record<'now' | 'before', Shape> = { now: releaseOf(instanceDesign).shape, before: before.shape };

/* ---------- Library packages: docs/design/supplier-libraries.md ---------- */

const packed = (required: Record<string, Check>, optional: Record<string, Check> = {}) => list(obj({ id: key, revisions: list(obj({ id: key, label: str, name: str, released: obj({ date: str }), ...required }, { basedOn: key, description: str, ...optional })) }));
const framed = check(frame.shape, (v, path, out) => { frame(v, path, out); if (isObj(v)) key(v.id, `${path}.id`, out); });
const libraryPackage = obj({
  kind: str, format: num, hash: str, package: obj({ interface: key, name: str, version: str, supplier: str }, { source: str }), dependencies: list(obj({ id: key, name: str })),
  content: obj({
    interfaces: packed({ typeIds: list(str), outputs: list(ends({ definition: key, encodings: list(str), configurable: list(oneOf('address', 'rate', 'layout')) })), inputs: list(ends({ name: str, accepts: list(str) }, limits)) }, { hardware }),
    definitions: packed({ subsystem: str, signalIds: list(str), encodings: list(obj({ id: key, frames: list(framed) }, { name: str })) }, { requirements: list(obj({ id: str, title: str }, { url: str })) }),
    signals: COLLECTIONS.signals, deviceTypes: COLLECTIONS.deviceTypes, busTypes: COLLECTIONS.busTypes,
  }, { connectorTypes: COLLECTIONS.connectorTypes }),
});
/** Problems with the shape of a library package. It comes from outside, so what is not known is a problem as well. */
export function packageShapeProblems(value: unknown): ShapeProblem[] {
  const out: Found = Object.assign([], { strict: true as const });
  libraryPackage(value, '', out);
  return [...out];
}

/** Looks twice only where something is wrong: to say where takes far longer than to find that there is nothing. */
function problemsOf(check: Check | undefined, value: unknown): ShapeProblem[] {
  const quick: Found = Object.assign([], { quick: true as const });
  check?.(value, '', quick);
  const out: ShapeProblem[] = [];
  if (quick.length) check!(value, '', out);
  return out;
}

/** Problems with the shape of one collection of a project in format 4. */
export function instanceShapeProblems(collection: string, value: unknown): ShapeProblem[] {
  return problemsOf(RECORD_COLLECTIONS[collection] ?? COLLECTIONS[collection], value);
}

/** What `instanceShapeProblems` asks of a collection, as data. */
export const shapeOf = (collection: string): Shape => (RECORD_COLLECTIONS[collection] ?? COLLECTIONS[collection]).shape;

const ANALOG_FIELDS: Record<string, Check> = { ...neededEnd, ...describedEnd, ...ofSource, ...ofReceiver, quantity, scaling: obj(scaling) };
const GROUPS: Record<string, Shape> = { errors: describedEnd.errors.shape, filter: describedEnd.filter.shape };
/** The check for one value of a described end, connector or discrete, by the name of its field. Undefined for no such field. */
const checkOfField = (kind: 'connector' | 'discrete' | 'analog', field: string): Check | undefined => {
  if (kind === 'connector') return field === 'gender' ? oneOf('pin', 'socket') : field === 'type' || /^pins\..+\.(name|use|port|direction)$/.test(field) ? str : undefined;
  if (kind === 'discrete') return /^[^.-]+\.(activeState|unpowered)$/.test(field) ? LEVEL : str;
  const at = field.indexOf('.');
  if (at < 0) return Object.hasOwn(GROUPS, field) || !Object.hasOwn(ANALOG_FIELDS, field) ? undefined : ANALOG_FIELDS[field];
  const group = GROUPS[field.slice(0, at)] as { must: object; may: object } | undefined;
  const name = field.slice(at + 1);
  return group && (Object.hasOwn(group.must, name) || Object.hasOwn(group.may, name)) ? check('any', (v, path, out) => ANALOG_FIELDS[field.slice(0, at)]({ ...(field.startsWith('filter.') && name !== 'response' ? { response: 'none' } : {}), [name]: v }, path, out)) : undefined;
};
/** Whether a value that is set for one LRU can stand in that field. The shape of what is stored does not ask it, as it is one for all fields. */
export const fitsField = (kind: 'connector' | 'discrete' | 'analog', field: string, value: unknown): boolean => { const of = checkOfField(kind, field); return !!of && (value === null || !problemsOf(of, value).length); };

/** Problems with the shape of one collection, up to format 3. */
export function shapeProblems(collection: string, value: unknown): ShapeProblem[] {
  return problemsOf(COLLECTIONS[collection], value);
}

export interface ReferenceProblem {
  /** ID or name of the record to repair. */
  item: string;
  text: string;
  /** The words that the ID of the finding is made of, where the text has other words now (#261). */
  key?: string;
  /** What it is about by IDs only, where the text has names in it. */
  about?: string;
  where: 'signals' | 'messages' | 'devices' | 'buses' | 'routing' | 'software' | 'connectors' | 'discretes' | 'analog';
}

type Design = Pick<Project['committed'], (typeof DESIGN_KEYS)[number]>;

/** Values that occur more than once, once each, in the order they come up again. */
export function repeated(xs: string[]): string[] {
  const [seen, twice] = [new Set<string>(), new Set<string>()];
  for (const x of xs) (seen.has(x) ? twice : seen).add(x);
  return [...twice];
}

/** An LRU was called a device, and a finding named by those words stays the same one. */
const keyOf = (what: string, says: (word: string) => string) => (what === 'LRU' ? { key: says('device') } : {});

/** Duplicate IDs, references to records that do not exist, and rates that are not positive. `references` is false where those are looked at by the table in core/instances/references.ts. */
export function referenceProblems(p: Design, references = true): ReferenceProblem[] {
  const out: ReferenceProblem[] = [];
  const dupes = (where: ReferenceProblem['where'], what: string, ids: string[]) =>
    repeated(ids).forEach((id) => out.push({ item: id, text: `More than one ${what} has this ID.`, ...keyOf(what, (w) => `More than one ${w} has this ID.`), where }));
  dupes('signals', 'signal', p.signals.map((s) => s.id));
  dupes('messages', 'message', p.messages.map((m) => m.id));
  dupes('messages', 'subsystem', p.subsystems.map((s) => s.id));
  dupes('messages', 'realization', p.realizations.map((r) => r.id));
  dupes('messages', 'frame', p.realizations.flatMap((r) => r.frames.map((f) => f.id)));
  dupes('analog', 'analog channel', p.realizations.flatMap((r) => (r.channels ?? []).map((c) => c.id)));
  dupes('devices', 'LRU', p.devices.map((d) => d.id));
  // Devices that share an ID or a name, which only a Git merge can bring about, are told apart by the ID behind the name.
  for (const id of repeated(p.devices.flatMap((d) => (d.uid === undefined ? [] : [d.uid])))) out.push({ item: id, text: 'More than one LRU has this ID.', ...keyOf('LRU', (w) => `More than one ${w} has this ID.`), where: 'devices' });
  const shared = (where: 'devices' | 'buses', what: string, xs: { name: string; id?: string }[]) => {
    for (const { name, id } of xs) if (id && name.endsWith(` (${id})`)) out.push({ item: name, text: `More than one ${what} has this name. Give one of them another.`, ...keyOf(what, (w) => `More than one ${w} has this name. Give one of them another.`), where });
  };
  shared('devices', 'LRU', p.devices.map((d) => ({ name: d.id, id: d.uid })));
  shared('buses', 'bus', p.buses);
  dupes('buses', 'bus', p.buses.map((b) => b.id));
  dupes('buses', 'bus', p.buses.map((b) => b.name));
  dupes('buses', 'bus type', (p.busTypes ?? []).map((t) => t.name));
  const protocols = new Set([...builtInProtocols(), ...(p.busTypes ?? []).map((t) => t.name)]);
  const typed = (protocol: string, item: string, where: ReferenceProblem['where']) => {
    if (references && !protocols.has(protocol)) out.push({ item, text: `Has the bus type ${protocol}, which this project does not define and this version does not know.`, where });
  };
  for (const b of p.buses) typed(b.protocol, b.name, 'buses');
  for (const t of p.deviceTypes ?? []) for (const x of t.ports) typed(x.protocol, `${t.name} ${x.id}`, 'devices');

  const signals = new Set(p.signals.map((s) => s.id));
  const messages = new Set(p.messages.map((m) => m.id));
  const buses = new Set(p.buses.map((b) => b.name));
  const devices = new Set(p.devices.map((d) => d.id));
  const subsystems = new Set(p.subsystems.map((s) => s.id));
  const need = (set: { has(id: string): boolean }, id: string, what: string, item: string, where: ReferenceProblem['where']) => {
    const says = (w: string) => `Refers to ${w} ${id || '(blank)'}, which does not exist.`;
    if (references && !set.has(id)) out.push({ item, text: says(what), ...keyOf(what, says), where });
  };
  const positive = (rate: number | undefined, item: string, where: ReferenceProblem['where']) => {
    if (rate !== undefined && !(rate > 0 && Number.isFinite(rate))) out.push({ item, text: `Has a rate of ${rate} Hz. A periodic rate must be above zero.`, where });
  };
  for (const s of p.signals) {
    if (!s.onChange) positive(s.rateHz, s.id, 'signals');
    if (s.retiredBy) need(signals, s.retiredBy, 'signal', s.id, 'signals');
    if (s.replaces) need(signals, s.replaces, 'signal', s.id, 'signals');
  }
  for (const m of p.messages) {
    need(subsystems, m.subsystemId, 'subsystem', m.id, 'messages');
    for (const id of m.signalIds) need(signals, id, 'signal', m.id, 'messages');
  }
  const types = new Map((p.deviceTypes ?? []).map((t) => [t.id, t]));
  dupes('devices', 'LRU type', (p.deviceTypes ?? []).map((t) => t.id));
  for (const t of p.deviceTypes ?? []) dupes('devices', `port of ${t.name}`, t.ports.map((x) => x.id));
  for (const d of p.devices) {
    if (d.subsystemId !== undefined) need(subsystems, d.subsystemId, 'subsystem', d.id, 'devices');
    if (d.typeId !== undefined) need(types, d.typeId, 'LRU type', d.id, 'devices');
    const type = types.get(d.typeId ?? '');
    for (const port of d.ports) {
      if (port.bus) need(buses, port.bus, 'bus', d.id, 'devices');
      if (type && port.portId !== undefined) need(new Set(type.ports.map((x) => x.id)), port.portId, `port of ${type.name}`, `${d.id} ${port.name}`, 'devices');
    }
  }
  for (const r of p.realizations) {
    need(messages, r.messageId, 'message', r.id, 'messages');
    need(buses, r.bus, 'bus', r.id, 'messages');
    for (const f of r.frames) {
      positive(f.rateHz, f.id, 'messages');
      for (const id of new Set([...(f.signalIds ?? []), ...(f.layout?.fields.flatMap((x) => (x.signalId ? [x.signalId] : [])) ?? [])])) need(signals, id, 'signal', f.id, 'messages');
    }
    for (const c of r.channels ?? []) {
      need(signals, c.signalId, 'signal', c.id, 'analog');
      for (const d of new Set([c.source.device, ...c.receivers.map((x) => x.device)])) need(devices, d, 'LRU', c.id, 'analog');
    }
  }
  for (const [id, row] of Object.entries(p.roles)) {
    need(messages, id, 'message', `Routing of ${id}`, 'routing');
    for (const [d, role] of Object.entries(row)) if (role) need(devices, d, 'LRU', `Routing of ${id}`, 'routing');
  }
  for (const m of p.mappings) {
    need(devices, m.device, 'LRU', `Mapping ${m.device}, ${m.discreteId ?? m.signalId}`, 'software');
    // A discrete that is gone is told by the resolver, with the name set aside for it.
    if (m.discreteId === undefined) need(signals, m.signalId, 'signal', `Mapping ${m.device}, ${m.signalId}`, 'software');
  }
  for (const c of p.connectors) need(devices, c.dev, 'LRU', `${c.dev} ${c.ref}`, 'connectors');
  for (const l of p.discreteLinks) {
    need(buses, l.bus, 'bus', l.bus, 'discretes');
    need(devices, l.from, 'LRU', l.bus, 'discretes');
    need(devices, l.to, 'LRU', l.bus, 'discretes');
  }
  return out;
}

/**
 * The same for the records of format 4, as far as the present form does not show it and the rules in
 * core/instances/findings.ts do not judge it: IDs used twice, and what definitions and interfaces refer to.
 */
export function recordProblems(d: InstanceDesign): ReferenceProblem[] {
  const out: ReferenceProblem[] = [];
  const say = (where: ReferenceProblem['where'], item: string, text: string, about?: string) => { out.push({ item, text, where, ...(about === undefined ? {} : { about }) }); };
  const dupes = (where: ReferenceProblem['where'], what: string, ids: string[], about?: string) => repeated(ids).forEach((id) => say(where, id, `More than one ${what} has this ID.`, about));
  const need = (set: { has(id: string): boolean }, id: string, what: string, item: string, where: ReferenceProblem['where']) => {
    if (!set.has(id)) say(where, item, `Refers to ${what} ${id || '(blank)'}, which does not exist.`);
  };
  const [signals, subsystems, published] = [new Set(d.signals.map((x) => x.id)), new Set(d.subsystems.map((x) => x.id)), new Set(d.messages.map((m) => m.definition))];
  const types = new Map((d.deviceTypes ?? []).map((t) => [t.id, t]));
  const revisions = new Map(d.definitions.flatMap((x) => x.revisions).map((r) => [r.id, r]));

  dupes('messages', 'definition', d.definitions.map((x) => x.id));
  dupes('devices', 'interface', d.interfaces.map((x) => x.id));
  dupes('messages', 'revision', d.definitions.flatMap((x) => x.revisions.map((r) => r.id)));
  dupes('devices', 'revision', d.interfaces.flatMap((x) => x.revisions.map((r) => r.id)));
  dupes('routing', 'subscription', d.subscriptions.map((x) => x.id));
  for (const x of d.devices) for (const id of repeated(x.ports.map((p) => p.id))) say('devices', x.name ?? x.id, `More than one port has the ID ${id}.`);
  for (const [where, owners] of [['messages', d.definitions], ['devices', d.interfaces]] as const) for (const x of owners) {
    if (!x.revisions.length) say(where, x.id, 'Has no revision.');
    const own = new Set<string>(x.revisions.map((r) => r.id));
    for (const label of repeated(x.revisions.map((r) => r.label))) say(where, x.id, `More than one revision has the label ${label}. Give one of them another.`);
    for (const r of x.revisions) if (r.basedOn !== undefined) need(own, r.basedOn, 'revision', r.id, where);
  }
  for (const r of revisions.values()) {
    dupes('messages', `encoding of ${r.name} ${r.label}`, r.encodings.map((e) => e.id), `${r.id}/encoding`);
    dupes('messages', `frame of ${r.name} ${r.label}`, r.encodings.flatMap((e) => e.frames.map((f) => f.id)), `${r.id}/frame`);
    // Of one that a message uses, the message is reported.
    if (published.has(r.id)) continue;
    need(subsystems, r.subsystemId, 'subsystem', r.id, 'messages');
    for (const id of new Set(r.signalIds)) need(signals, id, 'signal', r.id, 'messages');
  }
  for (const r of d.interfaces.flatMap((x) => x.revisions)) {
    const name = `${r.name} ${r.label}`;
    dupes('devices', `output of ${name}`, r.outputs.map((o) => o.id), `${r.id}/output`);
    dupes('devices', `input of ${name}`, r.inputs.map((i) => i.id), `${r.id}/input`);
    for (const id of r.typeIds) need(types, id, 'LRU type', r.id, 'devices');
    const ports = new Set(r.typeIds.flatMap((id) => types.get(id)?.ports.map((p) => p.id) ?? []));
    for (const o of r.outputs) {
      need(revisions, o.definition, 'definition revision', o.id, 'devices');
      const encodings = new Set(revisions.get(o.definition)?.encodings.map((e) => e.id));
      if (revisions.has(o.definition)) for (const id of o.encodings) need(encodings, id, 'encoding', o.id, 'devices');
    }
    for (const i of r.inputs) for (const id of i.accepts) need(revisions, id, 'definition revision', i.id, 'devices');
    for (const i of r.inputs) for (const x of i.resolution ?? []) need(signals, x.signalId, 'signal', i.id, 'devices');
    for (const x of [...r.outputs, ...r.inputs]) for (const id of x.ports) need(ports, id, 'port type', x.id, 'devices');
  }
  // Two people who import one package on two branches: Git puts both records side by side where the IDs differ.
  const brought = (where: ReferenceProblem['where'], what: string, xs: { id: string; from: string[] }[]) => {
    for (const id of repeated(xs.flatMap((x) => [...new Set(x.from)]))) say(where, xs.filter((x) => x.from.includes(id)).map((x) => x.id).join(', '), `More than one ${what} is ${id} of a supplier library. Keep one of them, and let what uses the others use it.`);
  };
  brought('signals', 'signal', d.signals.map((x) => ({ id: x.id, from: x.libraryIds ?? [] })));
  brought('devices', 'LRU type', (d.deviceTypes ?? []).map((x) => ({ id: x.id, from: x.libraryIds ?? [] })));
  const origins = (xs: { revisions: { id: string; origin?: { id: string } }[] }[]) => xs.flatMap((x) => x.revisions.map((r) => ({ id: r.id, from: r.origin ? [r.origin.id] : [] })));
  brought('messages', 'definition revision', origins(d.definitions));
  brought('devices', 'description revision', origins(d.interfaces));
  const messages = new Map(d.messages.map((m) => [m.id, m]));
  for (const x of d.realizations) {
    // Without the message or its encoding, that is what is reported.
    const encoding = revisions.get(messages.get(x.messageId)?.definition ?? '')?.encodings.find((e) => e.id === x.encodingId);
    if (encoding) for (const f of x.frames) if (f.of !== undefined) need(new Set(encoding.frames.map((y) => y.id)), f.of, 'frame', f.id, 'messages');
  }
  return out;
}
