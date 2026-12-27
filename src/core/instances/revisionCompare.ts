import { placeOf } from '../frames';
import { position } from '../layout';
import { limitsText } from '../expected/limits';
import { list } from '../routing';
import { canonical } from '../sha256';
import { fieldsOfPart, partsOf, pinOfField, WIRE_FIELD, type Part } from './hardware';
import { fieldText, labelOf, valueText } from './hardwareUse';
import type { DefinitionRevision, Encoding, InstanceDesign, InterfaceRevision } from './types';
import { definitionRevision } from './values';

/**
 * Two revisions of a description side by side (issue 326): what it says in meaning, apart from how it is packed. Outputs,
 * inputs, encodings and frames keep their IDs from one revision to the next, and are matched by them.
 */

export interface Compared {
  /** The message definitions that are another revision, which alone says nothing of what differs. */
  revisions: string[];
  meaning: string[];
  packing: string[];
  /** What it says of connectors, discretes and analog ends. */
  hardware: string[];
}

const value = (x: unknown) => (x === undefined || x === '' ? 'not stated' : String(x));
/** Parts by ID: those gone, those new and those in both. */
function matched<T extends { id: string }>(a: T[], b: T[]): { gone: T[]; added: T[]; both: [T, T][] } {
  const now = new Map(b.map((x) => [x.id, x]));
  const had = new Set(a.map((x) => x.id));
  return { gone: a.filter((x) => !now.has(x.id)), added: b.filter((x) => !had.has(x.id)), both: a.flatMap((x): [T, T][] => (now.has(x.id) ? [[x, now.get(x.id)!]] : [])) };
}

type Sent = Pick<Encoding['frames'][number], 'label' | 'address' | 'layout'>;
/** One word of ARINC 429 is 32 bits counted from 1, which nothing else is. */
const isWord = (f: Sent) => f.layout?.origin === 1 && f.layout.total === 32;
/** What a new frame is called: "word, label 331", "frame 0x18". */
export const newFrameText = (f: Sent, id = ''): string => { const at = f.label ?? f.address; return isWord(f) ? `word${at ? `, label ${at}` : ''}` : `frame ${f.address ?? f.label ?? id}`.trimEnd(); };
/** Signals that the layout calls something else than before, as the next workbook of a supplier does. The signal of the project keeps its name. */
export function renamedIn(d: Pick<InstanceDesign, 'signals'>, a: Sent['layout'], b: Sent['layout']): { signal: string; now: string }[] {
  const was = new Map((a?.fields ?? []).flatMap((f) => (f.signalId ? [[f.signalId, f.name] as const] : [])));
  return (b?.fields ?? []).flatMap((f) => (f.signalId && was.has(f.signalId) && was.get(f.signalId) !== f.name ? [{ signal: d.signals.find((s) => s.id === f.signalId)?.name ?? f.signalId, now: f.name }] : []));
}
/** A layout without what its fields are called and what is noted of them, which moves no bit. */
export const bitsAlone = (x: Sent['layout']) => x && { ...x, fields: x.fields.map(({ name: _n, detail: _d, ...f }) => f) };

function frames(out: Compared, d: InstanceDesign, name: string, a: Encoding, b: Encoding) {
  const signal = (id: string) => d.signals.find((s) => s.id === id)?.name ?? id;
  const { gone, added, both } = matched(a.frames, b.frames);
  const called = (f: Encoding['frames'][number]) => f.label ?? f.address ?? f.id;
  // A word is known by its label.
  const unit = (f: Encoding['frames'][number]) => (!isWord(f) ? 'frame' : f.label ?? f.address ? 'label' : 'word');
  for (const f of gone) out.packing.push(`${name}: ${unit(f)} ${called(f)} is gone.`);
  for (const f of added) out.packing.push(`${name}: a new ${newFrameText(f, f.id)}.`);
  for (const [x, y] of both) {
    const at = `${name}, ${unit(x)} ${called(x)}`;
    const said = out.packing.length;
    const renamed = renamedIn(d, x.layout, y.layout);
    for (const r of renamed) out.meaning.push(`${at}: ${r.signal} is renamed ${r.now} in this description. The signal keeps its name in the project.`);
    for (const [what, key, unit] of [['ID', 'address', ''], ['label', 'label', ''], ['rate', 'rateHz', ' Hz'], ['payload', 'payloadBytes', ' bytes'], ['priority', 'priority', ''], ['jitter', 'jitterMs', ' ms']] as const) {
      if (x[key] !== y[key]) out.packing.push(`${at}: ${what} ${value(x[key])}${x[key] === undefined ? '' : unit} becomes ${value(y[key])}${y[key] === undefined ? '' : unit}.`);
    }
    const fields = (f: typeof x) => new Map((f.layout?.fields ?? []).flatMap((z) => (z.signalId ? [[z.signalId, z] as const] : [])));
    const [was, is] = [fields(x), fields(y)];
    for (const id of new Set([...was.keys(), ...is.keys()])) {
      const [p, q] = [was.get(id), is.get(id)];
      if (!q) { out.packing.push(`${at}: ${signal(id)} has no bits any more.`); continue; }
      if (!p) { out.packing.push(`${at}: ${signal(id)} is in ${position(y.layout!, q)}.`); continue; }
      const [i, j] = [position(x.layout!, p), position(y.layout!, q)];
      if (i !== j) out.packing.push(`${at}: ${signal(id)} moves from ${i} to ${j}.`);
      for (const [what, key] of [['scale', 'scale'], ['offset', 'offset'], ['raw type', 'raw']] as const) {
        const [m, n] = [placeOf(x.layout, id)?.code?.[key], placeOf(y.layout, id)?.code?.[key]];
        if (m !== n) out.packing.push(`${at}: ${what} of ${signal(id)} ${value(m)} becomes ${value(n)}.`);
      }
    }
    // Whatever else differs is not left unsaid.
    if (out.packing.length > said || canonical(x) === canonical(y)) continue;
    const bare = (f: typeof x) => canonical({ ...f, layout: bitsAlone(f.layout) ?? null });
    if (bare(x) !== bare(y)) out.packing.push(`${at}: its layout or other settings differ.`);
    else if (!renamed.length) out.meaning.push(`${at}: a name or a note in it differs.`);
  }
}

function definitions(out: Compared, d: InstanceDesign, a: DefinitionRevision, b: DefinitionRevision) {
  const signal = (id: string) => d.signals.find((s) => s.id === id)?.name ?? id;
  const name = b.name;
  if (a.name !== b.name) out.meaning.push(`${a.name} is renamed to ${b.name}.`);
  if ((a.description ?? '') !== (b.description ?? '')) out.meaning.push(`${name}: the description differs.`);
  if (a.subsystemId !== b.subsystemId) out.meaning.push(`${name}: it belongs to another subsystem.`);
  const [more, less] = [b.signalIds.filter((x) => !a.signalIds.includes(x)), a.signalIds.filter((x) => !b.signalIds.includes(x))];
  if (more.length) out.meaning.push(`${name} also carries ${list(more.map(signal))}.`);
  if (less.length) out.meaning.push(`${name} no longer carries ${list(less.map(signal))}.`);
  const reqs = matched(a.requirements, b.requirements);
  const changed = reqs.both.filter(([x, y]) => canonical(x) !== canonical(y)).length;
  if (reqs.added.length || reqs.gone.length || changed) out.meaning.push(`${name}: requirements, ${reqs.added.length} new, ${reqs.gone.length} gone, ${changed} changed.`);
  const { gone, added, both } = matched(a.encodings, b.encodings);
  for (const e of gone) out.packing.push(`${name}: the encoding ${e.name ?? e.id} is gone.`);
  for (const e of added) out.packing.push(`${name}: a new encoding ${e.name ?? e.id}.`);
  for (const [x, y] of both) frames(out, d, `${name}${b.encodings.length > 1 ? `, ${y.name ?? y.id}` : ''}`, x, y);
}

const KIND = { connector: 'connector', source: 'output', receiver: 'input' } as const;
const kindOf = (p: Part) => (p.kind === 'connector' ? KIND.connector : `${p.kind} ${KIND[p.side]}`);
/** Parts, modes, wires and contacts, which keep their IDs too, or are known by their label on the connector. */
function hardwareLines(d: InstanceDesign, a: InterfaceRevision, b: InterfaceRevision): string[] {
  const out: string[] = [];
  const [was, is] = [partsOf(a.hardware), partsOf(b.hardware)];
  const refs = (parts: Part[]) => (id: string) => { const c = parts.find((p) => p.id === id); return c?.kind === 'connector' ? c.ref : id; };
  const [had, has] = [refs(was), refs(is)];
  const parts = matched(was, is);
  for (const p of parts.gone) out.push(`The ${kindOf(p)} ${p.name} is gone.`);
  for (const p of parts.added) out.push(`A new ${kindOf(p)} ${p.name}${p.kind === 'connector' ? '' : ` at ${p.port}`}.`);
  for (const [x, y] of parts.both) {
    const said = out.length;
    const say = (text: string) => { out.push(`${y.name}: ${text}`); };
    const turns = (what: string, p: string, q: string) => { if (p !== q) say(`${what} ${p} becomes ${q}.`); };
    if (x.name !== y.name) out.push(`${x.name} is renamed to ${y.name}.`);
    const values = (from: ReturnType<typeof fieldsOfPart>, to: typeof from, where: string) => {
      for (const f of new Set([...(from?.keys() ?? []), ...(to?.keys() ?? [])])) if (!pinOfField(f) && !(y.kind === 'discrete' && WIRE_FIELD.test(f)) && canonical(from?.get(f) ?? '') !== canonical(to?.get(f) ?? '')) turns(`${where}${fieldText(y, f)}`, valueText(x.kind, f, from?.get(f), had, from?.get('quantity')), valueText(y.kind, f, to?.get(f), has, to?.get('quantity')));
    };
    if (x.kind === 'connector' && y.kind === 'connector') {
      turns('it is called', x.ref, y.ref);
      values(fieldsOfPart(x), fieldsOfPart(y), '');
      for (const c of new Set([...Object.keys(x.pins), ...Object.keys(y.pins)])) if (canonical(x.pins[c] ?? null) !== canonical(y.pins[c] ?? null)) turns(labelOf('connector', `pins.${c}`), valueText('connector', `pins.${c}`, x.pins[c]), valueText('connector', `pins.${c}`, y.pins[c]));
    } else if (x.kind !== 'connector' && y.kind !== 'connector') {
      turns('the port', x.port, y.port);
      if (x.side !== y.side) say(`it is an ${KIND[y.side]} now.`);
      const modes = matched<{ id: string; name: string }>(x.modes, y.modes);
      for (const m of modes.gone) say(`the mode ${m.name} is gone.`);
      for (const m of modes.added) say(`a new mode ${m.name}.`);
      for (const [m, n] of modes.both) {
        turns('the mode', m.name, n.name);
        values(fieldsOfPart(x, m.id), fieldsOfPart(y, n.id), y.modes.length > 1 ? `${n.name}, ` : '');
        const signal = (p: Part, id: string) => { const s = p.kind === 'analog' ? p.modes.find((z) => z.id === id)?.scaling?.signalId : undefined; return s === undefined ? undefined : d.signals.find((z) => z.id === s)?.name ?? s; };
        const [s, t] = [signal(x, m.id), signal(y, n.id)];
        if (s !== undefined && t !== undefined) turns('the scaling is for', s, t);
      }
    }
    if (x.kind === 'discrete' && y.kind === 'discrete') {
      const wires = matched(x.wires, y.wires);
      for (const w of wires.gone) say(`the wire ${w.name} is gone.`);
      for (const w of wires.added) say(`a new wire ${w.name}.`);
      for (const [v, w] of wires.both) {
        turns('the wire', v.name, w.name);
        const of = y.wires.length > 1 ? `${w.name}, ` : '';
        for (const f of ['activeState', 'unpowered'] as const) turns(`${of}${labelOf('discrete', `W.${f}`)}`, valueText('discrete', `W.${f}`, v[f]), valueText('discrete', `W.${f}`, w[f]));
        const contact = (z: typeof v, name: typeof had) => (z.contact ? `${name(z.contact.connector)}-${z.contact.pin}` : 'not stated');
        turns(`${of}contact`, contact(v, had), contact(w, has));
      }
    }
    const [more, less] = [[y, x], [x, y]].map(([p, q]) => p.configurable.filter((f) => !q.configurable.includes(f)).map((f) => `"${fieldText(p, f)}"`));
    if (more.length) say(`an LRU may now set ${list(more)} for itself.`);
    if (less.length) say(`an LRU may no longer set ${list(less)} for itself.`);
    // Whatever else differs is not left unsaid.
    if (out.length === said && canonical(x) !== canonical(y)) say('other details differ.');
  }
  return out;
}

/** From one interface revision to another of the same interface, with the message definitions each names. */
export function compareRevisions(d: InstanceDesign, a: InterfaceRevision, b: InterfaceRevision): Compared {
  const out: Compared = { revisions: [], meaning: [], packing: [], hardware: hardwareLines(d, a, b) };
  const named = (id: string) => { const r = definitionRevision(d, id); return r ? `${r.name} ${r.label}` : id; };
  if (canonical(a.typeIds) !== canonical(b.typeIds)) out.meaning.push('It runs on other hardware.');
  const outputs = matched(a.outputs, b.outputs);
  for (const o of outputs.gone) out.meaning.push(`It no longer sends ${named(o.definition)}.`);
  for (const o of outputs.added) out.meaning.push(`It also sends ${named(o.definition)}.`);
  for (const [x, y] of outputs.both) {
    const name = definitionRevision(d, y.definition)?.name ?? y.definition;
    if (x.definition !== y.definition) {
      const [p, q] = [definitionRevision(d, x.definition), definitionRevision(d, y.definition)];
      out.revisions.push(`${named(x.definition)} becomes ${named(y.definition)}.`);
      if (p && q) definitions(out, d, p, q);
    }
    if (x.required !== y.required) out.meaning.push(`${name} is ${y.required ? 'now required' : 'now optional'}.`);
    if (canonical(x.ports) !== canonical(y.ports)) out.packing.push(`${name}: it may be sent on other ports.`);
    if (canonical(x.encodings) !== canonical(y.encodings)) out.packing.push(`${name}: the encodings offered differ.`);
    if (canonical(x.configurable) !== canonical(y.configurable)) out.packing.push(`${name}: what an installed LRU may set differs.`);
  }
  const inputs = matched(a.inputs, b.inputs);
  for (const i of inputs.gone) out.meaning.push(`The need ${i.name} is gone.`);
  for (const i of inputs.added) out.meaning.push(`A new need: ${i.name}${i.required ? ', required' : ''}.`);
  for (const [x, y] of inputs.both) {
    if (x.name !== y.name) out.meaning.push(`${x.name} is renamed to ${y.name}.`);
    if (x.required !== y.required) out.meaning.push(`${y.name} is ${y.required ? 'now required' : 'now optional'}.`);
    if (canonical(x.accepts) !== canonical(y.accepts)) out.meaning.push(`${y.name} accepts ${list(y.accepts.map(named)) || 'nothing'} instead of ${list(x.accepts.map(named)) || 'nothing'}.`);
    if (canonical(x.ports) !== canonical(y.ports)) out.packing.push(`${y.name}: it may arrive on other ports.`);
    if (limitsText(d.signals, x) !== limitsText(d.signals, y)) out.meaning.push(`${y.name}: ${limitsText(d.signals, y) || 'no limit of its own'} instead of ${limitsText(d.signals, x) || 'no limit of its own'}.`);
  }
  return out;
}
