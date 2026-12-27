import type { Bus, Frame } from '../../../core/model/types';
import { asBus } from '../eligibility';
import type { DefinitionRevision, InstanceDesign } from '../instances/types';
import { definitionRevision, deviceName, deviceOf, effectiveFrame, inputsOf, messageOf } from '../instances/values';
import { protocolNames } from '../../../core/protocols';
import { list } from '../routing';
import { compareOnWire, differsText, isCompared, type WireField, type WireRow } from './compare';
import { verdictOn } from './source';

/** What an edit changes on the wire, and who has to follow it (issue 370). */

export interface WireChange { what: string; before: string; after: string }

/** The signals that an edit retires, each with the one that takes its place. */
export const replacedSignals = (before: Pick<InstanceDesign, 'signals'>, after: Pick<InstanceDesign, 'signals'>): Map<string, string> => {
  if (before.signals === after.signals) return new Map();
  const had = new Set(before.signals.filter((s) => !s.retiredBy).map((s) => s.id));
  return new Map(after.signals.flatMap((s) => (s.retiredBy && had.has(s.id) ? [[s.id, s.retiredBy] as const] : [])));
};

/** Fields that a comparison leaves out where the first side does not state them. */
const UNSTATED: ReadonlySet<WireField> = new Set(['address', 'sdi', 'ssm', 'length', 'position']);
/** One field after the other, as a receiver of the frames would notice it. */
function changed(name: string, before: Frame[], after: Frame[], bus: Bus, signals: InstanceDesign['signals']): WireChange[] {
  if (!isCompared(bus)) return [];
  const at = { bus, signals, exactRate: true, oneRecord: true };
  const text = (r: WireRow) => `${name}${r.about ? ` · ${r.about}` : ''} · ${r.label}`;
  const status = (r: WireRow) => r.field === 'ssm' && r.sent !== r.expected;
  const gone = compareOnWire(after, before, at).rows.filter((r) => !r.same || status(r)).map((r) => ({ what: text(r), before: r.sent === 'not sent' ? 'sent' : r.expected, after: r.sent }));
  // What comes in addition is only seen from the other side.
  const come = compareOnWire(before, after, at).rows.flatMap((r) => (r.same ? [] : r.sent === 'not sent' ? [{ what: text(r), before: 'not sent', after: 'sent' }]
    : r.sent === 'not stated' && UNSTATED.has(r.field) ? [{ what: text(r), before: r.sent, after: r.expected }] : []));
  return [...gone, ...come];
}

/** Every value on the wire that is another one after an edit: "0x2A0" and "0x2A1". Several LRUs that send one message are told once. */
export function wireChanges(before: InstanceDesign, after: InstanceDesign): WireChange[] {
  const out: WireChange[] = [];
  // A new signal has the name of the one it replaces, so the ID tells which is meant.
  const replaced = replacedSignals(before, after);
  const fresh = new Set(replaced.values());
  const signals = replaced.size ? after.signals.map((s) => (replaced.has(s.id) ? { ...s, name: `${s.name}, old (${s.id})` } : fresh.has(s.id) ? { ...s, name: `${s.name}, new (${s.id})` } : s)) : after.signals;
  const told = new Set<string>();
  const whole = (d: InstanceDesign, r: InstanceDesign['realizations'][number]) => r.frames.flatMap((f) => effectiveFrame(d, r, f) ?? []);
  const sent = new Map(after.realizations.map((r) => [r.id, r]));
  for (const r of before.realizations) {
    const now = sent.get(r.id);
    const m = messageOf(before, r.messageId);
    const bus = before.buses.find((b) => b.id === r.bus);
    const own = m && definitionRevision(before, m.definition);
    if (!now || r.example || !bus || !own) continue;
    told.add(own.id);
    out.push(...changed(own.name, whole(before, r), whole(after, now), bus, signals));
  }
  // What nobody sends yet is told from its definition.
  for (const r of before.definitions.flatMap((x) => x.revisions)) {
    const now = told.has(r.id) ? undefined : definitionRevision(after, r.id);
    if (!now || now === r) continue;
    for (const e of r.encodings) {
      const protocol = protocolNames().find((x) => x.toLowerCase() === e.name?.trim().toLowerCase());
      const to = now.encodings.find((x) => x.id === e.id);
      if (protocol && to) out.push(...changed(r.name, e.frames as Frame[], to.frames as Frame[], asBus(protocol), signals));
    }
  }
  return [...new Map(out.map((x) => [JSON.stringify(x), x])).values()];
}

/** The message as an edit leaves it. */
const fingerprint = (d: InstanceDesign, id: string) => JSON.stringify(d.realizations.filter((r) => r.messageId === id && !r.example).map((r) => [r.bus, r.frames.map((f) => { const { id: _id, code: _code, ...x } = effectiveFrame(d, r, f) ?? { id: '' }; return x; })]));

/** Names, as long as a person reads them. */
const some = (names: string[]) => (names.length > 8 ? `${names.length} LRUs` : list(names));
/** Receivers for whom an edit makes a difference: those that will not accept what comes then, and those that say of no field what they expect. */
export function receiversAfter(before: InstanceDesign, after: InstanceDesign): { refuse: string[]; follow: string[] } {
  const refuse = new Map<string, Set<string>>();
  const follow = new Set<string>();
  const touched = new Map<string, boolean>();
  const isTouched = (id: string) => { let x = touched.get(id); if (x === undefined) touched.set(id, (x = fingerprint(before, id) !== fingerprint(after, id))); return x; };
  for (const s of after.subscriptions) {
    if (!isTouched(s.messageId)) continue;
    const name = deviceName(after, s.device);
    const input = inputsOf(after, s.device).find((i) => i.id === s.input);
    if (!input) { follow.add(name); continue; }
    const wrong = (d: InstanceDesign) => {
      const v = verdictOn(d, input, deviceOf(d, s.device), s.messageId);
      return v.paths.filter((x) => !x.compared.equal).map((x) => differsText(x.compared)).filter(Boolean).join(' ');
    };
    const now = wrong(after);
    if (now && now !== wrong(before)) refuse.set(now, (refuse.get(now) ?? new Set()).add(name));
  }
  return { refuse: [...refuse].map(([why, names]) => `${some([...names])} will not accept it: ${why}`), follow: [...follow] };
}
export const followText = (names: string[]): string => `${some(names)} ${names.length === 1 ? 'states' : 'state'} no expectation; ${names.length === 1 ? 'its' : 'their'} software must follow.`;

/** "CPC_AltitudeIn_DCU": what the copy for one sender is called. A name of a message has to be one in code too. */
export function copyName(d: InstanceDesign, r: DefinitionRevision, sender: string): string {
  const base = `${r.name}_${sender.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'sent'}`;
  const taken = new Set(d.definitions.flatMap((x) => x.revisions.map((y) => y.name)));
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
  return name;
}
