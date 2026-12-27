import type { AnalogChannel, AnalogEnd } from '../../../core/model/types';
import { channelFields, endFields as fieldsOfEnd, put, type AnalogField, type FieldGroup, type Obj } from '../../../core/analogEdit';
import { compareLimits, quantityOf, readLimit, RECEIVER, SOURCE } from '../../../core/discreteLevels';
import { EXAMPLES } from '../../../core/discreteEdit';
import { fieldsOfPart, partsOf, pinField, wireField, type Part, type PartKind, type Side } from '../../../core/instances/hardware';
import type { HardwareContent, HardwarePart, SharedAnalog, SharedPin } from '../../../core/instances/types';

/**
 * One part of the hardware of a description while a person enters it (issue 408): what a new one begins with, what is
 * wrong with it, and how it goes into the description. A part, a mode or a wire that is new has an empty ID.
 */

export type EndPart = Extract<Part, { side: Side }>;
type DiscretePart = Extract<Part, { kind: 'discrete' }>;
type AnalogPart = Extract<Part, { kind: 'analog' }>;
type AnalogMode = SharedAnalog['modes'][number];

/** "connector", "discrete output at D1". */
export const partWords = (p: { kind: PartKind; side?: Side; port?: string }): string =>
  (p.kind === 'connector' ? 'connector' : `${p.kind} ${p.side === 'source' ? 'output' : 'input'}${p.port ? ` at ${p.port}` : ''}`);
/** What stands beside the name of a part, without what the name says already: "Main connector" is not followed by "connector", nor "D1" by "at D1". */
export function besideName(p: { name: string; kind: PartKind; side?: Side; port?: string }): string {
  const words = partWords({ ...p, port: p.name === p.port ? undefined : p.port });
  return p.name.toLowerCase().endsWith(words) ? '' : `${words}, `;
}
export const PROTOCOL = { discrete: 'Discrete', analog: 'Analog' } as const;
export const FIRST_MODE = 'Usual';

/** What nobody has said yet is empty, so that nothing is chosen for the person. */
export function newPart(kind: PartKind): Part {
  const head = { id: '', name: '', configurable: [] };
  if (kind === 'connector') return { kind, ...head, ref: '', type: '', gender: '' as never, pins: {} };
  const end = { ...head, port: '', side: '' as never };
  return kind === 'discrete' ? { kind, ...end, modes: [{ id: '', name: FIRST_MODE, rows: [] }], wires: [{ id: '', name: '' }] }
    : { kind, ...end, modes: [{ id: '', name: FIRST_MODE, quantity: '' as never, end: {} as AnalogMode['end'] }] };
}

/** A new mode begins as the one that is on screen. */
export const withMode = <P extends EndPart>(p: P, like: number): P => ({ ...p, modes: [...p.modes, { ...structuredClone(p.modes[like]), id: '', name: '' }] });

// ---------------------------------------------------------------------------
// Discretes

/** What the wire means in this aircraft is said on the discrete itself. */
const INSTALLED = 'Max latency';
/** The rows of the form: those that are there, and the usual ones of this side. */
export const rowLabels = (side: Side, rows: [string, string][]): string[] => [...new Set([...rows.map(([k]) => k), ...(side === 'source' ? SOURCE : side ? RECEIVER : []).map(([k]) => k).filter((k) => k !== INSTALLED)])];
export const withRow = (rows: [string, string][], label: string, value: string): [string, string][] => (rows.some(([k]) => k === label) ? rows.map((r) => (r[0] === label ? [label, value] : r)) : [...rows, [label, value]]);
/** Why a text cannot be this property, or undefined when it can. */
export function limitProblem(label: string, value: string): string | undefined {
  const q = quantityOf(label);
  return q && value.trim() && readLimit(label, value) === undefined ? `Enter a ${q} with its unit, for example ${EXAMPLES[label]}.` : undefined;
}

// ---------------------------------------------------------------------------
// Analog ends

/** The fields of a mode, in the groups of the form of an analog channel. A connector is chosen from those of the description. */
export function analogGroups(side: Side, mode: Pick<AnalogMode, 'quantity' | 'end'>, connectors: string[], unit = ''): FieldGroup[] {
  const channel = { quantity: mode.quantity } as AnalogChannel;
  const wire = channelFields(channel, unit)[0].fields.filter((f) => f.key === 'quantity' || (f.key === 'scaling' && side === 'source'));
  const pins = (f: AnalogField): AnalogField => (f.key !== 'pins' ? f : {
    ...f, help: connectors.length ? undefined : 'Add the connector to the description first.',
    parts: f.parts.map((x) => (x.name === 'connector' ? { ...x, type: 'choice' as const, options: connectors.map((c) => [c, c] as const) } : x)),
  });
  return [
    { title: 'On the wire', fields: wire },
    ...fieldsOfEnd(side, channel, mode.end as AnalogEnd, []).map((g) => ({ ...g, fields: g.fields.filter((f) => f.key !== 'port' && f.key !== 'description').map(pins) })),
  ];
}
/** The mode as the groups read it: connectors by their name, and no signal in the scaling. */
export function shownMode(m: AnalogMode, refOf: (id: string) => string): Obj {
  const { signalId: _signal, ...scaling } = m.scaling ?? { signalId: '' };
  const { pins } = m.end;
  return { ...m.end, ...(pins ? { pins: { ...pins, connector: refOf(pins.connector) } } : {}), ...(m.quantity ? { quantity: m.quantity } : {}), ...(Object.keys(scaling).length ? { scaling } : {}) };
}
export function withAnalogField(m: AnalogMode, key: string, value: unknown, idOf: (ref: string) => string, signalId: string): AnalogMode {
  if (key === 'quantity') return { ...m, quantity: value as AnalogMode['quantity'] };
  if (key === 'scaling') { const { scaling: _old, ...rest } = m; return value === undefined ? rest : { ...rest, scaling: { signalId: m.scaling?.signalId ?? signalId, ...(value as Omit<NonNullable<AnalogMode['scaling']>, 'signalId'>) } }; }
  const given = key === 'pins' && value ? { ...(value as { connector: string }), connector: idOf((value as { connector: string }).connector) } : value;
  return { ...m, end: put(m.end as unknown as Obj, key.split('.'), given) as unknown as AnalogMode['end'] };
}

// ---------------------------------------------------------------------------
// What each LRU may set

/** Every field that an LRU could be allowed to set for itself, as `configurable` has it. A wire that is new has no name for its fields yet. */
export function openable(p: Part, connectors: string[]): string[] {
  if (p.kind === 'connector') return ['type', 'gender', ...Object.keys(p.pins).flatMap((c) => (['name', 'port', 'use', 'direction'] as const).map((f) => pinField(c, f)))];
  const said = p.modes.flatMap((m) => [...(fieldsOfPart(p, m.id)?.keys() ?? [])]);
  if (p.kind === 'discrete') {
    const states = p.side === 'source' ? p.wires.filter((w) => w.id).flatMap((w) => [wireField(w.id, 'activeState'), wireField(w.id, 'unpowered')]) : [];
    return [...new Set([...rowLabels(p.side, p.modes.flatMap((m) => m.rows)), ...states])];
  }
  // What the form shows as one field can be several here.
  const keys = p.modes.flatMap((m) => analogGroups(p.side, m, connectors).flatMap((g) => g.fields.flatMap((f) => (f.key === 'filter' ? ['filter.response', 'filter.order'] : [f.key]))));
  return [...new Set([...keys, ...said])];
}

// ---------------------------------------------------------------------------
// Into the description

const isBlank = (p: SharedPin | undefined) => !p || (!p.name.trim() && !p.port && !p.use?.trim() && !p.direction);
export const EMPTY: SharedPin = { name: '', direction: '' };

/** What is stored of what was typed. A row, or a contact, that says nothing goes, unless it was there like that. */
export function cleaned(p: Part, was?: Part): Part {
  const head = { name: p.name.trim() || (p.kind === 'connector' ? p.ref.trim() : p.port) };
  if (p.kind === 'connector') {
    const had = was?.kind === 'connector' ? was.pins : {};
    const pins = Object.fromEntries(Object.entries(p.pins).flatMap(([c, x]) => (isBlank(x) && !(Object.hasOwn(had, c) && isBlank(had[c])) ? [] : [[c, { ...x, name: x.name.trim() }]])));
    return { ...p, ...head, ref: p.ref.trim(), pins, configurable: p.configurable.filter((f) => !f.startsWith('pins.') || Object.keys(pins).some((c) => f.startsWith(`pins.${c}.`))) };
  }
  if (p.kind === 'analog') return { ...p, ...head, modes: p.modes.map((m) => ({ ...m, name: m.name.trim() })) };
  const empty = new Set((was?.kind === 'discrete' ? was.modes : []).flatMap((m) => m.rows.filter(([, v]) => v === '').map(([k]) => `${m.id} ${k}`)));
  const states = new Set(p.wires.filter((w) => w.id).flatMap((w) => [wireField(w.id, 'activeState'), wireField(w.id, 'unpowered')]));
  const gone = (was?.kind === 'discrete' ? was.wires : []).flatMap((w) => [wireField(w.id, 'activeState'), wireField(w.id, 'unpowered')]).filter((f) => !states.has(f));
  return {
    ...p, ...head, configurable: p.configurable.filter((f) => !gone.includes(f)),
    modes: p.modes.map((m) => ({ ...m, name: m.name.trim(), rows: m.rows.map(([k, v]): [string, string] => [k, v.trim()]).filter(([k, v]) => v || empty.has(`${m.id} ${k}`)) })),
    wires: p.wires.map((w) => { const { contact, ...rest } = w; return { ...rest, name: w.name.trim() || p.port, ...(contact?.connector ? { contact } : {}) }; }),
  };
}

const LISTS = { connector: 'connectors', discrete: 'discretes', analog: 'analog' } as const;
/** The hardware with this part in the place of the one with its ID, or as a new one. */
export function putPart(h: HardwareContent | undefined, part: Part): HardwareContent {
  const { kind, ...x } = part;
  const all = (h?.[LISTS[kind]] ?? []) as HardwarePart[];
  const at = x.id ? all.findIndex((y) => y.id === x.id) : -1;
  return { ...h, [LISTS[kind]]: at < 0 ? [...all, x] : all.map((y, i) => (i === at ? x : y)) };
}
/** Without it, and without the lists that are then empty: a description that says nothing of hardware is stored as before. */
export function withoutPart(h: HardwareContent | undefined, id: string): HardwareContent | undefined {
  const left = Object.entries(h ?? {}).flatMap(([k, xs]) => { const ys = (xs as HardwarePart[]).filter((y) => y.id !== id); return ys.length ? [[k, ys]] : []; });
  return left.length ? Object.fromEntries(left) : undefined;
}

/** What is wrong with it, by the box that it is about. What the whole description has to say of it comes from the edit. */
export function partProblems(h: HardwareContent | undefined, p: Part): Record<string, string> {
  const out: Record<string, string> = {};
  if (p.kind === 'connector') {
    if (!p.ref.trim()) out.ref = 'Say what it is called on the unit, such as J1.';
    else if (partsOf(h).some((x) => x.kind === 'connector' && x.id !== p.id && x.ref === p.ref.trim())) out.ref = `The description has a connector ${p.ref.trim()} already.`;
    if (!p.type) out.type = 'Choose the type.';
    if (!p.gender) out.gender = 'Choose pins or sockets.';
    return out;
  }
  if (!p.port) out.port = 'Choose the port.';
  if (!p.side) out.side = 'Choose what it is.';
  const names = p.modes.map((m) => m.name.trim());
  names.forEach((n, i) => { if (!n) out[`mode.${i}`] = 'Give the mode a name.'; else if (names.indexOf(n) < i) out[`mode.${i}`] = `Two modes are called ${n}.`; });
  if (p.kind === 'discrete') discreteProblems(p, out);
  else analogProblems(p, out);
  return out;
}
function discreteProblems(p: DiscretePart, out: Record<string, string>): void {
  p.modes.forEach((m, i) => {
    for (const [label, value] of m.rows) { const why = limitProblem(label, value); if (why) out[`row.${i}.${label}`] = why; }
    const of = (label: string) => m.rows.find(([k]) => k === label)?.[1] ?? '';
    for (const c of compareLimits(of)) if (c.kind === 'overlap' && c.fits === false) out[`row.${i}.${c.low}`] = `Ground is read below ${c.a}, which overlaps open above ${c.b}.`;
  });
  p.wires.forEach((w, i) => { if (w.contact?.connector && !w.contact.pin) out[`wire.${i}.pin`] = 'Choose the pin.'; });
}
function analogProblems(p: AnalogPart, out: Record<string, string>): void {
  p.modes.forEach((m, i) => {
    const say = (key: string, text: string) => { out[`field.${i}.${key}`] = p.modes.length > 1 ? `${m.name || `Mode ${i + 1}`}: ${text}` : text; };
    if (!m.quantity) say('quantity', 'Say whether it is a voltage or a current.');
    if (!m.end.kind) say('kind', 'Choose the kind.');
    if (!m.end.wiring) say('wiring', 'Choose the wiring.');
    if (m.end.filter && !m.end.filter.response) say('filter', 'Choose the response of the filter.');
    if (m.scaling && !m.scaling.signalId) say('signal', 'Choose the signal that the scaling is for.');
  });
}
