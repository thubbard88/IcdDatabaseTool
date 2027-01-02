import type { CodeField, Frame, Layout, LayoutField, Project, Signal } from './model/types';
import { unfitFor } from './bindings/successor';
import { runChecks, type CheckReport } from './checks';
import { editDefinition, editDescribed, editDescriptions, editEncoding, editTransmission, type OwnPart } from './designEdits';
import { same } from './diff';
import { sortFindings } from './dispositions';
import { labelWithUnit } from './fieldWords';
import { codeEntries, frameName, placeOf } from './frames';
import { bracketed, formProblems, isNumeric, nextSignalId, signalOf, type Problems, type SignalForm } from './newSignal';
import type { DefinitionRevision, InterfaceRevision } from './instances/types';
import { signalRequirements } from './requirements';
import { perSecond } from './sampling';
import type { Place } from './places';
import { busByName, messageById, signalById, subscribersOf } from './routing';
import { checksOf } from './shared';
import { deviceOf } from './lookup';
import { linksTo, linksWithSuccessors } from './blocks/bindings';
import { needsWithSuccessors, withSourceNeeds } from './sourceNeeds';
import { idSource, keepRemoved } from './usedIds';

/**
 * Changing a signal that exists. Until it is in the committed design or a
 * baseline its specification is edited in place. After that it is fixed, and a
 * change makes a new signal that takes over every reference from the old one.
 */

export const SPEC = ['type', 'unit', 'range', 'resolution', 'min', 'max', 'accuracy', 'rateHz', 'onChange', 'latencyMs', 'endToEndMs', 'bandwidthHz', 'maxRate', 'enumValues'] as const;
type SpecKey = (typeof SPEC)[number];

/** By the index of the list, as an edit of many signals asks for each of them. */
const signalIn = (signals: Signal[], id: string) => signalById({ signals } as Project, id);

/** Where the specification is already fixed: "the committed design", "baseline 2.3". Undefined while it can be edited in place. */
export function fixedIn(p: Project, id: string): string | undefined {
  const has = (signals: Signal[] | undefined) => !!signals && !!signalIn(signals, id);
  if (has(p.committed.signals)) return 'the committed design';
  const baseline = p.baselines.find((b) => has(b.snapshot?.signals));
  return baseline && `baseline ${baseline.label}`;
}

/** Newer than the rest of the specification, so a signal that was fixed without one can still be given one. */
const ADDABLE = { endToEndMs: 'end-to-end limit', maxRate: 'fastest change' } as const;
type AddableKey = keyof typeof ADDABLE;
const addable = (k: SpecKey): k is AddableKey => k in ADDABLE;

/** It is fixed itself once the committed design or a baseline holds a value for it. */
const isOpen = (p: Project, id: string, key: AddableKey) => ![p.committed.signals, ...p.baselines.map((b) => b.snapshot?.signals)].some((signals) => signals && signalIn(signals, id)?.[key] !== undefined);

/** What a signal that is fixed can still be given in place, in words. */
export const openFields = (p: Project, s: Signal): string[] => (Object.keys(ADDABLE) as AddableKey[]).filter((k) => isOpen(p, s.id, k) && (k !== 'maxRate' || isNumeric(s.type))).map((k) => ADDABLE[k]);

/** Where the specification is fixed, for what the form changes. Undefined when it can be changed in place. */
export function fixedFor(p: Project, id: string, form: SignalForm): string | undefined {
  const s = signalById(p, id);
  const where = fixedIn(p, id);
  if (!s || !where) return where;
  const next = changed(p, s, form);
  const differ = SPEC.filter((k) => !same(s[k], next[k]));
  return differ.length && differ.every((k) => addable(k) && isOpen(p, id, k)) ? undefined : where;
}

export const canSetMaxRate = (p: Project, s: Signal): boolean => isNumeric(s.type) && !s.retiredBy && isOpen(p, s.id, 'maxRate');

/** Fills in the fastest change in place, or clears it. Unchanged when it is fixed or the value cannot be one. */
export function setMaxRate(p: Project, id: string, value: number | undefined): Project {
  const s = signalById(p, id);
  if (!s || !canSetMaxRate(p, s) || s.maxRate === value || (value !== undefined && !(value > 0 && Number.isFinite(value)))) return p;
  const { maxRate: _was, ...rest } = s;
  return { ...p, signals: p.signals.map((x) => (x === s ? { ...rest, ...(value === undefined ? {} : { maxRate: value }) } : x)) };
}

/** A replacement keeps the name of the signal it replaced, so that name is not up for editing. */
export const nameIsFixed = (p: Project, s: Signal) => !!s.replaces || !!s.retiredBy || !!fixedIn(p, s.id);

/** The signal as the form shows it. */
export function formOf(s: Signal): SignalForm {
  const n = (x: number | undefined) => (x === undefined ? '' : String(x));
  return {
    name: s.name, description: s.description ?? '', type: s.type, unit: s.unit ?? '', min: n(s.min), max: n(s.max), resolution: s.resolution ?? '', accuracy: n(s.accuracy),
    update: s.onChange ? 'change' : 'periodic', rateHz: n(s.rateHz), latencyMs: n(s.latencyMs), endToEndMs: n(s.endToEndMs), bandwidthHz: n(s.bandwidthHz), maxRate: n(s.maxRate),
    enumValues: (s.enumValues ?? []).map((v) => ({ value: String(v.value), name: v.name, meaning: v.meaning, reserved: !!v.reserved })),
  };
}

/** The same rules as for a new signal, except that its own name is not taken and names it holds already are let be. */
export function changeProblems(p: Project, s: Signal, form: SignalForm): Problems {
  const { name, ...rest } = formProblems({ ...p, signals: p.signals.filter((x) => x.id !== s.id) }, form, s);
  return name && !nameIsFixed(p, s) ? { name, ...rest } : rest;
}

/**
 * The signal with what the form changed. A value the form cannot express, such
 * as a range written in words, is kept unless what it stands for was changed.
 */
export function changed(p: Project, s: Signal, form: SignalForm): Signal {
  const made = signalOf(form, s.id);
  const was = signalOf(formOf(s), s.id);
  const kept: Signal = { ...s };
  for (const k of [...SPEC, 'description'] as const) {
    if (made.type === s.type && same(made[k], was[k])) continue;
    if (made[k] === undefined) delete kept[k];
    else Object.assign(kept, { [k]: made[k] });
  }
  if (!nameIsFixed(p, s) && bracketed(form.name) !== bracketed(s.name)) kept.name = bracketed(form.name);
  return kept;
}

const TEXTS = ['description', 'validWhen', 'staleAfter', 'valueOnLoss', 'positiveDirection'] as const;

const everyOne = () => true;
/** Changes every layout, and with it whatever else of a frame or a transmission names the signal. */
const throughout = (p: Project, layout: (l: Layout) => Layout, frame: (f: Frame) => Frame, own: (r: OwnPart) => OwnPart): Project => editTransmission(
  editEncoding(p, everyOne, 'definition', (frames) => frames.map((f) => frame(f.layout ? { ...f, layout: layout(f.layout) } : f))),
  everyOne, (r) => own(r.unassignedLayout ? { ...r, unassignedLayout: layout(r.unassignedLayout) } : r),
);

/** A name written in brackets is unique, so wherever it is written it means this signal. */
function renamed(p: Project, from: string, to: string): Project {
  if (!from.startsWith('[')) return p;
  const text = <T extends object>(x: T, keys: readonly (keyof T)[]): T => {
    const hit = keys.filter((k) => typeof x[k] === 'string' && (x[k] as string).includes(from));
    return hit.length ? { ...x, ...Object.fromEntries(hit.map((k) => [k, (x[k] as string).replaceAll(from, to)])) } : x;
  };
  const q = throughout(
    p, (l) => ({ ...l, fields: l.fields.map((f) => text(f, ['name', 'detail'])) }), (f) => f,
    (r) => text(r.channels ? { ...r, channels: r.channels.map((c) => text(c, ['description'])) } : r, ['note', 'rateNote']),
  );
  return { ...q, signals: p.signals.map((s) => text(s, TEXTS)) };
}

/** Edits a signal in place. Unchanged when it is fixed or the form has a problem. */
export function editSignal(p: Project, id: string, form: SignalForm): Project {
  const s = signalById(p, id);
  if (!s || s.retiredBy || fixedFor(p, id, form) || Object.keys(changeProblems(p, s, form)).length) return p;
  const next = changed(p, s, form);
  if (same(s, next)) return p;
  const q = next.name === s.name ? p : renamed(p, s.name, next.name);
  // The rename may have reached this signal's own texts, but what was typed in the form is what counts.
  return { ...q, signals: q.signals.map((x) => (x.id === id ? next : x)) };
}

export type Validity = Pick<Signal, 'validWhen' | 'staleAfter' | 'valueOnLoss' | 'positiveDirection' | 'owner'>;
export const VALIDITY = ['validWhen', 'staleAfter', 'valueOnLoss', 'positiveDirection', 'owner'] as const;

/** Sets the fields that are not part of the fixed specification. A blank one is cleared. */
export function setValidity(p: Project, id: string, values: Validity): Project {
  const s = signalById(p, id);
  if (!s) return p;
  const next: Signal = { ...s };
  for (const k of VALIDITY) {
    // The requirement it goes into ends with its own full stop.
    const text = (values[k] ?? '').trim().replace(/\.$/, '');
    if (text) next[k] = text;
    else delete next[k];
  }
  return same(s, next) ? p : { ...p, signals: p.signals.map((x) => (x === s ? next : x)) };
}

/** The signal that takes the place of each, by the ID of the old one. */
type Successors = ReadonlyMap<string, string>;

const swapField = (f: LayoutField, to: Successors): LayoutField => {
  const next = (id: string | undefined) => (id === undefined ? undefined : to.get(id));
  const entry = (c: CodeField) => (next(c.signalId) ? { ...c, signalId: next(c.signalId) } : c);
  return {
    ...f, ...(next(f.signalId) ? { signalId: next(f.signalId) } : {}),
    ...(f.code === undefined ? {} : { code: Array.isArray(f.code) ? f.code.map(entry) : entry(f.code) }),
  };
};
const swapFrame = <F extends Pick<Frame, 'signalIds' | 'layout'>>(f: F, to: Successors): F => ({
  ...f, ...(f.signalIds ? { signalIds: f.signalIds.map((x) => to.get(x) ?? x) } : {}), ...(f.layout ? { layout: { ...f.layout, fields: f.layout.fields.map((x) => swapField(x, to)) } } : {}),
});

/** A revision of a message with the new signals in place of the old ones. */
export const withSuccessors = (r: DefinitionRevision, to: Successors): DefinitionRevision => ({
  ...r, signalIds: r.signalIds.map((x) => to.get(x) ?? x), encodings: r.encodings.map((e) => ({ ...e, frames: e.frames.map((f) => swapFrame(f, to)) })),
});

/** A description with the new signals in its scalings, and in the steps that its needs take. */
function describedWith(r: InterfaceRevision, to: Successors, held: (definition: string, by: 'released' | 'working', id: string) => boolean): InterfaceRevision {
  const analog = r.hardware?.analog;
  const scaled = analog?.some((x) => x.modes.some((m) => m.scaling && to.has(m.scaling.signalId)));
  const stepped = r.inputs.some((i) => i.resolution?.some((x) => to.has(x.signalId)));
  if (!scaled && !stepped) return r;
  return {
    ...r,
    ...(scaled ? { hardware: { ...r.hardware, analog: analog!.map((x) => ({ ...x, modes: x.modes.map((m) => (m.scaling && to.has(m.scaling.signalId) ? { ...m, scaling: { ...m.scaling, signalId: to.get(m.scaling.signalId)! } } : m)) })) } } : {}),
    // A released message keeps the old signal, so a need that reads it as well keeps that step beside the new one.
    ...(stepped ? { inputs: r.inputs.map((i) => (i.resolution ? { ...i, resolution: i.resolution.flatMap((x) => {
      const next = to.get(x.signalId);
      if (next === undefined || !i.accepts.some((id) => held(id, 'working', x.signalId))) return [x];
      return [...(i.accepts.some((id) => held(id, 'released', x.signalId)) ? [x] : []), { ...x, signalId: next }];
    }) } : i)) } : {}),
  };
}

/** Every reference to these signals, except the lineage between signals, now leads to the one that takes the place of each. */
function redirected(given: Project, to: Successors): Project {
  const revisions = new Map(given.records?.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  // Before the channels: with the new signal they find their scaling in the description, and need none of their own.
  const p = editDescriptions(given, (r) => describedWith(r, to, (id, state, signal) => { const m = revisions.get(id); return m?.state === state && m.signalIds.includes(signal); }));
  const ids = (xs: string[]) => xs.map((x) => to.get(x) ?? x);
  const has = (id: string | undefined) => id !== undefined && to.has(id);
  const inLayout = (l: Layout | undefined) => !!l?.fields.some((f) => has(f.signalId) || (Array.isArray(f.code) ? f.code : f.code ? [f.code] : []).some((c) => has(c.signalId)));
  const inFrame = (f: Pick<Frame, 'signalIds' | 'layout'>) => !!f.signalIds?.some(has) || inLayout(f.layout);
  // Only what names one of them is touched: in a large project the rest would take most of the time.
  const named = editDefinition(p, (m) => m.signalIds.some(has), (m) => ({ ...m, signalIds: ids(m.signalIds) }));
  const framed = editEncoding(named, (r) => r.frames.some(inFrame), 'definition', (frames) => frames.map((f) => (inFrame(f) ? swapFrame(f, to) : f)));
  const q = editTransmission(framed, (r) => inLayout(r.unassignedLayout) || !!r.channels?.some((c) => has(c.signalId)), (r) => ({
    ...r, ...(r.unassignedLayout ? { unassignedLayout: { ...r.unassignedLayout, fields: r.unassignedLayout.fields.map((x) => swapField(x, to)) } } : {}),
    ...(r.channels ? { channels: r.channels.map((c) => (has(c.signalId) ? { ...c, signalId: to.get(c.signalId!)! } : c)) } : {}),
  }));
  const all = editDescribed(q, (r) => (r.signalIds.some(has) ? withSuccessors(r, to) : r));
  const mapped = linksWithSuccessors({ ...all, mappings: p.mappings.map((m) => (has(m.signalId) ? { ...m, signalId: to.get(m.signalId!)! } : m)) }, to);
  return p.sourceNeeds?.some((n) => has(n.signalId)) ? withSourceNeeds(mapped, needsWithSuccessors(p.sourceNeeds, to)) : mapped;
}

const specOf = (s: Signal) => Object.fromEntries(SPEC.flatMap((k) => (s[k] === undefined || s[k] === '' || s[k] === false ? [] : [[k, s[k]]])));

/** Why the signal cannot be replaced by what is in the form, or undefined when it can. */
export function replaceProblem(p: Project, id: string, form: SignalForm): string | undefined {
  const s = signalById(p, id);
  if (!s) return `${id} is no longer in this project.`;
  if (s.retiredBy) return `${id} is already retired. Replace ${s.retiredBy} instead.`;
  if (!fixedIn(p, id)) return `${id} is not committed yet, so edit it instead.`;
  if (!fixedFor(p, id, form) && fixedIn(p, id)) return `Only values that ${id} can be given in place differ, so it needs no new signal. Edit it instead.`;
  if (Object.keys(changeProblems(p, s, form)).length) return 'Fix the marked fields first.';
  if (same(specOf(s), specOf(changed(p, s, form)))) return 'Nothing in the specification has changed, so there is nothing to replace. The description can be edited on the signal’s page.';
  return undefined;
}

/** The signal bindings of these signals, as those of the ones that take their place. They keep their path: the frame and the port are the same. */
const renamedBindings = (p: Project, to: Successors): Project =>
  (p.signalBindings?.some((b) => to.has(b.signalId)) ? { ...p, signalBindings: p.signalBindings.map((b) => (to.has(b.signalId) ? { ...b, signalId: to.get(b.signalId)! } : b)) } : p);

/** Retires the signal in favour of a new one with the changed specification, and hands it every reference. The names of software endpoints and recorders go along too, unless the new signal has another type, unit or values: those are set aside. One edit. `given` is an ID that nothing ever had, for one who replaces many. */
export function replaceSignal(p: Project, id: string, form: SignalForm, given?: string): Project {
  return replaceProblem(p, id, form) ? p : replaceSignals(p, new Map([[id, form]]), () => given ?? nextSignalId(p));
}

/** The signals that would take the place of these, each with what its form says. */
export const successorsOf = (p: Project, forms: ReadonlyMap<string, SignalForm>, newId: () => string): Signal[] => [...forms].map(([id, form]) => {
  const { replaces: _earlier, retiredBy: _none, libraryIds: _library, ...next } = changed(p, signalById(p, id)!, form);
  return { ...next, id: newId(), replaces: id };
});

/** The same for many signals in one go. The caller has made sure that each of them can be replaced. `newId` gives an ID that nothing ever had. */
export function replaceSignals(p: Project, forms: ReadonlyMap<string, SignalForm>, newId: () => string = idSource(p, 'signals')): Project {
  if (!forms.size) return p;
  const made = successorsOf(p, forms, newId);
  const to = new Map(made.map((s) => [s.replaces!, s.id]));
  const fits = new Map(made.flatMap((s) => (unfitFor(signalById(p, s.replaces!)!, s) ? [] : [[s.replaces!, s.id] as const])));
  const q = renamedBindings(redirected(p, to), fits);
  return { ...q, signals: [...q.signals.map((s) => { const by = to.get(s.id); return by && s === signalById(p, s.id) ? { ...s, retiredBy: by } : s; }), ...made] };
}

export interface Replacement {
  /** ID of the new signal. */
  id: string;
  spec: { label: string; before: string; after: string }[];
  /** What refers to the old signal now and will refer to the new one. */
  follows: string[];
  /** What follows but was made for the old specification, or no longer passes. */
  attention: string[];
}

const show = (v: unknown): string => (v === undefined || v === '' ? 'Not set' : v === true ? 'Yes' : Array.isArray(v) ? v.map((e) => `${e.value} ${e.name}${e.reserved ? ' (reserved)' : ''}`).join(', ') : String(v));
const nameOfMessage = (p: Project, id: string) => messageById(p, id)?.name ?? id;

function places(p: Project, id: string) {
  return p.realizations.flatMap((r) => r.frames.flatMap((f) => {
    const field = placeOf(f.layout, id)?.field;
    if (!field && !f.signalIds?.includes(id)) return [];
    const name = frameName(busByName(p, r.bus), f);
    return [{ r, f, field, at: `${nameOfMessage(p, r.messageId)} on ${r.bus}${name ? `, ${name}` : ''} (${f.id}${r.example ? ', example' : ''})` }];
  }));
}

const channelsWith = (p: Project, id: string) => p.realizations.flatMap((r) => (r.channels ?? []).filter((c) => c.signalId === id)
  .map((c) => ({ r, c, at: `${nameOfMessage(p, r.messageId)} on ${r.bus} (${c.id}${r.example ? ', example' : ''})` })));

/** What followed the new signal but was made for the old one, or no longer passes. `p` has the old one in its place. */
export function attentionOf([p, had]: [Project, CheckReport], [after, has]: [Project, CheckReport], old: Signal, now: Signal): string[] {
  const id = old.id;
  const at = places(p, id);
  const analog = channelsWith(p, id);
  const mappings = p.mappings.filter((m) => m.signalId === id);
  const numbered = signalRequirements(p, id).length;
  const attention: string[] = [];
  const reads = unfitFor(old, now);
  if (reads) {
    for (const x of at) if (x.field) attention.push(`Field ${x.field.name} in ${x.at} is still encoded for ${reads}. Check its scale, offset and code entry.`);
    for (const x of analog) attention.push(`The analog channel of ${x.at} is still scaled for ${reads}. Check its scaling${now.type === 'float' || now.type === 'uint' ? '' : ', or remove it: a channel carries numbers only'}.`);
    if (now.accuracy !== undefined && now.accuracy === old.accuracy) attention.push(`Its accuracy, ±${now.accuracy}, was stated for ${reads}.`);
    if (now.maxRate !== undefined && now.maxRate === old.maxRate) attention.push(`Its fastest change, ${now.maxRate} ${perSecond(old.unit)}, was stated for ${reads}.`);
    for (const m of mappings) if (m.variable) attention.push(`${m.variable} in ${m.device}${m.type ? ` (${m.type})` : ''} was mapped for ${reads}.`);
  }
  for (const m of mappings) if (m.requirement) attention.push(`${m.requirement} in ${m.device} was written against ${id}.`);
  for (const b of p.signalBindings ?? []) if (b.signalId === id && b.requirement) attention.push(`${b.requirement}, stated for ${b.path}, was written against ${id}.`);

  // Problems that were there before are the same ones under the new ID.
  const plain = (text: string) => text.replaceAll(now.id, id);
  const line = (x: { item: string; text: string }) => plain(`${x.item}: ${x.text}`);
  const known = new Set([...had.findings, ...had.unassessed].map(line));
  attention.push(...[...has.findings.filter((f) => f.level !== 'Info'), ...has.unassessed].filter((x) => !known.has(line(x))).map((x) => `${x.item}: ${x.text}`));
  const accepted = new Set(sortFindings(had, p.dispositions).accepted.map((a) => a.finding.id));
  for (const s of sortFindings(has, after.dispositions).stale) if (accepted.has(s.finding.id)) attention.push(`The accepted warning on ${s.finding.item} opens again, because it was accepted for ${id}.`);
  if (numbered) attention.push(`Its ${numbered} generated requirements get new numbers, with ${now.id.replace(/^ICD-SIG-/, '')} in place of ${id.replace(/^ICD-SIG-/, '')}.`);
  return [...new Set(attention)];
}

/** The project as it is, with a signal in the place that another took over. For what was not so before the replacement. */
export function beforeReplacing(p: Project, old: Signal, by: string): Project {
  const { retiredBy: _now, ...was } = old;
  const back = new Map([[by, old.id]]);
  const q = renamedBindings(redirected(p, back), back);
  return { ...q, signals: q.signals.flatMap((s) => (s.id === by ? [] : [s.id === old.id ? was : s])) };
}

/** Descriptions whose scaling or step went from the signal to the one that replaced it. */
function followingDescriptions(p: Project, after: Project, id: string): InterfaceRevision[] {
  const now = new Map(after.records?.interfaces.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  return (p.records?.interfaces ?? []).flatMap((x) => x.revisions).filter((r) => now.get(r.id) !== r && namesOfDescription(r).includes(id));
}

/** What replacing the signal would do, worked out by doing it and comparing. */
export function replacementOf(p: Project, id: string, form: SignalForm): Replacement | undefined {
  const old = signalById(p, id);
  const after = replaceSignal(p, id, form);
  if (!old || after === p) return undefined;
  const now = after.signals[after.signals.length - 1];
  // Minimum and maximum are shown as the range they make up, unless the range does not show the change.
  const differ = SPEC.filter((k) => !same(old[k], now[k]) && !((k === 'min' || k === 'max') && old.range !== now.range));
  const at = places(p, id);
  const mappings = p.mappings.filter((m) => m.signalId === id);
  const follows = [
    ...p.messages.filter((m) => m.signalIds.includes(id)).map((m) => `Message ${m.name} (${m.id})`),
    ...[...new Set(p.messages.filter((m) => m.signalIds.includes(id)).flatMap((m) => subscribersOf(p, m)))].map((x) => `Receiver ${x}`),
    ...at.map((x) => (x.field ? `Field ${x.field.name} in ${x.at}` : `Frame of ${x.at}`)),
    ...channelsWith(p, id).map((x) => `Analog channel of ${x.at}`),
    ...p.realizations.filter((r) => placeOf(r.unassignedLayout, id)).map((r) => `The layout set aside in ${r.id}`),
    ...mappings.map((m) => `Software mapping in ${m.device}${m.variable ? `: ${m.variable}` : ''}`),
    ...(p.sourceNeeds ?? []).filter((n) => n.signalId === id).map((n) => `What ${deviceOf(p, n.receiver)?.id ?? n.receiver} needs of independent sources`),
    ...linksTo(p, new Set([id])).ports.map((x) => `The link of the software port ${x}`),
    ...followingDescriptions(p, after, id).map((r) => `What the description ${r.name} ${r.label} says of it`),
    ...VALIDITY.some((k) => old[k]) ? ['Validity, loss and owner, as they are now'] : [],
    ...old.requirements?.length ? [`Requirements ${old.requirements.map((r) => r.id).join(', ')}`] : [],
  ];

  return {
    id: now.id, follows, attention: attentionOf([p, checksOf(p)], [after, runChecks(after)], old, now),
    spec: [...differ.map((k) => ({ label: labelWithUnit('signals', k), before: show(old[k]), after: show(now[k]) })), ...(old.description === now.description ? [] : [{ label: 'Description', before: show(old.description), after: show(now.description) }])],
  };
}

/** Something that refers to a record, and where to go to change it. */
export interface Reference extends Place {
  text: string;
}

/** The signals that a description names itself: those of its scalings, and of the steps that its needs take. */
const namesOfDescription = (r: InterfaceRevision): string[] => [...(r.hardware?.analog ?? []).flatMap((x) => x.modes.flatMap((m) => (m.scaling ? [m.scaling.signalId] : []))), ...r.inputs.flatMap((i) => (i.resolution ?? []).map((x) => x.signalId))];

/** Everything that refers to a signal and has to go first. Links of software ports are not here: they go with it, as `linksLost` says. */
export function signalReferences(p: Project, id: string): Reference[] {
  const s = signalById(p, id);
  if (!s) return [];
  const others = p.signals.filter((x) => x.id !== id);
  // Once retired, the name in a text means the signal that took it over.
  const named = s.name && !others.some((x) => x.name === s.name) ? others.filter((x) => TEXTS.some((k) => x[k]?.includes(s.name))) : [];
  const inUse = new Set(p.records?.messages.map((m) => m.definition));
  return [
    ...p.messages.filter((m) => m.signalIds.includes(id)).map((m): Reference => ({ text: `Message ${m.name} (${m.id}) holds it`, screen: 'messages', param: m.id })),
    ...places(p, id).map((x): Reference => ({ text: `${x.at} carries it`, screen: 'messages', param: x.r.messageId, target: { realization: x.r.id, frame: x.f.id } })),
    ...channelsWith(p, id).map((x): Reference => ({ text: `The analog channel of ${x.at} carries it`, screen: 'analog', param: x.r.bus, target: { realization: x.r.id, channel: x.c.id } })),
    ...p.realizations.filter((r) => placeOf(r.unassignedLayout, id)).map((r): Reference => ({ text: `The layout set aside in ${r.id} has a field for it`, screen: 'messages', param: r.messageId, target: { realization: r.id } })),
    ...p.mappings.filter((m) => m.signalId === id).map((m): Reference => ({ text: `Software mapping in ${m.device}${m.variable ? `: ${m.variable}` : ''}`, screen: 'software', param: m.device })),
    ...(p.sourceNeeds ?? []).filter((n) => n.signalId === id).map((n): Reference => ({ text: `${deviceOf(p, n.receiver)?.id ?? n.receiver} needs independent sources of it`, screen: 'signals', param: id })),
    // What no message on a bus shows: other revisions, messages that only a description has, and the descriptions themselves.
    ...(p.records?.definitions ?? []).flatMap((x) => x.revisions.filter((r) => !inUse.has(r.id) && r.signalIds.includes(id)).map((r): Reference => ({ text: `${r.name} ${r.label}, which no LRU sends now, holds it`, screen: 'messages', target: { definition: x.id, revision: r.id } }))),
    ...(p.records?.interfaces ?? []).flatMap((x) => x.revisions.flatMap((r): Reference[] => {
      const at = (tab: 'ports' | 'needs') => ({ screen: 'descriptions' as const, target: { interface: x.id, revision: r.id, tab } });
      const parts = (r.hardware?.analog ?? []).filter((y) => y.modes.some((m) => m.scaling?.signalId === id));
      const needs = r.inputs.filter((y) => y.resolution?.some((z) => z.signalId === id));
      return [
        ...parts.map((y): Reference => ({ text: `The description ${r.name} ${r.label} has a scaling for it, at ${y.name}`, ...at('ports') })),
        ...needs.map((y): Reference => ({ text: `The description ${r.name} ${r.label} says which step of it is enough, at ${y.name}`, ...at('needs') })),
      ];
    })),
    ...others.flatMap((x): Reference[] => [
      ...(x.replaces === id ? [{ text: `${x.id} replaced it`, screen: 'signals' as const, param: x.id }] : []),
      ...(x.retiredBy === id ? [{ text: `${x.id} was retired in favour of it`, screen: 'signals' as const, param: x.id }] : []),
    ]),
    ...named.map((x): Reference => ({ text: `The text of ${x.name} (${x.id}) names it`, screen: 'signals', param: x.id })),
  ];
}

export function deleteSignal(p: Project, id: string): Project {
  if (!signalById(p, id) || signalReferences(p, id).length) return p;
  return keepRemoved(p, { ...p, signals: p.signals.filter((s) => s.id !== id) });
}

/** Mappings left behind by a signal that no message holds any more. No screen shows these, so they are cleared from its page. */
export const leftoverMappings = (p: Project, id: string) => (p.messages.some((m) => m.signalIds.includes(id)) ? [] : p.mappings.filter((m) => m.signalId === id));

export function clearLeftovers(p: Project, id: string): Project {
  const gone = leftoverMappings(p, id);
  return gone.length ? { ...p, mappings: p.mappings.filter((m) => !gone.includes(m)) } : p;
}

/** A field without the part that carries a signal: undefined when nothing else is in it. */
export function fieldWithout(f: LayoutField, s: Signal): LayoutField | undefined {
  const entries = codeEntries(f);
  if (f.signalId !== s.id && !entries.some((c) => c.signalId === s.id)) return f;
  const left = entries.filter((c) => (c.signalId ?? f.signalId) !== s.id);
  if (!left.length && (f.signalId === undefined || f.signalId === s.id)) return undefined;
  const { signalId, ...rest } = f;
  return { ...rest, ...(signalId && signalId !== s.id ? { signalId } : {}), name: f.name.split(' + ').filter((x) => x !== s.name).join(' + ') || f.name, code: left };
}
