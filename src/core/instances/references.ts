import { builtInProtocols } from '../protocols';
import { BUILT_IN_TYPES } from '../connectorTypes';
import { keyOf } from '../diff';
import { STANDARD_METHODS } from '../sampling';
import type { DiscreteLink } from '../model/types';
import { partsOf } from './hardware';
import type { HardwareUse, InstanceDesign, InterfaceInput, InterfaceOutput, InterfaceRevision, PublishedMessage, Subscription, Transmission } from './types';

/**
 * Every reference between the records of a design, in one table. What can be taken apart, such as when some of the
 * pending changes are committed or discarded, is held against it, and so is every save.
 *
 * The table says of each text in a record what it is. One that is not in it does not compile, so a new kind of
 * reference cannot be forgotten: whoever adds a field has to say whether it leads anywhere.
 */

/** Words, a number written as text, or the ID or name of the record itself. */
type Leaf = 'text' | 'own' | Reference;
interface Reference {
  /** What it leads to, in words. */
  to: string;
  /** What it can lead to. Undefined where that cannot be said because another reference leads nowhere, which is reported. */
  among: (x: Index, at: Place) => { has(id: string): boolean } | undefined;
  /** A name that people type, which may be written before there is such a thing. Checks says so; a save does not ask. */
  typed?: true;
  /** A text that is a reference only when it looks like this. */
  only?: RegExp;
  /** Of a list by keys: where in each it stands. */
  under?: string;
}
/** The record, then the parts in it that lead to the text. */
type Place = readonly object[];

/** True for a type in which some text stands that is not one of a few words. */
type HasText<T> = T extends string ? (string extends T ? true : never)
  : T extends number | boolean | null | undefined ? never
    : T extends readonly (infer X)[] ? HasText<X>
      : T extends object ? (string extends keyof T ? true : { [K in keyof T]-?: HasText<T[K]> }[keyof T]) : true;
type Described<T> = T extends string ? Leaf
  : T extends readonly (infer X)[] ? Described<X>
    : T extends object ? (string extends keyof T ? Leaf : { [K in keyof T as [HasText<T[K]>] extends [never] ? never : K]-?: Described<NonNullable<T[K]>> }) : Leaf;

const ids = <T extends { id: string }>(xs: readonly T[]) => new Map(xs.map((x) => [x.id, x] as const).reverse());
function indexOf(d: InstanceDesign) {
  const connectors = new Map<string, Set<string>>();
  for (const c of d.connectors) connectors.set(c.dev, (connectors.get(c.dev) ?? new Set()).add(c.ref));
  const sent = new Map<string, Set<string>>();
  for (const r of d.realizations) sent.set(r.messageId, (sent.get(r.messageId) ?? new Set()).add(r.id));
  return {
    connectors, sent,
    signals: ids(d.signals), subsystems: ids(d.subsystems), devices: ids(d.devices), buses: ids(d.buses), types: ids(d.deviceTypes ?? []), messages: ids(d.messages), subscriptions: ids(d.subscriptions),
    definitions: ids(d.definitions.flatMap((x) => x.revisions)), interfaces: ids(d.interfaces.flatMap((x) => x.revisions)),
    protocols: new Set([...builtInProtocols(), ...(d.busTypes ?? []).map((t) => t.name)]),
    connectorTypes: new Set([...BUILT_IN_TYPES, ...d.connectorTypes].map((t) => t.id)),
    discretes: new Set(d.discreteLinks.flatMap((l) => l.discretes.map((y) => y.id))),
    blocks: partsOfBlocks(d),
    methods: new Set([...STANDARD_METHODS, ...(d.samplingMethods ?? [])].map((m) => m.id)),
  };
}
/** The IDs of blocks, of their types, and of the parts of both, by what they are. */
function partsOfBlocks(d: InstanceDesign) {
  const all = d.blocks ?? [];
  const [ports, elements, states] = [all.flatMap((b) => b.ports), all.flatMap((b) => b.logic?.elements ?? []), all.flatMap((b) => b.chart?.states ?? [])].map((xs) => new Set(xs.map((x) => x.id)));
  return { blocks: new Set(all.map((b) => b.id)), ports, ends: new Set([...ports, ...elements]), states, types: new Set((d.blockTypes ?? []).map((t) => t.id)), values: new Set((d.blockTypes ?? []).flatMap((t) => (t.values ?? []).map((v) => v.id))) };
}
type Index = ReturnType<typeof indexOf>;

const NONE: ReadonlySet<string> = new Set();
/** The interface an LRU is pinned to. Null when it has none, undefined when that cannot be said. */
const pinOf = (x: Index, device: string | undefined): InterfaceRevision | null | undefined => {
  const d = x.devices.get(device ?? '');
  return d && (d.interfaceRevision === undefined ? null : x.interfaces.get(d.interfaceRevision));
};
const publishers = (m: PublishedMessage) => m.publishersToSettle ?? (m.publisher === undefined ? [] : [m.publisher]);
const encodingOf = (x: Index, r: Transmission) => x.definitions.get(x.messages.get(r.messageId)?.definition ?? '')?.encodings.find((e) => e.id === r.encodingId);

const signal: Reference = { to: 'signal', among: (x) => x.signals };
const subsystem: Reference = { to: 'subsystem', among: (x) => x.subsystems };
const device: Reference = { to: 'LRU', among: (x) => x.devices };
const bus: Reference = { to: 'bus', among: (x) => x.buses };
const protocol: Reference = { to: 'bus type', among: (x) => x.protocols };
const type: Reference = { to: 'LRU type', among: (x) => x.types };
const message: Reference = { to: 'message', among: (x) => x.messages };
const definition: Reference = { to: 'definition revision', among: (x) => x.definitions };
/** Another revision of the same definition or interface. */
const sibling: Reference = { to: 'revision', among: (_x, [owner]) => ids((owner as { revisions: { id: string }[] }).revisions) };
const portType: Reference = { to: 'port type', among: (x, at) => new Set((at[1] as InterfaceRevision).typeIds.flatMap((id) => x.types.get(id)?.ports.map((p) => p.id) ?? [])) };

/** A part of what is described once for each unit, in the description that the LRU is on. */
const hardware = (deviceOf: (at: Place) => string, useOf: (at: Place) => HardwareUse | undefined = (at) => at.at(-1) as HardwareUse) => {
  const found = (x: Index, at: Place) => { const pin = pinOf(x, deviceOf(at)); return pin === undefined ? undefined : partsOf(pin?.hardware); };
  const own = (x: Index, at: Place) => { const all = found(x, at); return all && all.find((y) => y.id === useOf(at)?.of); };
  return {
    use: {
      of: { to: 'hardware of the description', among: (x, at) => { const all = found(x, at); return all && ids(all); } } satisfies Reference as Reference,
      mode: { to: 'mode of the hardware', among: (x, at) => { const p = own(x, at); return p && ('modes' in p ? ids<{ id: string }>(p.modes) : NONE); } } satisfies Reference as Reference,
      own: { field: 'text', value: 'text', reason: 'text' },
    },
    wire: { to: 'wire of the hardware', among: (x, at) => { const p = own(x, at); return p && ('wires' in p ? ids(p.wires) : NONE); } } satisfies Reference as Reference,
  } as const;
};
const ofEnd = hardware((at) => (at.at(-2) as { device: string }).device);
const [ofSource, ofReceiver] = [hardware(([l]) => (l as DiscreteLink).from), hardware(([l]) => (l as DiscreteLink).to)];
const [wireFrom, wireTo] = [hardware(([l]) => (l as DiscreteLink).from, ([l]) => (l as DiscreteLink).sourceUse), hardware(([l]) => (l as DiscreteLink).to, ([l]) => (l as DiscreteLink).receiverUse)];
/** A connector of the same description. */
const ownConnector: Reference = { to: 'connector of the description', among: (_x, at) => ids((at[1] as InterfaceRevision).hardware?.connectors ?? []) };
const connectorType: Reference = { to: 'connector type', among: (x) => x.connectorTypes };

const requirements = { id: 'text', title: 'text', url: 'text' } as const;
const code = { name: 'text', unit: 'text', value: 'text', raw: 'text', signalId: signal } as const;
const layout = { colLeft: 'text', colRight: 'text', tickNote: 'text', fields: { tag: 'own', name: 'text', color: 'text', detail: 'text', signalId: signal, code } } as const;
const frame = { id: 'own', label: 'text', address: 'text', signalIds: signal, layout, code: { name: 'text', icdId: 'text' } } as const;
const stated = { ref: 'text' } as const;
const errors = { offset: stated, gain: stated, linearity: stated, dnl: stated, reference: stated, noise: stated, offsetDrift: stated, gainDrift: stated, referenceDrift: stated, enob: stated } as const;
const end = {
  device,
  port: { to: 'port', typed: true, among: (x, at) => { const d = x.devices.get((at.at(-1) as { device: string }).device); return d && new Set(d.ports.map((p) => p.name)); } } satisfies Reference as Reference,
  description: 'text', converter: { description: 'text' }, impedanceOhm: stated, errors, filter: { cutoffHz: stated, delayMs: stated, requiredRejectionDb: stated },
  pins: {
    connector: { to: 'connector', typed: true, among: (x, at) => { const { device: of } = at.at(-2) as { device: string }; return x.devices.has(of) ? x.connectors.get(of) ?? NONE : undefined; } } satisfies Reference as Reference,
    high: 'text', low: 'text', shield: 'text',
  },
  responseMs: stated, transferMs: stated, convertMs: stated, use: ofEnd.use,
} as const;
const { device: _device, port: _port, description: _description, use: _use, ...sharedEnd } = end;
const part = { id: 'own', name: 'text', configurable: 'text' } as const;
/** What a library package calls something, and where it is from, leads to nothing in the project. */
const origin = { id: 'text', label: 'text', supplier: 'text', source: 'text', hash: 'text' } as const;
const head = { id: 'own', label: 'text', released: { by: 'text', date: 'text', checksum: 'text' }, basedOn: sibling, origin } as const;

const block: Reference = { to: 'block', among: (x) => x.blocks.blocks };
const blockPort: Reference = { to: 'port', among: (x) => x.blocks.ports };
/** Where a line can come from. */
const lineStart: Reference = { to: 'start of a line', among: (x) => x.blocks.ends };
const chartState: Reference = { to: 'state', among: (x) => x.blocks.states };
/** A basic type is a word, and so is a number. Only an ID leads somewhere. */
const blockType = { base: { to: 'type of blocks', among: (x) => x.blocks.types, only: /^ICD-BTY-/ } satisfies Reference as Reference, unit: 'text' } as const;
const enumValue: Reference = { to: 'value of an enumeration', among: (x) => x.blocks.values, only: /^ICD-BTY-/ };
const blockAction = { id: 'own', port: blockPort, value: 'text', unit: 'text' } as const;

/** Of names within words, such as in a title or beside a pin, the last name is shown when the record is gone. So those are text. */
export const REFERENCES: Described<InstanceDesign> = {
  signals: {
    id: 'own', name: 'text', description: 'text', unit: 'text', range: 'text', resolution: 'text', enumValues: { name: 'text', meaning: 'text' }, owner: 'text', validWhen: 'text', staleAfter: 'text',
    valueOnLoss: 'text', positiveDirection: 'text', requirements, retiredBy: signal, replaces: signal, libraryIds: 'text',
  },
  subsystems: { id: 'own', name: 'text' },
  definitions: { id: 'own', revisions: { ...head, name: 'text', subsystemId: subsystem, description: 'text', signalIds: signal, requirements, encodings: { id: 'own', name: 'text', frames: frame }, aside: 'text' } },
  interfaces: {
    id: 'own',
    revisions: {
      ...head, name: 'text', description: 'text', typeIds: type,
      outputs: { id: 'own', definition, ports: portType, encodings: { to: 'encoding', among: (x, at) => { const r = x.definitions.get((at.at(-1) as InterfaceOutput).definition); return r && ids(r.encodings); } } },
      inputs: { id: 'own', name: 'text', accepts: definition, ports: portType, resolution: { signalId: signal } },
      hardware: {
        connectors: { ...part, ref: 'text', type: connectorType, pins: { ...portType, under: 'port' } },
        discretes: { ...part, port: portType, modes: { id: 'own', name: 'text', rows: 'text' }, wires: { id: 'own', name: 'text', contact: { connector: ownConnector, pin: 'text' } } },
        analog: {
          ...part, port: portType,
          modes: { id: 'own', name: 'text', scaling: { signalId: signal }, end: { ...sharedEnd, pins: { ...sharedEnd.pins, connector: ownConnector }, settleMs: stated, complianceV: stated, muxMs: stated, acquireMs: stated, senseOhm: stated, onInvalid: 'text' } },
        },
      },
      // How a workbook was read then. What it names can be gone since.
      supplierSheets: { port: 'text', document: 'text', revision: 'text', file: 'text', sheet: 'text', sum: 'text', date: 'text', rows: 'text', left: { page: 'text', id: 'text', name: 'text', says: 'text', reason: 'text' } },
    },
  },
  messages: {
    id: 'own', definition, publisher: device, publishersToSettle: device, code: 'text',
    output: { to: 'output', among: (x, [m]) => outputsAt(x, (m as PublishedMessage).publisher) },
  },
  subscriptions: {
    id: 'own', messageId: message, device, input: { to: 'input', among: (x, [s]) => inputsAt(x, (s as Subscription).device) },
    bindings: {
      realizationId: { to: 'realization', among: (x, [s]) => { const { messageId } = s as Subscription; return x.messages.has(messageId) ? x.sent.get(messageId) ?? NONE : undefined; } },
      port: { to: 'port', among: (x, [s]) => { const d = x.devices.get((s as Subscription).device); return d && ids(d.ports); } },
    },
  },
  realizations: {
    id: 'own', messageId: message, bus, title: 'text', rateNote: 'text', note: 'text', unassignedLayout: layout, aside: 'text',
    port: { to: 'port', among: (x, [r]) => {
      const m = x.messages.get((r as Transmission).messageId);
      const by = m && publishers(m).map((id) => x.devices.get(id));
      return by && (by.includes(undefined) ? undefined : new Set(by.flatMap((d) => d!.ports.map((p) => p.id))));
    } },
    encodingId: { to: 'encoding', among: (x, [r]) => { const of = x.definitions.get(x.messages.get((r as Transmission).messageId)?.definition ?? ''); return of && ids(of.encodings); } },
    frames: { ...frame, of: { to: 'frame', among: (x, [r]) => { const e = encodingOf(x, r as Transmission); return e && ids(e.frames); } } },
    channels: {
      id: 'own', signalId: signal, description: 'text', cable: { description: 'text', resistanceOhm: stated }, code: { name: 'text' },
      source: { ...end, settleMs: stated, complianceV: stated },
      receivers: { ...end, muxMs: stated, acquireMs: stated, senseOhm: stated, onInvalid: 'text' },
    },
  },
  devices: {
    id: 'own', uid: 'own', name: 'text', code: 'text', kept: 'text', title: 'text', subsystemId: subsystem, typeId: type, supplier: 'text', hardwarePart: 'text', softwarePart: 'text', assuranceLevel: 'text',
    power: { supply: 'text', typical: 'text', maximum: 'text', holdUp: 'text', powerUp: 'text' }, redundancy: { group: 'text', channel: 'text' }, aside: 'text',
    // An input that the interface of now does not have is no fault: the ID is kept for when it does again.
    strapped: { input: 'text', address: 'text' },
    sampling: { method: { to: 'sampling method', among: (x) => x.methods } },
    interfaceRevision: { to: 'description revision', among: (x) => x.interfaces },
    ports: { id: 'own', name: 'text', aside: 'text', bus, portId: { to: 'port of the LRU type', among: (x, [d]) => { const t = x.types.get((d as { typeId?: string }).typeId ?? ''); return t && ids(t.ports); } } },
  },
  buses: { id: 'own', name: 'text', code: 'text', kept: 'text', protocol, kind: 'text', settings: 'text', color: 'text', fill: 'text' },
  mappings: {
    device, signalId: signal, variable: 'text', type: 'text', unit: 'text', requirement: 'text', simulation: 'text', aside: 'text',
    // A path that is not there, or not there any more, is no fault in the data: the name is then set aside, and kept.
    frameId: 'text', port: 'text',
    // The same of a discrete that was taken away.
    discreteId: 'text',
    subscriptionId: { to: 'receiver', among: (x, [m]) => ({ has: (id) => x.subscriptions.get(id)?.device === (m as { device: string }).device }) },
  },
  sourceNeeds: { id: 'own', signalId: signal, receiver: device, own: { device, reason: 'text' } },
  blocks: {
    id: 'own', name: 'text', description: 'text', parent: block, lrus: device, lowLevel: requirements, highLevel: requirements, source: { path: 'text', symbol: 'text', target: 'text' },
    ports: {
      id: 'own', name: 'text', description: 'text', type: blockType, from: lineStart, calls: blockPort, passesOn: blockPort, initial: enumValue,
      call: { parameters: { id: 'own', name: 'text', type: blockType }, returns: blockType },
      icd: { id: 'own', lru: device, signal, message, discrete: { to: 'discrete', among: (x) => x.discretes } satisfies Reference as Reference },
    },
    // What is typed in a chart is a text, which Checks reads. The ports that have a unit there are named by key.
    chart: { start: chartState, states: { id: 'own', name: 'text', description: 'text', outer: chartState, start: chartState, entry: blockAction, during: blockAction, exit: blockAction }, transitions: { id: 'own', description: 'text', from: chartState, to: chartState, condition: 'text', units: 'text' } },
    logic: { elements: { id: 'own', name: 'text', description: 'text', kind: 'text', from: lineStart, value: enumValue, tolerance: 'text', type: blockType, start: enumValue } },
  },
  blockTypes: {
    id: 'own', name: 'text', description: 'text', base: 'text', header: 'text', cppName: 'text', target: 'text', initial: 'text',
    members: { id: 'own', name: 'text', type: blockType, initial: enumValue }, values: { id: 'own', name: 'text', number: 'text', description: 'text' },
  },
  // Kept from old data because they lead nowhere.
  unplaced: { messageId: 'text', device: 'text', role: 'text' },
  discreteLinks: { bus, from: device, to: device, source: 'text', receiver: 'text', discretes: { id: 'own', name: 'text', type: 'text', pins: 'text', trueLabel: 'text', falseLabel: 'text', fromWire: wireFrom.wire, toWire: wireTo.wire }, sourceUse: ofSource.use, receiverUse: ofReceiver.use },
  connectors: { dev: device, ref: 'own', type: connectorType, pins: { ...bus, only: /^ICD-BUS-\d+$/ }, use: { ...hardware(([c]) => (c as { dev: string }).dev).use, mode: 'text' } },
  connectorTypes: { id: 'own', label: 'text', standard: 'text', list: 'text' },
  samplingMethods: { id: 'own', label: 'text', summary: 'text' },
  deviceTypes: { id: 'own', name: 'text', manufacturer: 'text', partNumber: 'text', revision: 'text', libraryIds: 'text', portChanges: { text: 'text', reason: 'text' }, ports: { id: 'own', protocol, variant: 'text', electrical: 'text', connectorPins: 'text', resource: 'text' } },
  // What it follows is built in.
  busTypes: { name: 'own', description: 'text', base: 'text', settings: { name: 'text', unit: 'text', value: 'text', description: 'text' }, color: 'text', fill: 'text', address: { noun: 'text' } },
  // What requirement IDs called something. It stays when that is gone.
  requirementIds: { from: 'text', codes: 'text' },
};

function outputsAt(x: Index, by: string | undefined) {
  if (by === undefined) return NONE;
  const pin = pinOf(x, by);
  return pin === undefined ? undefined : pin ? ids<InterfaceOutput>(pin.outputs) : NONE;
}
function inputsAt(x: Index, by: string) {
  const pin = pinOf(x, by);
  return pin === undefined ? undefined : pin ? ids<InterfaceInput>(pin.inputs) : NONE;
}

const isReference = (x: unknown): x is Reference => typeof x === 'object' && x !== null && 'among' in x;

/** Every kind of reference there is, by where it stands: "devices.interfaceRevision". */
export const kindsOfReference = (): string[] => {
  const walk = (x: unknown, path: string): string[] => (isReference(x) ? [path] : typeof x !== 'object' || x === null ? [] : Object.entries(x).flatMap(([k, y]) => walk(y, path ? `${path}.${k}` : k)));
  return walk(REFERENCES, '');
};

export interface Found {
  /** "devices.interfaceRevision" */
  kind: string;
  /** Collection and key of the record it stands in. */
  record: [collection: string, key: string];
  /** The same in every version of a design that has this reference. */
  key: string;
  /** Record or part it stands in, for people. */
  item: string;
  to: string;
  id: string;
  leads: boolean;
  typed: boolean;
}

/** The parts of a table that are more than words, worked out once for each. */
const led = new WeakMap<object, [string, object][]>();
function leading(table: object): [string, object][] {
  const had = led.get(table);
  if (had) return had;
  const next = Object.entries(table).filter((x): x is [string, object] => typeof x[1] === 'object' && !holdsNone(x[1]));
  led.set(table, next);
  return next;
}
const holdsNone = (table: object): boolean => !isReference(table) && leading(table).length === 0;

/**
 * Every reference in a design, or only those that lead nowhere. An empty one is a value that is missing, not a reference.
 * A save asks this of the whole design, so nothing is made for a record in which nothing is found: the way into it is kept
 * in one list each for the values and the names, and its key is worked out only for what is given back.
 */
export function referencesOf(d: InstanceDesign, which: 'all' | 'dangling' = 'all'): Found[] {
  const index = indexOf(d);
  const out: Found[] = [];
  /** The record and the parts in it on the way to what is looked at. Whoever is given it does not keep it. */
  const at: object[] = [];
  const names: string[] = [];
  let [collection, record]: [string, object] = ['', d];
  const visit = (table: unknown, value: unknown): void => {
    if (value === undefined || value === null || typeof table !== 'object' || table === null) return;
    if (Array.isArray(value)) { for (const x of value) visit(table, x); return; }
    if (isReference(table)) {
      if (typeof value === 'object') { for (const x of Object.values(value)) visit(table, table.under && typeof x === 'object' && x !== null ? (x as Record<string, unknown>)[table.under] : x); return; }
      if (typeof value !== 'string' || value === '' || (table.only && !table.only.test(value))) return;
      const leads = table.among(index, at)?.has(value) ?? true;
      if (leads && which === 'dangling') return;
      const [owner] = at as { name?: string; variable?: string }[];
      const part = (at.slice(1).reverse() as { id?: string }[]).find((x) => x.id !== undefined)?.id;
      const [kind, key] = [names.join('.'), keyOf(collection, record) ?? ''];
      const item = part ?? (collection === 'devices' ? owner.name ?? key : collection === 'mappings' ? `Variable ${owner.variable}` : key);
      out.push({ kind, record: [collection, key], key: [kind, key, part ?? '', value].join('/'), item, to: table.to, id: value, leads, typed: !!table.typed });
      return;
    }
    if (typeof value !== 'object') return;
    at.push(value);
    for (const [k, inner] of leading(table)) {
      const next = (value as Record<string, unknown>)[k];
      if (next === undefined) continue;
      names.push(k);
      visit(inner, next);
      names.pop();
    }
    at.pop();
  };
  for (const [name, table] of Object.entries(REFERENCES)) {
    const records = d[name as keyof InstanceDesign];
    if (!Array.isArray(records)) continue;
    collection = name;
    names.push(name);
    for (const x of records as object[]) { record = x; visit(table, x); }
    names.pop();
  }
  return out;
}

/** A reference that leads nowhere, in words. `say` gives the name of an ID. */
export const nowhere = (x: Found, say: (id: string) => string = (id) => id): string =>
  `${say(x.item)}: ${x.to === protocol.to ? `Has the bus type ${x.id}, which this project does not define and this version does not know.` : `Refers to ${x.to} ${say(x.id)}, which does not exist.`}`;

/**
 * Whether a person is told of it when they save or merge. Not of a variable whose source is gone: the delete that does it says so, Checks
 * reports it, and Software lists it. Nor of a name that may be typed before there is such a thing.
 */
export const asksAbout = (x: Found): boolean => !x.typed && x.kind !== 'mappings.subscriptionId';

/** What leads nowhere in a design and did not in any of the others, once each. */
export function newlyDangling(d: InstanceDesign, ...before: InstanceDesign[]): Found[] {
  const found = referencesOf(d, 'dangling');
  if (!found.length) return found;
  const known = new Set(before.flatMap((x) => referencesOf(x, 'dangling').map((y) => y.key)));
  return found.filter((x) => !known.has(x.key) && !!known.add(x.key));
}
