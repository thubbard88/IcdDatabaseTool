import { install, transmit, wire, setValue } from '../../src/core/instances/installations';
import { addDefinition, addInterface, editInterface, release, reviseFrom } from '../../src/core/instances/revisions';
import { subscribe } from '../../src/core/instances/subscriptions';
import type { Edited, InstanceDesign, InterfaceContent, InterfaceInput, InterfaceOutput } from '../../src/core/instances/types';
import { address, counters, pack } from './frames';
import type { Ids } from './ids';
import { busName, protocolOf } from './names';
import { outsOf, type Placed, type Plan } from './plan';
import { signalName } from './names';
import type { Out, Unit } from './spec';

/** Definitions, descriptions and installations, made with the edits that the screens make. */

export const DATE = '2026-12-25';
export const BY = 'Example data';

interface Made { revision: string; encodings: Map<string, string> }

export function engine(start: InstanceDesign, plan: Plan, ids: Ids) {
  let d = start;
  const change = (next: Edited, what: string) => {
    if (next.problems.length) throw new Error(`${what}: ${next.problems.join(' ')}`);
    d = next.design;
  };
  const c = counters();
  const labels = new Map<string, number>();
  const definitions = new Map<string, Made>();
  const interfaces = new Map<string, { now: string; old?: string }>();
  const devices = new Map<string, string>();
  /** Instance message by LRU and output. */
  const messages = new Map<string, string>();
  const busId = (name: string) => { const b = d.buses.find((x) => x.name === name); if (!b) throw new Error(`No bus ${name}.`); return b.id; };
  const typeId = (name: string) => d.deviceTypes!.find((t) => t.name === name)!.id;
  const signalId = (name: string) => d.signals.find((s) => s.name === signalName(name))!.id;
  const messageName = (u: Unit, o: Out) => `${u.key.replaceAll('-', '_')}_${o.key}`;

  function define(u: Unit, o: Out) {
    const protocols = [...new Set(o.via.map(protocolOf))].filter((p) => p !== 'Analog');
    const signalIds = o.signals.map((s) => signalId(s.name));
    const signals = signalIds.map((id) => d.signals.find((s) => s.id === id)!);
    if (o.canId) c.can = o.canId;
    let word = 0;
    const label = () => {
      if (o.labels) return o.labels[word++];
      const n = labels.get(u.key) ?? 1;
      labels.set(u.key, n + 1);
      if (n > 0o377) throw new Error(`${u.key} is out of labels.`);
      return n.toString(8).padStart(3, '0');
    };
    change(addDefinition(d, {
      name: messageName(u, o), subsystemId: u.subsystem, description: o.desc ?? `${o.key.replaceAll('_', ' ')} from ${u.name}.`, signalIds, requirements: [],
      encodings: protocols.map((protocol) => ({ id: '', name: protocol, frames: pack(protocol, messageName(u, o), signals, c, label, (s) => o.sendHz?.(s.name, protocol) ?? s.rateHz ?? 10).map((f) => (protocols.length > 1 ? f : (({ signalIds: all, ...rest }) => ({ ...rest, signalIds: all }))(f))) })),
    }, '1.0', ids.newId), messageName(u, o));
    const made = d.definitions[d.definitions.length - 1].revisions[0];
    definitions.set(`${u.key}.${o.key}`, { revision: made.id, encodings: new Map(made.encodings.map((e) => [e.name!, e.id])) });
  }

  /** The port types through which any LRU of the unit sends this message. */
  function sendingPorts(u: Unit, o: Out): string[] {
    const out = new Set<string>();
    for (const x of plan.lrus.values()) {
      if (x.unit !== u || !outsOf(x).includes(o)) continue;
      for (const v of o.via) for (const w of plan.wires.get(x.lru.name)!) if (w.bus === busName(v, x.n)) out.add(w.port);
    }
    return [...out];
  }

  function content(u: Unit, old: boolean): InterfaceContent {
    const outputs: InterfaceOutput[] = u.outs.filter((o) => !(old && o.newer)).map((o) => {
      const made = definitions.get(`${u.key}.${o.key}`)!;
      return { id: '', definition: made.revision, required: true, ports: sendingPorts(u, o), encodings: [...made.encodings.values()], configurable: ['address'] };
    });
    const mine = [...plan.lrus.values()].filter((x) => x.unit === u);
    const links = plan.links.filter((l) => mine.some((x) => x.lru.name === l.to));
    const inputs = [...new Set(links.map((l) => l.input))].map((name): InterfaceInput => {
      const same = links.filter((l) => l.input === name);
      const accepts = [...new Set(same.map((l) => definitions.get(`${plan.lrus.get(l.from)!.unit.key}.${l.out}`)!.revision))];
      return { id: '', name: name.replaceAll('_', ' '), accepts, required: mine.every((x) => same.some((l) => l.to === x.lru.name)), ports: [] };
    });
    return { name: u.name, typeIds: [typeId(u.type)], outputs, inputs };
  }

  function describe(units: Unit[]) {
    for (const u of units) for (const o of u.outs) define(u, o);
    for (const u of units) {
      const revised = u.lrus.some((x) => x.old);
      change(addInterface(d, content(u, revised), '1.0', ids.newId), u.name);
      const own = d.interfaces[d.interfaces.length - 1];
      const first = own.revisions[0].id;
      if (!revised) { interfaces.set(u.key, { now: first }); continue; }
      const revisions = d.interfaces.find((x) => x.id === own.id)!.revisions[0];
      const used = new Set([...revisions.outputs.map((o) => o.definition), ...revisions.inputs.flatMap((i) => i.accepts)]);
      for (const id of used) change(release(d, id, BY, DATE), id);
      change(release(d, first, BY, DATE), u.name);
      change(reviseFrom(d, first, '1.1', ids.newId), u.name);
      const next = d.interfaces.find((x) => x.id === own.id)!.revisions[1].id;
      change(editInterface(d, next, (was) => {
        const full = content(u, false);
        return { ...was, outputs: [...was.outputs, ...full.outputs.slice(was.outputs.length)] };
      }, ids.newId), u.name);
      interfaces.set(u.key, { now: next, old: first });
    }
  }

  const port = (lru: string, bus: string) => {
    const w = plan.wires.get(lru)!.find((x) => x.bus === bus);
    if (!w) throw new Error(`${lru} has no port for ${bus}.`);
    return d.devices.find((x) => x.id === devices.get(lru))!.ports.find((p) => p.portId === w.port)!.id;
  };

  function installOne(x: Placed) {
    const { unit: u, lru } = x;
    const made = interfaces.get(u.key)!;
    change(install(d, {
      name: lru.name, title: lru.title, typeId: typeId(u.type), interfaceRevision: lru.old ? made.old! : made.now, subsystemId: u.subsystem,
      ...(u.group ? { redundancy: { group: u.group, channel: lru.channel ?? String(x.n) } } : {}), diagram: { x: 0, y: 0 },
    }, ids.newId), lru.name);
    const device = d.devices[d.devices.length - 1];
    devices.set(lru.name, device.id);
    device.code = lru.name;
    device.sampling = { method: 'zoh', rateHz: u.sample ?? 100 };
    for (const w of plan.wires.get(lru.name)!) change(wire(d, device.id, port(lru.name, w.bus), busId(w.bus)), `${lru.name} ${w.bus}`);
    const mine = d.messages.filter((m) => m.publisher === device.id);
    const outputs = d.interfaces.flatMap((i) => i.revisions).find((r) => r.id === (lru.old ? made.old : made.now))!.outputs;
    for (const [i, o] of outsOf(x).entries()) {
      const message = mine.find((m) => m.output === outputs[i].id)!;
      messages.set(`${lru.name}.${o.key}`, message.id);
      for (const v of o.via) {
        const bus = busName(v, x.n);
        if (protocolOf(bus) === 'Analog') continue;
        const encodingId = definitions.get(`${u.key}.${o.key}`)!.encodings.get(protocolOf(bus))!;
        change(transmit(d, message.id, { bus: busId(bus), port: port(lru.name, bus), encodingId }, ids.newId), `${lru.name} ${o.key} on ${bus}`);
        const r = d.realizations[d.realizations.length - 1];
        r.title = `{${r.bus}} · ${messageName(u, o)} from ${lru.name} · ${r.id}`;
        ownAddresses(r.id, protocolOf(bus));
      }
    }
  }

  /** An LRU that shares a bus with another of its description sends at addresses of its own. */
  function ownAddresses(realization: string, protocol: string) {
    if (protocol === 'ARINC 429') return;
    const r = d.realizations.find((x) => x.id === realization)!;
    const shared = (id: string) => d.definitions.flatMap((x) => x.revisions).flatMap((x) => x.encodings).flatMap((e) => e.frames).find((f) => f.id === id)!;
    for (const f of r.frames) {
      const used = d.realizations.some((o) => o.id !== r.id && o.bus === r.bus && o.frames.some((g) => (g.address ?? shared(g.of!).address) === shared(f.of!).address));
      if (used) change(setValue(d, f.id, 'address', { address: address(c, protocol) }), f.id);
    }
  }

  const subscribed = new Set<string>();
  /** Every link whose two ends are installed by now. */
  function connect() {
    for (const l of plan.links) {
      const key = `${l.to}|${l.from}|${l.out}`;
      if (subscribed.has(key) || !devices.has(l.to) || !devices.has(l.from)) continue;
      subscribed.add(key);
      const device = d.devices.find((x) => x.id === devices.get(l.to))!;
      const inputs = d.interfaces.flatMap((i) => i.revisions).find((r) => r.id === device.interfaceRevision)!.inputs;
      const input = inputs.find((i) => i.name === l.input.replaceAll('_', ' '))!;
      change(subscribe(d, { messageId: messages.get(`${l.from}.${l.out}`)!, device: device.id, input: input.id }), key);
    }
  }

  /** A new LRU as one more receiver of a message that the start data already sends. */
  function listen(lru: string, messageId: string, name: string, busName: string) {
    const device = d.devices.find((x) => x.id === devices.get(lru))!;
    const definition = d.messages.find((m) => m.id === messageId)!.definition;
    const own = d.interfaces.find((i) => i.revisions.some((r) => r.id === device.interfaceRevision))!;
    change(editInterface(d, device.interfaceRevision!, (was) => ({ ...was, inputs: [...was.inputs, { id: '', name, accepts: [definition], required: true, ports: [] }] }), ids.newId), name);
    const input = d.interfaces.find((i) => i.id === own.id)!.revisions.find((r) => r.id === device.interfaceRevision)!.inputs.find((i) => i.name === name)!;
    change(subscribe(d, { messageId, device: device.id, input: input.id }), name);
    if (!device.ports.some((p) => p.bus === busId(busName))) throw new Error(`${lru} is not on ${busName}.`);
  }

  return {
    listen,
    define,
    describe,
    installAll: (lrus: Placed[]) => { for (const x of lrus) installOne(x); connect(); },
    design: () => d,
    set: (next: InstanceDesign) => { d = next; },
    devices, messages, definitions, busId, port,
  };
}
export type Engine = ReturnType<typeof engine>;
