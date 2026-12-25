import type { Bus, Frame } from '../../model/types';
import { asBus } from '../eligibility';
import type { DefinitionRevision, InstanceDesign } from '../instances/types';
import { definitionRevision, deviceName, deviceOf, effectiveFrame, inputsOf, messageOf } from '../instances/values';
import { protocolNames } from '../protocols';
import { list } from '../routing';
import { compareOnWire, differsText, isCompared, type WireRow } from './compare';
import { verdictOn } from './source';

/** What an edit changes on the wire, and who has to follow it (issue 370). */

export interface WireChange { what: string; before: string; after: string }

/** One field after the other, as a receiver of the frames would notice it. */
function changed(name: string, before: Frame[], after: Frame[], bus: Bus, signals: InstanceDesign['signals']): WireChange[] {
  if (!isCompared(bus)) return [];
  const at = { bus, signals, exactRate: true };
  const text = (r: WireRow) => `${name}${r.about ? ` · ${r.about}` : ''} · ${r.label}`;
  const gone = compareOnWire(after, before, at).rows.filter((r) => !r.same).map((r) => ({ what: text(r), before: r.sent === 'not sent' ? 'sent' : r.expected, after: r.sent }));
  // What comes in addition is only seen from the other side.
  const come = compareOnWire(before, after, at).rows.filter((r) => !r.same && r.sent === 'not sent').map((r) => ({ what: text(r), before: 'not sent', after: 'sent' }));
  return [...gone, ...come];
}

/** Every value on the wire that is another one after an edit: "0x2A0" and "0x2A1". Several LRUs that send one message are told once. */
export function wireChanges(before: InstanceDesign, after: InstanceDesign): WireChange[] {
  const out: WireChange[] = [];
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
    out.push(...changed(own.name, whole(before, r), whole(after, now), bus, after.signals));
  }
  // What nobody sends yet is told from its definition.
  for (const r of before.definitions.flatMap((x) => x.revisions)) {
    const now = told.has(r.id) ? undefined : definitionRevision(after, r.id);
    if (!now || now === r) continue;
    for (const e of r.encodings) {
      const protocol = protocolNames().find((x) => x.toLowerCase() === e.name?.trim().toLowerCase());
      const to = now.encodings.find((x) => x.id === e.id);
      if (protocol && to) out.push(...changed(r.name, e.frames as Frame[], to.frames as Frame[], asBus(protocol), after.signals));
    }
  }
  return [...new Map(out.map((x) => [JSON.stringify(x), x])).values()];
}

/** The message as an edit leaves it. */
const fingerprint = (d: InstanceDesign, id: string) => JSON.stringify(d.realizations.filter((r) => r.messageId === id && !r.example).map((r) => [r.bus, r.frames.map((f) => { const { id: _id, code: _code, ...x } = effectiveFrame(d, r, f) ?? { id: '' }; return x; })]));

/** Receivers for whom an edit makes a difference: those that will not accept what comes then, and those that say of no field what they expect. */
export function receiversAfter(before: InstanceDesign, after: InstanceDesign): { refuse: string[]; follow: string[] } {
  const refuse: string[] = [];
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
    if (now && now !== wrong(before)) refuse.push(`${name} will not accept it: ${now}`);
  }
  return { refuse: [...new Set(refuse)], follow: [...follow] };
}
export const followText = (names: string[]): string => `${list(names)} ${names.length === 1 ? 'states' : 'state'} no expectation; ${names.length === 1 ? 'its' : 'their'} software must follow.`;

/** "CPC_AltitudeIn_DCU": what the copy for one sender is called. A name of a message has to be one in code too. */
export function copyName(d: InstanceDesign, r: DefinitionRevision, sender: string): string {
  const base = `${r.name}_${sender.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'sent'}`;
  const taken = new Set(d.definitions.flatMap((x) => x.revisions.map((y) => y.name)));
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
  return name;
}
