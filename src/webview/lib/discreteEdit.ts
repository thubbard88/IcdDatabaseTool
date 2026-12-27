import { NUMBERS } from './newNumbers';
import { settled } from '../../storage/names';
import type { Bus, Connector, Device, Discrete, DiscreteLink, PinDef, PortType, Project } from '../../core/model/types';
import { attachDevice, busNameProblem, detachDevice, diagramFor, portProblem } from './busEdit';
import { contactIds, EMPTY_PIN } from './connectorFace';
import { connectorLibrary, findType } from './connectorTypes';
import { same } from './diff';
import { directionOf, endpointsOf, typeOf, wiringFaults } from './ports';
import { carriesLevels } from '../../core/protocols';
import { busByName, deviceById, devicesOn, isAttached, plural } from './routing';
import { keepRemoved, nextId as nextRecordId } from './usedIds';
import { BAR_H, CARD_H, CARD_W, straightPoints, topology } from './topology';

/**
 * The rules behind adding, editing and deleting a discrete.
 *
 * A discrete is one wire of a link between two LRUs. Creating one also makes
 * whatever it needs and does not find: the link, a port at each end, a
 * connector and its pin. What may be left out is listed by `notSet`, so that
 * the form and the screen can say so.
 *
 * Editing one is judged against the project without it (`without`), so that its
 * own name and pins do not stand in its way, and then puts it back.
 */

/** In place of a link or connector that exists: make a new one. Not a possible name, since names have no spaces. */
export const NEW = '+ new';
/** In place of a connector: the discrete names a pin that no connector has. Kept as written until another is chosen. */
export const AS_WRITTEN = '+ as written';

export type Side = 'from' | 'to';

export interface EndForm {
  device: string;
  /** Name of the port to wire, when the LRU has none on the link yet. */
  port: string;
  /** Connector.ref, NEW, or '' while no pin is assigned. */
  connector: string;
  newRef: string;
  newType: string;
  pin: string;
  /** The pin as the discrete had it, when no connector has it. */
  written?: string;
}

type State = Discrete['activeState'];

export interface DiscreteForm {
  name: string;
  activeState: State | '';
  trueLabel: string;
  falseLabel: string;
  unpoweredSource: State | '';
  from: EndForm;
  to: EndForm;
  /** DiscreteLink.bus, NEW, or '' while it has not been chosen. */
  link: string;
  busName: string;
  /** Electrical characteristics as typed, by label. */
  source: Record<string, string>;
  receiver: Record<string, string>;
  /** The discrete being edited, and where it was. Absent for a new one. */
  own?: { id: string; bus: string; from: EndForm; to: EndForm };
}

/** What to call the control a problem belongs to: "name", "from.pin", "source.Leakage when open". */
export type Problems = Record<string, string>;

type Quantity = 'current' | 'voltage' | 'time';
const SOURCE: [label: string, q?: Quantity][] = [['Output'], ['Maximum sink current', 'current'], ['Voltage when closed', 'voltage'], ['Leakage when open', 'current']];
const RECEIVER: [label: string, q?: Quantity][] = [['Input'], ['Reads ground below', 'voltage'], ['Reads open above', 'voltage'], ['Debounce', 'time'], ['Max latency', 'time']];
const QUANTITY = new Map<string, Quantity | undefined>([...SOURCE, ...RECEIVER].map(([label, q]) => [label, q]));
const UNITS: Record<Quantity, Record<string, number>> = {
  current: { A: 1, mA: 1e-3, 'µA': 1e-6, 'μA': 1e-6, uA: 1e-6 },
  voltage: { V: 1, mV: 1e-3 },
  time: { s: 1, ms: 1e-3, 'µs': 1e-6, 'μs': 1e-6, us: 1e-6 },
};
export const EXAMPLES: Record<string, string> = {
  Output: 'Switch to ground', 'Maximum sink current': '200 mA', 'Voltage when closed': '0.5 V', 'Leakage when open': '10 µA',
  Input: 'Pulled up internally', 'Reads ground below': '1.5 V', 'Reads open above': '3.5 V', Debounce: '20 ms', 'Max latency': '50 ms',
};

const emptyEnd = (): EndForm => ({ device: '', port: '', connector: '', newRef: '', newType: 'DE-9', pin: '' });

export const emptyForm = (p: Project): DiscreteForm => ({
  name: '', activeState: '', trueLabel: '', falseLabel: '', unpoweredSource: '', from: emptyEnd(), to: emptyEnd(), link: '', busName: suggestLinkName(p),
  // An open / ground discrete is by definition a switch to ground.
  source: { Output: 'Switch to ground' }, receiver: {},
});

const inner = (name: string) => name.trim().replace(/^\[/, '').replace(/\]$/, '').trim().replace(/\s+/g, ' ');
export const bracketed = (name: string): string => (inner(name) ? `[${inner(name)}]` : '');
const plain = (name: string) => inner(name).replace(/[\s_]+/g, ' ').toLowerCase();

/** A new ID for a discrete, that none ever had: also none committed, baselined or since removed. */
export function nextDiscreteId(p: Project, from = NUMBERS): string {
  const part = (d: Pick<Project, 'buses' | 'discreteLinks'>) => [d.buses.map((b) => b.id), d.discreteLinks];
  const seen = JSON.stringify([part(p), part(p.committed), p.baselines.map((b) => b.snapshot && part(b.snapshot)), p.history.map((h) => h.changes),
    // A name that is kept for one that is gone would be that of the new one.
    p.signalBindings]);
  return from.source('ICD-DSC-', new Set([...seen.matchAll(/ICD-DSC-\d+/g)].map((m) => m[0])))();
}

function suggestLinkName(p: Project): string {
  const taken = new Set(p.buses.map((b) => b.name.toLowerCase()));
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (!taken.has(`disc-${letter}`.toLowerCase())) return `DISC-${letter}`;
  for (let n = 1; ; n++) if (!taken.has(`disc-${n}`)) return `DISC-${n}`;
}

/* ---------- Links and ports ---------- */

export const linksBetween = (p: Project, from: string, to: string): DiscreteLink[] => p.discreteLinks.filter((l) => l.from === from && l.to === to);

/** The link the discrete goes on: NEW when there is none to choose from, '' while there is a choice to make. */
export function chosenLink(p: Project, f: DiscreteForm): string {
  const links = linksBetween(p, f.from.device, f.to.device);
  return !links.length ? NEW : f.link === NEW || links.some((l) => l.bus === f.link) ? f.link : '';
}
const existingLink = (p: Project, f: DiscreteForm) => linksBetween(p, f.from.device, f.to.device).find((l) => l.bus === chosenLink(p, f));

/** Whether the LRU still has to be given a port on the link. */
export function needsPort(p: Project, f: DiscreteForm, side: Side): boolean {
  const d = deviceById(p, f[side].device);
  const link = chosenLink(p, f);
  return !!d && link !== '' && (link === NEW || !isAttached(d, link));
}

/** Pins kept for a discrete on a connector, when its text leads to a pin that carries its link. */
function ownPin(p: Project, device: string, text: string, bus: string): { ref: string; pin: string } | undefined {
  for (const c of connectorsOf(p, device)) {
    const pin = Object.keys(c.pins).find((id) => `${c.ref}-${id}` === text && c.pins[id][1] === bus);
    if (pin !== undefined) return { ref: c.ref, pin };
  }
  return undefined;
}

const UNASSIGNED = 'not assigned';
const pinTexts = (d: Discrete): Record<Side, string> => {
  const [from, to = ''] = d.pins.split(' to ').map((x) => (x === UNASSIGNED ? '' : x));
  return { from, to };
};

const locate = (p: Project, id: string) => {
  const link = p.discreteLinks.find((l) => l.discretes.some((d) => d.id === id));
  return link && { link, discrete: link.discretes.find((d) => d.id === id)! };
};

/** The form as it stands for a discrete that exists. */
export function formOf(p: Project, id: string): DiscreteForm | undefined {
  const at = locate(p, id);
  if (!at) return undefined;
  const { link, discrete: d } = at;
  const end = (side: Side): EndForm => {
    const device = link[side];
    const text = pinTexts(d)[side];
    const own = ownPin(p, device, text, link.bus);
    return {
      ...emptyEnd(), device, port: suggestPort(p, device, side), newRef: suggestRef(p, device),
      ...(own ? { connector: own.ref, pin: own.pin } : text ? { connector: AS_WRITTEN, written: text } : {}),
    };
  };
  const [from, to] = [end('from'), end('to')];
  return {
    ...emptyForm(p), name: d.name, activeState: d.activeState, trueLabel: d.trueLabel, falseLabel: d.falseLabel, unpoweredSource: d.unpoweredSource,
    from, to, link: link.bus, source: Object.fromEntries(link.source), receiver: Object.fromEntries(link.receiver), own: { id, bus: link.bus, from, to },
  };
}

const freeing = (p: Project, taken: (c: Connector, id: string) => boolean): Project => ({
  ...p, connectors: p.connectors.map((c) => {
    const left = Object.entries(c.pins).filter(([id]) => !taken(c, id));
    return left.length === Object.keys(c.pins).length ? c : { ...c, pins: Object.fromEntries(left) };
  }),
});

/** The project with one discrete taken off its link and its pins free. The link stays, even with nothing on it. */
export function without(p: Project, id: string | undefined): Project {
  const at = id === undefined ? undefined : locate(p, id);
  if (!at) return p;
  const { link, discrete } = at;
  const texts = pinTexts(discrete);
  const mine = (['from', 'to'] as const).flatMap((side) => {
    const own = ownPin(p, link[side], texts[side], link.bus);
    return own ? [`${link[side]}|${own.ref}|${own.pin}`] : [];
  });
  const q = freeing(p, (c, pin) => mine.includes(`${c.dev}|${c.ref}|${pin}`));
  return { ...q, discreteLinks: p.discreteLinks.map((l) => (l === link ? { ...l, discretes: l.discretes.filter((d) => d !== discrete) } : l)) };
}

const against = (side: Side): PortType['direction'] => (side === 'from' ? 'Receive' : 'Transmit');

/** Discrete ports of the LRU's type that are not wired yet and work in this direction. */
export function freePorts(p: Project, device: string, side: Side): string[] {
  const d = deviceById(p, device);
  return d ? endpointsOf(p, d).filter((e) => !e.bus && e.type && carriesLevels(e.type) && directionOf(e) !== against(side)).map((e) => e.name) : [];
}

function suggestPort(p: Project, device: string, side: Side): string {
  const [ready] = freePorts(p, device, side);
  if (ready) return ready;
  const taken = new Set(deviceById(p, device)?.ports.map((x) => x.name.toLowerCase()));
  const base = side === 'from' ? 'DISC OUT' : 'DISC IN';
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** Another LRU has other ports and connectors, so everything about that end starts again. */
export const withDevice = (p: Project, f: DiscreteForm, side: Side, device: string): DiscreteForm => ({
  ...f, link: '', [side]: { ...emptyEnd(), device, port: device ? suggestPort(p, device, side) : '', newRef: device ? suggestRef(p, device) : '' },
});

/* ---------- Connector pins ---------- */

export const connectorsOf = (p: Project, device: string): Connector[] => p.connectors.filter((c) => c.dev === device);

function suggestRef(p: Project, device: string): string {
  for (let n = 1; ; n++) if (!connectorsOf(p, device).some((c) => c.ref.toLowerCase() === `j${n}`)) return `J${n}`;
}

/** Pins that discretes say they use at a device, as "J4-1". The connector may not say so, or not exist yet. */
function claimedPins(p: Project, device: string): Set<string> {
  return new Set(p.discreteLinks.flatMap((l) => l.discretes.flatMap((d) => {
    const { from, to } = pinTexts(d);
    return [l.from === device ? from : '', l.to === device ? to : ''].filter(Boolean);
  })));
}

const refOf = (e: EndForm) => (e.connector === NEW ? e.newRef.trim() : e.connector);

/** Contacts nothing uses yet, neither on the connector nor by a discrete that names them. */
export function freePins(p: Project, e: EndForm): string[] {
  if (!e.connector) return [];
  const c = connectorsOf(p, e.device).find((x) => x.ref === e.connector);
  const type = findType(connectorLibrary(p), e.connector === NEW ? e.newType : c?.type ?? '');
  const claimed = claimedPins(p, e.device);
  return type ? contactIds(type).filter((id) => !c?.pins[id]?.some(Boolean) && !claimed.has(`${refOf(e)}-${id}`)) : [];
}

const pinText = (e: EndForm) => (e.connector === AS_WRITTEN ? e.written ?? '' : e.connector && e.pin ? `${refOf(e)}-${e.pin}` : '');
const sameEnd = (a: EndForm, b: EndForm) => a.device === b.device && a.connector === b.connector && a.pin === b.pin;

const pinName = (name: string) => inner(name).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'DISCRETE';

/** Puts one end on its pin. `before` is the project with the discrete where it was, so what someone wrote for the pin moves with it. */
function addPin(p: Project, f: DiscreteForm, side: Side, bus: string, before: Project): Project {
  const e = f[side];
  if (!e.connector || e.connector === AS_WRITTEN) return p;
  const ref = refOf(e);
  const far = side === 'from' ? 'to' : 'from';
  const other = f[far];
  const was = f.own?.[side];
  const old = was && was.device === e.device ? connectorsOf(before, was.device).find((c) => c.ref === was.connector)?.pins[was.pin] : undefined;
  const oldName = f.own && locate(before, f.own.id)?.discrete.name;
  // A name made here follows the discrete; one that someone chose does not.
  const chosen = old && oldName !== undefined && (oldName === bracketed(f.name) || !new RegExp(`^${pinName(oldName)}(_\\d+)?$`).test(old[0])) ? old[0] : '';
  const goes = pinText(other) ? `${other.device} ${pinText(other)}` : '';
  const made: Connector[] = e.connector === NEW ? [{ dev: e.device, ref, type: e.newType, gender: 'pin', pins: {} }] : [];
  return {
    ...p,
    connectors: [...p.connectors, ...made].map((c) => {
      if (c.dev !== e.device || c.ref !== ref) return c;
      // Two pins of a connector may not share a name.
      const names = new Set(Object.values(c.pins).map((x) => x[0]));
      const base = chosen || pinName(f.name);
      let name = base;
      for (let n = 2; names.has(name); n++) name = `${base}_${n}`;
      const pin: PinDef = [name, bus, old?.[2] || (side === 'from' ? 'Out' : 'In'), old?.[3] ?? EMPTY_PIN[3], old && sameEnd(f.own![far], other) ? old[4] : goes];
      return { ...c, pins: { ...c.pins, [e.pin]: pin } };
    }),
  };
}

/* ---------- Electrical characteristics ---------- */

export interface Limit {
  label: string;
  value: string;
  /** Already recorded on a link the discrete is put on, for all its discretes. Joining them does not change it. */
  fixed: boolean;
  /** The same as is stored. */
  kept: boolean;
}

/** The characteristics of one end: what the link has, then what is typed. */
export function limits(p: Project, f: DiscreteForm, end: 'source' | 'receiver'): Limit[] {
  const link = existingLink(p, f);
  const has = link?.[end] ?? [];
  const own = link !== undefined && link.bus === f.own?.bus;
  const labels = [...new Set([...has.map(([l]) => l), ...(end === 'source' ? SOURCE : RECEIVER).map(([l]) => l)])];
  return labels.map((label) => {
    const stored = has.find(([l]) => l === label)?.[1] ?? '';
    const typed = f[end][label];
    const value = own ? typed ?? stored : stored || (typed ?? '');
    return { label, value, fixed: !own && stored !== '', kept: value === stored };
  });
}

/** In A, V or s. Undefined when it cannot be read. */
function readLimit(label: string, text: string): number | undefined {
  const q = QUANTITY.get(label);
  const m = /^[<>≤≥]?\s*(\d+(?:\.\d+)?)\s*(\S+)$/.exec(text.trim());
  const scale = q && m ? UNITS[q][m[2]] : undefined;
  return m && scale !== undefined ? Number(m[1]) * scale : undefined;
}

function limitProblems(p: Project, f: DiscreteForm, add: (field: string, text: string) => void) {
  const all = (['source', 'receiver'] as const).flatMap((end) => limits(p, f, end).map((x) => ({ ...x, field: `${end}.${x.label}` })));
  for (const x of all) {
    const q = QUANTITY.get(x.label);
    if (q && !x.kept && x.value.trim() && readLimit(x.label, x.value) === undefined) add(x.field, `Enter a ${q} with its unit, for example ${EXAMPLES[x.label]}.`);
  }
  const compare = (low: string, high: string, ok: (a: number, b: number) => boolean, text: (a: string, b: string) => string) => {
    const [a, b] = [low, high].map((label) => all.find((x) => x.label === label)!);
    const [x, y] = [readLimit(low, a.value), readLimit(high, b.value)];
    if (x === undefined || y === undefined || ok(x, y)) return;
    // Two values that were there before are not what is being changed.
    const typed = [b, a].find((l) => !l.kept);
    if (typed) add(typed.field, text(a.value.trim(), b.value.trim()));
  };
  compare('Voltage when closed', 'Reads ground below', (a, b) => a < b, (a, b) => `The closed output is at ${a}, but the receiver reads ground only below ${b}.`);
  compare('Reads ground below', 'Reads open above', (a, b) => a <= b, (a, b) => `Ground is read below ${a}, which overlaps open above ${b}.`);
  compare('Debounce', 'Max latency', (a, b) => a <= b, (a, b) => `A debounce of ${a} is longer than the ${b} allowed.`);
}

/* ---------- Problems, and what is left open ---------- */

function endProblems(p: Project, f: DiscreteForm, side: Side, add: (field: string, text: string) => void) {
  const e = f[side];
  const d = deviceById(p, e.device);
  if (!d) { add(`${side}.device`, `Choose the ${side === 'from' ? 'source' : 'receiver'} LRU.`); return; }
  if (needsPort(p, f, side)) {
    const bad = portProblem(p, d.id, e.port) ?? portFault(p, d, e.port.trim(), side);
    if (bad) add(`${side}.port`, bad);
  }
  // A pin that stays where it was is not judged again, so a fault it already had does not stop other edits.
  if (!e.connector || e.connector === AS_WRITTEN || (f.own && sameEnd(f.own[side], e) && e.connector !== NEW)) return;
  if (e.connector === NEW) {
    const ref = e.newRef.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(ref)) add(`${side}.newRef`, 'Name the connector with letters and digits, for example J4.');
    else if (connectorsOf(p, d.id).some((c) => c.ref.toLowerCase() === ref.toLowerCase())) add(`${side}.newRef`, `${d.id} already has a connector ${ref}.`);
    if (!findType(connectorLibrary(p), e.newType)) add(`${side}.newType`, 'Choose a connector type.');
  } else if (!connectorsOf(p, d.id).some((c) => c.ref === e.connector)) {
    add(`${side}.connector`, `${d.id} has no connector ${e.connector}.`);
    return;
  }
  if (!e.pin) add(`${side}.pin`, 'Choose a pin, or set the connector to Not assigned yet.');
  else if (!freePins(p, e).includes(e.pin)) add(`${side}.pin`, `${pinText(e)} is already used, or not on this connector.`);
}

/** Why the hardware behind a port cannot be this end of a discrete. Judged as if it were wired. */
function portFault(p: Project, d: Device, port: string, side: Side): string | undefined {
  const bus: Bus = { name: NEW, id: NEW, protocol: 'Discrete', kind: '', settings: [], color: '', fill: '', diagram: { kind: 'link', route: 'straight' } };
  const q = attachDevice({ ...p, buses: [...p.buses, bus] }, NEW, d.id, port);
  const wired = deviceById(q, d.id)!;
  const e = endpointsOf(q, wired).find((x) => x.bus === NEW);
  if (!e) return undefined;
  if (e.missing) return `${typeOf(p, d)?.name} has no port ${e.portId}, which ${port} refers to.`;
  if (e.type && !carriesLevels(e.type)) return `${d.id} ${port} is a ${e.type.protocol} port, not a discrete one.`;
  if (directionOf(e) === against(side)) return `${d.id} ${port} can only ${side === 'from' ? 'receive' : 'transmit'}.`;
  return wiringFaults(q, e, NEW)[0];
}

export function formProblems(p: Project, f: DiscreteForm): Problems {
  const out: Problems = {};
  // The first problem of a control is the one to mend first.
  const add = (field: string, text: string) => { out[field] ??= text; };
  const name = inner(f.name);
  const twin = p.discreteLinks.flatMap((l) => l.discretes).find((d) => plain(d.name) === plain(f.name));
  if (!name) add('name', 'Give the discrete a name.');
  else if (/[[\]]/.test(name)) add('name', 'Use brackets only around the whole name.');
  else if (twin) add('name', `${twin.name} already exists as ${twin.id}. Choose another name.`);
  if (!f.activeState) add('activeState', 'Choose the state of the wire that means active.');
  if (!f.unpoweredSource) add('unpoweredSource', 'Choose what the output does without power.');
  if (!f.trueLabel.trim()) add('trueLabel', 'Say what the active state means, for example Healthy.');
  if (!f.falseLabel.trim()) add('falseLabel', 'Say what the other state means, for example Not healthy.');
  else if (f.falseLabel.trim().toLowerCase() === f.trueLabel.trim().toLowerCase()) add('falseLabel', 'The two states need different meanings.');
  endProblems(p, f, 'from', add);
  endProblems(p, f, 'to', add);
  if (f.to.device && f.to.device === f.from.device) add('to.device', 'Choose another LRU. A discrete joins two of them.');
  const link = chosenLink(p, f);
  if (!link) add('link', 'Choose the link it belongs to.');
  else if (link === NEW) {
    const bad = busNameProblem(p, f.busName);
    if (bad) add('busName', bad.replace('Give the bus', 'Give the link'));
  } else if (!carriesLevels(busByName(p, link) ?? { protocol: '' })) add('link', `${link} is not in the project as a discrete link. Choose New link.`);
  limitProblems(p, f, add);
  return out;
}

/** What may be left out and has been, in plain words. */
export function notSet(p: Project, f: DiscreteForm): string[] {
  const pins = (['from', 'to'] as const).filter((side) => f[side].device)
    .flatMap((side) => (!pinText(f[side]) ? [`a pin on ${f[side].device}`] : f[side].connector === AS_WRITTEN ? [`a connector on ${f[side].device} with pin ${pinText(f[side])}`] : []));
  const blank = (['source', 'receiver'] as const).flatMap((end) => limits(p, f, end).filter((x) => !x.value.trim()).map((x) => `${end} ${x.label.toLowerCase()}`));
  return [...pins, ...blank];
}

/* ---------- Saving it ---------- */

/** A straight line between the two LRUs when nothing is in its way, otherwise a bar below the diagram as for a new bus. */
function placeLink(p: Project, from: Device, to: Device): Bus['diagram'] {
  const [[x1, y1], [x2, y2]] = straightPoints(from, to);
  const t = to.diagram;
  const lands = x1 === x2 ? x2 > t.x && x2 < t.x + CARD_W : y2 > t.y && y2 < t.y + CARD_H;
  const g = topology(p);
  const inWay = [
    ...g.cards.filter((c) => c.id !== from.id && c.id !== to.id).map((c) => ({ ...c, w: CARD_W, h: CARD_H })),
    ...g.boxes.map((b) => ({ ...b, h: BAR_H })),
  ].some((r) => Math.max(x1, x2) > r.x && Math.min(x1, x2) < r.x + r.w && Math.max(y1, y2) > r.y && Math.min(y1, y2) < r.y + r.h);
  const doubled = p.buses.some((b) => b.diagram.kind === 'link' && b.diagram.route === 'straight' && isAttached(from, b.name) && isAttached(to, b.name));
  return lands && !inWay && !doubled ? { kind: 'link', route: 'straight' } : diagramFor(p);
}

/** The link an edit would leave with nothing on it. */
export function emptied(p: Project, f: DiscreteForm): string | undefined {
  const link = chosenLink(p, f);
  return f.own && link && link !== f.own.bus && !p.discreteLinks.find((l) => l.bus === f.own!.bus)?.discretes.length ? f.own.bus : undefined;
}

/**
 * The project with the discrete added, or changed, and everything made for it.
 * Unchanged when the form has a problem or says nothing new.
 */
export function saveDiscrete(before: Project, f: DiscreteForm): Project {
  const was = f.own && locate(before, f.own.id);
  if (f.own && !was) return before;
  const p = without(before, f.own?.id);
  if (Object.keys(formProblems(p, f)).length) return before;
  const old = existingLink(p, f);
  const bus = old?.bus ?? f.busName.trim();
  const [from, to] = [deviceById(p, f.from.device)!, deviceById(p, f.to.device)!];
  const made: Bus = { name: bus, id: nextRecordId(p, 'buses'), protocol: 'Discrete', kind: 'Discrete, open / ground', color: '#d7a6f5', fill: '#1f2126', diagram: placeLink(p, from, to), settings: [] };
  let q: Project = old ? p : settled({ ...p, buses: [...p.buses, made] });
  for (const side of ['from', 'to'] as const) {
    if (needsPort(p, f, side)) q = attachDevice(q, bus, f[side].device, f[side].port);
    q = addPin(q, f, side, bus, before);
  }
  const pins = [pinText(f.from), pinText(f.to)];
  const texts = was && pinTexts(was.discrete);
  const discrete: Discrete = {
    id: was?.discrete.id ?? nextDiscreteId(p), name: bracketed(f.name), type: was?.discrete.type ?? 'Open / ground', activeState: f.activeState as State, unpoweredSource: f.unpoweredSource as State,
    // Text that says the same is left as someone wrote it.
    pins: texts && texts.from === pins[0] && texts.to === pins[1] ? was.discrete.pins : pins.some(Boolean) ? pins.map((x) => x || UNASSIGNED).join(' to ') : '',
    trueLabel: f.trueLabel.trim(), falseLabel: f.falseLabel.trim(),
  };
  const rows = (end: 'source' | 'receiver') => limits(p, f, end).map((x): [string, string] => [x.label, x.kept ? x.value : x.value.trim()])
    // A link keeps the rows it has; one it lacks is added only with a value.
    .filter(([label, value]) => !old || value !== '' || old[end].some(([l]) => l === label));
  const place = was && was.link.bus === bus ? was.link.discretes.indexOf(was.discrete) : old?.discretes.length ?? 0;
  const link: DiscreteLink = { bus, from: from.id, to: to.id, discretes: [...(old?.discretes ?? [])], source: rows('source'), receiver: rows('receiver') };
  link.discretes.splice(place, 0, discrete);
  q = { ...q, discreteLinks: old ? q.discreteLinks.map((l) => (l === old ? link : l)) : [...q.discreteLinks, link] };
  const left = emptied(p, f);
  if (left && !removal(q, left)?.inUse.length) q = removeDiscrete(q, left);
  return same(q, before) ? before : q;
}

/* ---------- Deleting ---------- */

export interface Removal {
  /** The link goes too: it was asked for, or this is the last discrete on it. */
  whole: boolean;
  discretes: Discrete[];
  /** Pins made free: "FCC-A J4-1". */
  pins: string[];
  /** Ports taken off the LRUs: "FCC-A DISC OUT". */
  ports: string[];
  /** What else refers to the link. It can be deleted only when this is empty. */
  inUse: string[];
}

const linkPin = (link: DiscreteLink) => (c: Connector, id: string) => (c.dev === link.from || c.dev === link.to) && c.pins[id][1] === link.bus;
const pinsWhere = (p: Project, test: (c: Connector, id: string) => boolean) => p.connectors.flatMap((c) => Object.keys(c.pins).filter((id) => test(c, id)).map((id) => `${c.dev} ${c.ref}-${id}`));

/** What deleting a discrete, or with no ID its whole link, takes with it and what stands in the way. */
export function removal(p: Project, bus: string, id?: string): Removal | undefined {
  const link = p.discreteLinks.find((l) => l.bus === bus);
  const one = link?.discretes.find((d) => d.id === id);
  if (!link || (id !== undefined && !one)) return undefined;
  if (one && link.discretes.length > 1) {
    const q = without(p, one.id);
    const all = (x: Project) => pinsWhere(x, () => true);
    return { whole: false, discretes: [one], pins: all(p).filter((x) => !all(q).includes(x)), ports: [], inUse: [] };
  }
  const mine = linkPin(link);
  const carried = p.realizations.filter((r) => r.bus === bus).map((r) => r.id);
  const others = devicesOn(p, bus).filter((d) => d.id !== link.from && d.id !== link.to).map((d) => d.id);
  const pins = pinsWhere(p, (c, x) => c.pins[x][1] === bus && !mine(c, x));
  return {
    whole: true, discretes: link.discretes, pins: pinsWhere(p, mine),
    ports: [...new Set([link.from, link.to])].flatMap((dev) => (deviceById(p, dev)?.ports ?? []).filter((x) => x.bus === bus).map((x) => `${dev} ${x.name}`)),
    inUse: [
      ...(carried.length ? [`${plural(carried.length, 'message')} on it: ${carried.join(', ')}`] : []),
      ...(others.length ? [`a port on ${others.join(', ')}`] : []),
      ...(pins.length ? [`${plural(pins.length, 'pin')} on other LRUs: ${pins.join(', ')}`] : []),
      ...(p.discreteLinks.filter((l) => l.bus === bus).length > 1 ? ['another link with the same name'] : []),
    ],
  };
}

/** Deletes a discrete, or with no ID the link with its bus, ports and pins. Connectors stay. Unchanged while something else refers to it. */
export function removeDiscrete(p: Project, bus: string, id?: string): Project {
  const out = removal(p, bus, id);
  if (!out || out.inUse.length) return p;
  if (!out.whole) return without(p, id);
  const link = p.discreteLinks.find((l) => l.bus === bus)!;
  const q = [link.from, link.to].reduce((x, dev) => detachDevice(x, bus, dev), freeing(p, linkPin(link)));
  return keepRemoved(p, { ...q, buses: q.buses.filter((b) => b.name !== bus), discreteLinks: q.discreteLinks.filter((l) => l !== link) });
}
