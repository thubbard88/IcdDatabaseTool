import { acceptsMessage } from '../expected/source';
import { edit } from '../instances/edit';
import { nextLabel } from '../instances/labels';
import { editInterface, reviseFrom } from '../instances/revisions';
import type { Edited, InstanceDesign, InterfaceInput, InterfaceOutput, InterfaceRevision, NewId, Subscription } from '../instances/types';
import { deviceName, deviceOf, definitionRevision, interfaceRevision, setHere } from '../instances/values';
import { list } from '../routing';

/** What LRUs that are installed without a specification send and read now, put into the one that they get. */
export interface TakenIn extends Edited {
  /** The revision that they get: a new one where the given one is released and lacks something. */
  revision: InterfaceRevision;
  /** What it says from now on, a line for each. */
  adds: string[];
}

const union = <T,>(...all: T[][]): T[] => [...new Set(all.flat())];

/** The edit is complete but for the LRUs themselves: `pinInterface` puts them on `revision`. What the revision says already is not said again. */
export function takeIn(d: InstanceDesign, revisionId: string, devices: string[], newId: NewId): TakenIn {
  const from = interfaceRevision(d, revisionId)!;
  const family = (id: string) => d.definitions.find((x) => x.revisions.some((r) => r.id === id))?.id ?? id;
  const title = (id: string) => { const r = definitionRevision(d, id); return r ? `${r.name} ${r.label}` : id; };
  const adds: string[] = [];
  const portOf = (device: string, id: string | undefined) => deviceOf(d, device)!.ports.find((x) => x.id === id)?.portId;
  const others = d.devices.some((x) => x.interfaceRevision === revisionId && !devices.includes(x.id));

  // What is sent, once for each definition. One that the specification has in any revision is for `pinInterface` to match.
  const sent = devices.map((id) => d.messages.filter((m) => m.publisher === id && !from.outputs.some((o) => family(o.definition) === family(m.definition))));
  const outputs = union(sent.flat().map((m) => m.definition)).map((definition): InterfaceOutput => {
    const mine = sent.flat().filter((m) => m.definition === definition);
    const out = d.realizations.filter((r) => mine.some((m) => m.id === r.messageId));
    const encodings = union(out.flatMap((r) => r.encodingId ?? []));
    adds.push(`Sends ${title(definition)}`);
    return {
      id: '', definition, required: !others && sent.every((all) => all.some((m) => m.definition === definition)),
      ports: union(out.flatMap((r) => portOf(d.messages.find((m) => m.id === r.messageId)!.publisher!, r.port) ?? [])),
      encodings: encodings.length ? encodings : (definitionRevision(d, definition)?.encodings ?? []).map((e) => e.id),
      configurable: union(out.flatMap((r) => r.frames.flatMap(setHere))),
    };
  });

  // What is read. An input has one source, so what an LRU reads from two sources needs two inputs.
  const inputs: InterfaceInput[] = [];
  const readers = new Map<InterfaceInput, Set<string>>();
  const place = new Map<string, InterfaceInput>();
  for (const id of devices) {
    const device = deviceOf(d, id)!;
    const taken = new Set<InterfaceInput>();
    const waits: Subscription[] = [];
    // What is there goes to the inputs there are first, so that no input is made for what one of those takes.
    for (const s of d.subscriptions.filter((x) => x.device === id)) {
      const own = from.inputs.find((i) => !taken.has(i) && acceptsMessage(d, i, device, s.messageId));
      if (own) { taken.add(own); place.set(s.id, own); } else waits.push(s);
    }
    for (const s of waits) {
      const definition = d.messages.find((m) => m.id === s.messageId)?.definition;
      if (!definition || !definitionRevision(d, definition)) continue;
      let input = inputs.find((i) => !taken.has(i) && i.accepts.includes(definition));
      if (!input) {
        const name = definitionRevision(d, definition)!.name;
        const used = new Set([...from.inputs, ...inputs].map((i) => i.name.trim().toLowerCase()));
        let n = 1;
        while (used.has((n > 1 ? `${name} ${n}` : name).toLowerCase())) n++;
        input = { id: '', name: n > 1 ? `${name} ${n}` : name, accepts: [definition], required: false, ports: [] };
        inputs.push(input);
        adds.push(`Needs ${title(definition)}${n > 1 ? `, as ${input.name}` : ''}`);
      }
      taken.add(input);
      place.set(s.id, input);
      readers.set(input, (readers.get(input) ?? new Set()).add(id));
    }
  }
  for (const i of inputs) i.required = !others && readers.get(i)!.size === devices.length;

  const nothing: TakenIn = { design: d, problems: [], notes: [], revision: from, adds };
  if (!adds.length) return nothing;
  let done: Edited = { design: d, problems: [], notes: [] };
  const run = (next: (x: InstanceDesign) => Edited) => { if (!done.problems.length) { const x = next(done.design); done = { ...x, notes: [...done.notes, ...x.notes] }; } };
  let to = from.id;
  const owner = d.interfaces.find((x) => x.revisions.some((r) => r.id === from.id))!;
  if (from.state === 'released') {
    run((x) => reviseFrom(x, from.id, nextLabel(owner.revisions, from.label), newId));
    to = done.design.interfaces.find((x) => x.id === owner.id)!.revisions.at(-1)!.id;
  }
  run((x) => editInterface(x, to, (c) => ({ ...c, outputs: [...c.outputs, ...outputs], inputs: [...c.inputs, ...inputs] }), newId));
  if (done.problems.length) return { ...nothing, problems: done.problems };
  const revision = interfaceRevision(done.design, to)!;
  run((x) => edit(x, (next) => {
    // The new inputs stand after those that were there, in the same order. Which reads what is known here, so nobody has to choose.
    for (const s of next.subscriptions) {
      const i = place.get(s.id);
      if (i) s.input = i.id ? i.id : revision.inputs[from.inputs.length + inputs.indexOf(i)].id;
    }
    for (const m of next.messages) if (devices.includes(m.publisher ?? '')) {
      const o = outputs.findIndex((y) => y.definition === m.definition);
      if (o >= 0 && !next.messages.some((y) => y.publisher === m.publisher && y.output === revision.outputs[from.outputs.length + o].id)) m.output = revision.outputs[from.outputs.length + o].id;
    }
  }));
  return done.problems.length ? { ...nothing, problems: done.problems } : { ...done, revision, adds };
}

/** "Add to 1.0 what FCC-A and FCC-B send and read now", and that a released one stays. */
export function takeInText(d: InstanceDesign, r: InterfaceRevision, devices: string[]): string {
  const names = list(devices.map((id) => deviceName(d, id)));
  const verbs = devices.length === 1 ? 'sends and reads' : 'send and read';
  const owner = d.interfaces.find((x) => x.revisions.includes(r));
  return r.state === 'released' ? `Add what ${names} ${verbs} now, in a new revision ${nextLabel(owner?.revisions ?? [r], r.label)}. ${r.label} is released and stays` : `Add to ${r.label} what ${names} ${verbs} now`;
}
