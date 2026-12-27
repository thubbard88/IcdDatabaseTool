import { analogChecks } from '../analogChecks';
import { discreteLevels } from '../checks/discretes';
import type { Finding } from '../checks/types';
import { same } from '../diff';
import type { Discrete, Project } from '../model/types';
import { withBusTypes } from '../protocols';
import { list } from '../routing';
import { refTo } from '../stored/names';
import { fieldsOfPart, hardwareNow, hardwareOf, linkRead, partsOf, usesHardware, wireField, type Part } from './hardware';
import { hardwareFindings } from './hardwareChecks';
import { fieldsHere, keepAt, labelOf, namesAt, placesOf, takeBack, valuesAt, valueText, type Place } from './hardwareUse';
import { asProject } from './sharedEdit';
import type { Edited, HardwareUse, InstanceDesign, InterfaceRevision, Note, SharedPin, StoredConnector, StoredLink } from './types';
import { deviceName, deviceOf, interfaceRevision } from './values';

/**
 * What a move to another revision of a description does to the hardware of the LRUs that move (issue 408, section 3 of
 * docs/design/shared-hardware.md): what a person has to say before it can be done, what changes, what stays, and what no
 * longer fits. Nothing is said of a project whose LRUs use no hardware of a description.
 */

/** Settles something with the values that are there now. */
export const OWN = 'own';
const OFF = 'off';
interface Open { key: string; device: string; text: string; otherwise: string; required?: true; options: { value: string; label: string }[] }

const modesOf = (p: Part) => ('modes' in p ? p.modes : []);
const wiresOf = (p: Part) => ('wires' in p ? p.wires : []);
const called = (r: InterfaceRevision) => `${r.name} ${r.label}`;
const usedPlaces = (d: InstanceDesign, devices: readonly string[]) => (usesHardware(d) ? placesOf(d, new Set(devices)).filter((x) => x.use) : []);

// ---------------------------------------------------------------------------
// Before the move

interface Turn { place: Place; of: string; mode?: string; wires: Map<string, string> }
/**
 * Parts, modes and wires in use that the revision does not have. Each has to be settled first: without a word an LRU would
 * lose what it is. `prepare` carries out what was said on the design that is moved, before the LRUs are on the revision.
 * What was not said is done there as if the LRU kept its values, so that the rest can be shown.
 */
export function lostHardware(d: InstanceDesign, devices: readonly string[], revisionId: string, picks: Record<string, string>): { choices: Open[]; open: Open[]; prepare: (next: InstanceDesign) => void } {
  const [choices, open, turns, own] = [[] as Open[], [] as Open[], [] as Turn[], new Set<string>()];
  const to = interfaceRevision(d, revisionId);
  const places = to ? usedPlaces(d, devices) : [];
  if (!to || !places.length) return { choices, open, prepare: () => {} };
  const was = hardwareOf(d);
  const parts = partsOf(to.hardware);
  const keep = { value: OWN, label: 'Keep the values as its own data' };
  /** What was picked. Undefined when nothing was, which stays open. */
  const ask = (c: Omit<Open, 'required' | 'otherwise'>): string | undefined => {
    const choice: Open = { ...c, otherwise: 'Choose one', required: true };
    choices.push(choice);
    const picked = c.options.find((o) => o.value === picks[c.key])?.value;
    if (picked === undefined) open.push(choice);
    return picked;
  };
  for (const place of places) {
    const { device, kind, at, title } = place;
    const use = place.use!;
    const old = was.unit(refTo(device))?.part(use.of, kind);
    // What leads nowhere already is an error that the move does not make.
    if (!old || (modesOf(old).length && !modesOf(old).some((m) => m.id === use.mode))) continue;
    const who = `${title} of ${deviceName(d, device)}`;
    const side = 'side' in old ? old.side : undefined;
    let part = parts.find((p) => p.id === use.of && p.kind === kind && (p.kind === 'connector' || p.side === side));
    if (!part) {
      const taken = new Set(places.filter((x) => x.device === device && x !== place).map((x) => x.use!.of));
      const others = parts.filter((p) => p.kind === kind && (p.kind === 'connector' ? !taken.has(p.id) : p.side === side && 'port' in old && p.port === old.port));
      const picked = ask({ key: `part:${at}`, device, text: `${who} is ${old.name}, which ${called(to)} does not have.`, options: [...others.map((p) => ({ value: p.id, label: `It is ${p.name}` })), keep] });
      if (picked === undefined || picked === OWN) { own.add(at); continue; }
      part = others.find((p) => p.id === picked)!;
    }
    let { mode } = use;
    if (kind !== 'connector' && !modesOf(part).some((m) => m.id === mode)) {
      const all = modesOf(part);
      const had = modesOf(old).find((m) => m.id === use.mode)?.name;
      const picked = part.id !== use.of && all.length === 1 ? all[0].id
        : ask({ key: `mode:${at}`, device, text: part.id === use.of ? `${who} is in the mode ${had}, which ${part.name} of ${called(to)} does not have.` : `${who} becomes ${part.name}, which has several modes.`, options: [...all.map((m) => ({ value: m.id, label: `The mode ${m.name}` })), keep] });
      if (picked === undefined || picked === OWN) { own.add(at); continue; }
      mode = picked;
    }
    const wires = new Map<string, string>();
    if (kind === 'discrete') {
      const key = place.side === 'source' ? 'fromWire' : 'toWire';
      const named = (place.record as StoredLink).discretes.filter((x) => x[key] !== undefined);
      const all = wiresOf(part);
      for (const x of named) {
        if (all.some((w) => w.id === x[key])) continue;
        const free = all.filter((w) => !named.some((y) => y !== x && y[key] === w.id));
        if (part.id !== use.of && named.length === 1 && all.length === 1) { wires.set(x.id, all[0].id); continue; }
        const wire = wiresOf(old).find((w) => w.id === x[key])?.name ?? x[key];
        wires.set(x.id, ask({ key: `wire:${at}/${x.id}`, device, text: `${x.name} of ${deviceName(d, device)} is the wire ${wire}, which ${part.name} of ${called(to)} does not have.`, options: [...free.map((w) => ({ value: w.id, label: `It is the wire ${w.name}` })), { value: OWN, label: 'Keep its states as its own' }] }) ?? OWN);
      }
    }
    if (part.id !== use.of || mode !== use.mode || wires.size) turns.push({ place, of: part.id, ...(mode === undefined ? {} : { mode }), wires });
  }
  return { choices, open, prepare: (next) => { if (own.size) keepAt(next, own); if (turns.length) turnAll(next, turns); } };
}

const tail = (wire: string) => wire.slice(wire.lastIndexOf('-') + 1);
/** Gives uses another part, mode or wires. What an LRU sets for a wire goes along with that. Changes the design it is given. */
function turnAll(next: InstanceDesign, turns: Turn[]): void {
  const h = hardwareNow(next);
  const by = new Map(turns.map((t) => [t.place.at, t]));
  const used = (t: Turn, u: HardwareUse, had: Map<string, string> = new Map()): HardwareUse => {
    const own = (u.own ?? []).flatMap((x) => {
      const old = [...had].find(([, wire]) => x.field.startsWith(`${tail(wire)}.`));
      const to = old && t.wires.get(old[0]);
      // A wire that is kept as it is has its states in the record.
      return to === undefined ? [x] : to === OWN ? [] : [{ ...x, field: wireField(to, x.field.slice(x.field.indexOf('.') + 1) as 'activeState') }];
    });
    return { of: t.of, ...(t.mode === undefined ? {} : { mode: t.mode }), ...(own.length ? { own } : {}) };
  };
  for (const c of next.connectors) { const t = by.get(`connectors/${c.dev}|${c.ref}`); if (t && c.use) c.use = used(t, c.use); }
  for (const r of next.realizations) for (const c of r.channels ?? []) {
    const ends: [string, { use?: HardwareUse }][] = [['source', c.source], ...c.receivers.map((x): [string, { use?: HardwareUse }] => [`receivers/${x.device}`, x])];
    for (const [side, e] of ends) {
      const t = by.get(`realizations/${r.id}/${c.id}/${side}`);
      if (t && e.use) e.use = used(t, e.use);
    }
  }
  next.discreteLinks = next.discreteLinks.map((l) => {
    const whole = linkRead(h, l);
    let out = l;
    for (const [side, key, use] of [['source', 'fromWire', 'sourceUse'], ['receiver', 'toWire', 'receiverUse']] as const) {
      const t = by.get(`discreteLinks/${l.bus}/${side}`);
      if (!t || !l[use]) continue;
      const had = new Map(l.discretes.flatMap((x) => (x[key] === undefined ? [] : [[x.id, x[key]] as const])));
      out = { ...out, [use]: used(t, l[use], had), discretes: out.discretes.map((x) => {
        const wire = t.wires.get(x.id);
        if (wire === undefined) return x;
        const { [key]: _old, ...rest } = x;
        const { activeState, unpoweredSource } = whole.discretes.find((y) => y.id === x.id) as Discrete;
        return { ...rest, ...(wire === OWN ? {} : { [key]: wire }), ...(side === 'source' && wire === OWN ? { activeState, unpoweredSource } : {}) };
      }) };
    }
    return out;
  });
}

// ---------------------------------------------------------------------------
// After the move

/** Values set here that the revision does not allow, or that say what it says as well. Each can be taken back. */
export function ownChoices(d: InstanceDesign, devices: readonly string[]): (Open & { step: (x: InstanceDesign, picked: string) => Edited })[] {
  return usedPlaces(d, devices).filter((x) => x.use!.own?.length).flatMap((x) => {
    const now = called(interfaceRevision(d, deviceOf(d, x.device)!.interfaceRevision)!);
    return (fieldsHere(d, x.at)?.fields ?? []).flatMap((f) => {
      if (!f.here || (f.here.problem === undefined && !f.here.same)) return [];
      const what = `${x.title} of ${deviceName(d, x.device)} sets its own "${f.label}", ${f.text}`;
      return [{
        key: `own:${x.at}:${f.field}`, device: x.device, text: f.here.same ? `${what}, and ${now} says the same.` : `${what}, which ${now} does not allow.`, otherwise: f.allowed ? 'Keep it, set here' : 'Keep it, as an error',
        options: [{ value: OFF, label: `Take it back: ${f.sharedText}` }], step: (y: InstanceDesign) => takeBack(y, x.at, f.field),
      }];
    });
  });
}

/** Every value of the hardware of one LRU that an edit changes, and those that it sets for itself and keeps on another revision. `shared` is said without what each LRU has of its own. */
export function hardwareChanges(before: InstanceDesign, after: InstanceDesign, device: string): { text: string; shared: string }[] {
  if (!usesHardware(before) && !usesHardware(after)) return [];
  const [a, b] = [before, after].map((d) => ({ d, h: hardwareOf(d), places: new Map(placesOf(d, new Set([device])).map((x) => [x.at, x])) }));
  const moved = deviceOf(before, device)?.interfaceRevision !== deviceOf(after, device)?.interfaceRevision;
  const out: { text: string; shared: string }[] = [];
  const ports = new Map(deviceOf(after, device)?.ports.flatMap((p) => (p.bus && p.portId !== undefined ? [[p.bus, p.portId] as const] : [])));
  for (const [at, y] of b.places) {
    const x = a.places.get(at);
    if (!x || (!x.use && !y.use)) continue;
    const part = y.use && b.h.unit(refTo(device))?.part(y.use.of, y.kind);
    const add = (label: string, words: (name: (id: string) => string) => string, discrete?: string) => {
      const name = namesAt(after, b.h, device);
      out.push({ text: `${discrete ?? y.title}, ${label}: ${words(name)}`, shared: `${part?.name ?? y.title}, ${label}: ${words((id) => ports.get(id) ?? name(id))}` });
    };
    const [was, is] = [valuesAt(a.h, x), valuesAt(b.h, y)];
    for (const field of new Set([...was.keys(), ...is.keys()])) {
      const [v, w] = [was.get(field), is.get(field)];
      if (same(v ?? '', w ?? '')) continue;
      const discrete = y.kind === 'discrete' ? (y.record as StoredLink).discretes.find((z) => field === `${z.id}.activeState` || field === `${z.id}.unpowered`)?.name : undefined;
      add(labelOf(y.kind, field), (name) => `${valueText(y.kind, field, v, name, was.get('quantity'))} becomes ${valueText(y.kind, field, w, name, is.get('quantity'))}.`, discrete);
    }
    if (!moved || !part || !y.use!.own?.length) continue;
    // What the description said and says of it, so that a person sees whether the reason still holds.
    const old = x.use && a.h.unit(refTo(device))?.part(x.use.of, x.kind);
    const [said, says] = [old && fieldsOfPart(old, x.use!.mode), fieldsOfPart(part, y.use!.mode)];
    for (const o of y.use!.own) add(labelOf(y.kind, o.field), (name) => {
      const [p, q] = [said, says].map((m) => valueText(y.kind, o.field, m?.get(o.field), name, m?.get('quantity')));
      return `${valueText(y.kind, o.field, o.value, name, is.get('quantity'))} stays, as it is set here. Reason: ${o.reason || 'none'}. The description ${p === q ? `says ${q}, as before` : `said ${p}, and says ${q} now`}.`;
    });
  }
  return out;
}

const thing = (p: SharedPin | undefined) => (p ? [p.port ?? null, p.use ?? null] : undefined);
/** What the harness of the LRUs no longer fits, with the contact, the wire and the far end. Nothing of the harness is changed. */
function contactNotes(before: InstanceDesign, after: InstanceDesign, places: Place[]): Note[] {
  const out: Note[] = [];
  const [was, is] = [hardwareOf(before), hardwareOf(after)];
  const now = new Map(placesOf(after, new Set(places.map((x) => x.device))).map((x) => [x.at, x]));
  for (const x of places) {
    const y = now.get(x.at);
    const [ref, name] = [refTo(x.device), deviceName(after, x.device)];
    const revision = interfaceRevision(after, deviceOf(after, x.device)?.interfaceRevision);
    const [a, b] = [was.unit(ref), is.unit(ref)];
    if (!y?.use || !a || !b || !revision) continue;
    const say = (text: string) => out.push({ kind: 'contact', device: x.device, record: x.at, text: `${text} The harness is not changed.` });
    /** "wire W14 to FCC-1", of a contact of this LRU as it is wired. */
    const wired = (connector: string, contact: string) => {
      const c = before.connectors.find((z) => z.dev === ref && z.ref === connector) as StoredConnector | undefined;
      const pin = c && Object.hasOwn(c.pins, contact) ? c.pins[contact] : undefined;
      return [pin?.[3] ? `wire ${pin[3]}` : '', pin?.[4] ? `to ${pin[4]}` : ''].filter(Boolean).join(' ');
    };
    if (x.kind === 'connector') {
      const [p, q] = [a.part(x.use!.of, 'connector'), b.part(y.use.of, 'connector')];
      if (!p || !q) continue;
      const used = Object.keys(p.pins).filter((c) => wired(x.title, c) || (p.pins[c].port !== undefined && a.port(p.pins[c].port!).bus));
      const words = (c: string) => [p.pins[c].name, wired(x.title, c)].filter(Boolean).join(', ');
      const [v, w] = [valuesAt(was, x), valuesAt(is, y)];
      const other = (['type', 'gender'] as const).filter((f) => !same(v.get(f), w.get(f)));
      if (other.length && used.length) say(`${x.title} of ${name}: ${other.map((f) => `${labelOf('connector', f)} ${valueText('connector', f, v.get(f))} becomes ${valueText('connector', f, w.get(f))}`).join(', ')} in ${called(revision)}. In use there: ${list(used.map((c) => `contact ${c} (${words(c)})`))}.`);
      for (const c of used) {
        if (same(thing(p.pins[c]), thing(q.pins[c]))) continue;
        const to = Object.keys(q.pins).filter((k) => q.pins[k].name === p.pins[c].name && same(thing(q.pins[k]), thing(p.pins[c])) && !same(thing(p.pins[k]), thing(q.pins[k])));
        say(`Contact ${c} of ${x.title} at ${name} (${words(c)}) is ${to.length ? `contact ${list(to)}` : q.pins[c] ? `for ${q.pins[c].port ?? (q.pins[c].use || 'nothing')}` : 'gone'} in ${called(revision)}.`);
      }
    } else if (x.kind === 'discrete') {
      const l = x.record as StoredLink;
      const key = x.side === 'source' ? 'fromWire' : 'toWire';
      const at = (u: typeof a, use: HardwareUse, discrete: string, link: StoredLink) => { const contact = u.part(use.of, 'discrete')?.wires.find((w) => w.id === link.discretes.find((z) => z.id === discrete)?.[key])?.contact; return contact && { ref: u.ref(contact.connector), pin: contact.pin }; };
      for (const z of l.discretes) {
        const [p, q] = [at(a, x.use!, z.id, l), at(b, y.use, z.id, y.record as StoredLink)];
        if (!p || same(p, q)) continue;
        const wire = wired(p.ref, p.pin);
        say(`${z.name} of ${name} was on contact ${p.pin} of ${p.ref}${wire ? ` (${wire})` : ''}, and ${q ? `is on contact ${q.pin} of ${q.ref}` : 'has none'} in ${called(revision)}.`);
      }
    } else {
      const [p, q] = [valuesAt(was, x).get('pins'), valuesAt(is, y).get('pins')] as ({ connector: string; high: string; low?: string; shield?: string } | undefined)[];
      if (!p || same(p, q)) continue;
      const wires = [p.high, p.low, p.shield].flatMap((c) => (c && wired(p.connector, c) ? [`${p.connector}-${c}, ${wired(p.connector, c)}`] : []));
      say(`${x.title} of ${name} was on ${valueText('analog', 'pins', p)}${wires.length ? ` (${wires.join('; ')})` : ''}, and ${q ? `is on ${valueText('analog', 'pins', q)}` : 'has no contacts'} in ${called(revision)}.`);
    }
  }
  return out;
}

/** What Checks says of the links and channels that these records are, and nothing of the rest of the project. */
function fitsOf(d: InstanceDesign, places: Place[]): Finding[] {
  const [links, channels] = [new Set(places.flatMap((x) => (x.kind === 'discrete' ? [x.at.split('/')[1]] : []))), new Set(places.flatMap((x) => (x.kind === 'analog' ? [x.at.split('/')[1]] : [])))];
  if (!links.size && !channels.size) return [];
  const mine = { ...d, discreteLinks: d.discreteLinks.filter((l) => links.has(l.bus)), realizations: d.realizations.filter((r) => channels.has(r.id)) };
  const p: Project = asProject(mine);
  return withBusTypes(d.busTypes, () => [...(links.size ? discreteLevels.check({ p }).findings ?? [] : []), ...(channels.size ? analogChecks(p).findings : [])]);
}

/** What no longer fits once the LRUs have moved: the harness, the LRU at the other end with both values, and what the description says of a wire. */
export function hardwareNotes(before: InstanceDesign, after: InstanceDesign, devices: readonly string[]): Note[] {
  const places = usedPlaces(before, devices);
  if (!places.length) return [];
  const ids = new Map(devices.map((id) => [deviceName(after, id), id]));
  const had = new Set(fitsOf(before, places).map((f) => f.id));
  const levels = fitsOf(after, places).filter((f) => !had.has(f.id) && f.level !== 'Info').map((f): Note => {
    const values = [f.actual, f.expected && `expected ${f.expected}`].filter((x): x is string => !!x && !f.text.includes(x.replace(/^expected /, ''))).join(', ');
    return { kind: 'levels', device: f.devices?.map((x) => ids.get(x)).find((x) => x !== undefined) ?? places[0].device, record: f.id, text: `${f.item}: ${f.text}${values ? ` It is ${values}.` : ''}` };
  });
  const known = new Set(hardwareFindings(before).map((f) => f.about));
  const moved = new Set(devices);
  // One that is not allowed is a choice, and is told there.
  const others = hardwareFindings(after).filter((f) => !known.has(f.about) && f.rule === 'hardware' && moved.has(f.device)).map((f): Note => ({ kind: 'levels', device: f.device, record: f.about, text: f.text }));
  return [...contactNotes(before, after, places), ...levels, ...others];
}
