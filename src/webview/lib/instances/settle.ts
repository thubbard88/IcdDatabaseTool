import type { DefinitionRevision, InstalledDevice, InstanceDesign, NewId, Note, PublishedMessage, Subscription, Transmission } from './types';
import { definitionRevision, deviceName, deviceOf, inputsOf, interfaceRevision, messageLabel, messageOf, notPermitted, setHere } from './values';
import { acceptsMessage } from '../expected/source';

/** What follows for an installation when what it shares has changed. These change the design they are given: only edits call them. */

/** Gives a transmission one entry for each frame its encoding has now, in that order. Entries that stay keep their IDs and values. */
export function moveFrames(d: InstanceDesign, r: Transmission, to: DefinitionRevision, newId: NewId, notes: Note[]): void {
  if (r.encodingId === undefined) return;
  const m = messageOf(d, r.messageId)!;
  const device = m.publisher ?? '';
  const encoding = to.encodings.find((e) => e.id === r.encodingId);
  if (!encoding) {
    notes.push({ kind: 'encoding gone', device, record: r.id, text: `${r.id} uses an encoding that ${to.name} ${to.label} does not have. Choose another.` });
    return;
  }
  const had = new Map(r.frames.map((f) => [f.of, f]));
  for (const f of r.frames) {
    if (!encoding.frames.some((x) => x.id === f.of) && setHere(f).length) notes.push({ kind: 'value lost', device, record: f.id, text: `${f.id} is gone, with its own ${setHere(f).join(' and ')}: ${to.name} ${to.label} does not have this frame.` });
  }
  r.frames = encoding.frames.map((x) => had.get(x.id) ?? { id: newId('frame', r.id), of: x.id });
}

/** The end of an LRU's names in code: "ADC_L". Not one that another LRU has. */
export function codeFor(d: InstanceDesign, device: InstalledDevice): string {
  const own = d.messages.find((m) => m.publisher === device.id && m.code)?.code;
  if (own) return own;
  const taken = new Set(d.messages.filter((m) => m.publisher !== device.id).map((m) => m.code));
  const base = (device.name ?? device.id).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'LRU';
  let code = base;
  for (let n = 2; taken.has(code); n++) code = `${base}_${n}`;
  return code;
}

/** An instance of an output for an LRU, without a transmission. */
export function publish(d: InstanceDesign, device: InstalledDevice, output: string, definition: string, newId: NewId): PublishedMessage {
  const m: PublishedMessage = { id: newId('message'), definition, publisher: device.id, output, code: codeFor(d, device) };
  d.messages.push(m);
  return m;
}

/** Brings an LRU in line with the interface revision it is pinned to. What it cannot settle stays as it is and is noted. */
export function settle(d: InstanceDesign, device: InstalledDevice, newId: NewId, notes: Note[], undecided: string[] = []): void {
  const own = interfaceRevision(d, device.interfaceRevision);
  if (!own) return;
  const name = deviceName(d, device.id);
  for (const o of own.outputs) {
    const mine = d.messages.filter((m) => m.publisher === device.id && m.output === o.id);
    if (!mine.length && o.required && !undecided.includes(o.id)) publish(d, device, o.id, o.definition, newId);
    for (const m of mine) {
      const to = definitionRevision(d, o.definition);
      const moved = m.definition !== o.definition;
      m.definition = o.definition;
      for (const r of d.realizations.filter((x) => x.messageId === m.id)) {
        if (moved && to) moveFrames(d, r, to, newId, notes);
        for (const f of r.frames) for (const s of notPermitted(d, r, f)) notes.push({ kind: 'value not permitted', device: device.id, record: f.id, text: `${f.id} sets its own ${s}, which ${own.name} ${own.label} does not permit.` });
      }
    }
  }
  const outputs = new Set(own.outputs.map((o) => o.id));
  const published = d.messages.filter((m) => m.publisher === device.id);
  for (const m of published) {
    if (m.output === undefined || !outputs.has(m.output)) notes.push({ kind: 'output gone', device: device.id, record: m.id, text: `${messageLabel(d, m)} is not an output of ${own.name} ${own.label}.` });
  }
  // Both ends can stop fitting: what this LRU reads, and who reads what it sends.
  const reads = d.subscriptions.filter((s) => s.device === device.id);
  for (const s of reads) {
    const m = messageOf(d, s.messageId);
    if (m && !inputsOf(d, s.device).some((i) => i.id === s.input)) notes.push({ kind: 'input gone', device: device.id, record: s.id, text: `${name} reads ${messageLabel(d, m)}, but ${own.name} ${own.label} has no input for it.` });
  }
  noteReaders(d, d.subscriptions.filter((s) => reads.includes(s) || published.some((m) => m.id === s.messageId)), notes);
}

/** Notes which of the given subscriptions go to an input that does not accept the definition revision of its source. */
export function noteReaders(d: InstanceDesign, subscriptions: Subscription[], notes: Note[]): void {
  for (const s of subscriptions) {
    const m = messageOf(d, s.messageId);
    const input = inputsOf(d, s.device).find((i) => i.id === s.input);
    if (!m || !input || acceptsMessage(d, input, deviceOf(d, s.device), m.id)) continue;
    const r = definitionRevision(d, m.definition);
    notes.push({ kind: 'source not accepted', device: s.device, record: s.id, text: `${deviceName(d, s.device)} does not accept ${r?.name ?? m.definition} ${r?.label ?? ''} at ${input.name}.` });
  }
}
