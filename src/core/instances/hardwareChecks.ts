import { contactIds } from '../connectorFace';
import { BUILT_IN_TYPES } from '../connectorTypes';
import type { DeviceType, Signal } from '../model/types';
import { hardwareOf, linkRead, channelRead, connectorRead, fieldsOfPart, lostOf, partsOf, usesHardware, usesOf, WIRE_FIELD } from './hardware';
import { fieldLabel, ownProblem } from './hardwareWrite';
import type { InstanceDesign, InterfaceContent } from './types';
import { refTo } from '../stored/names';

/** What a description cannot say of its hardware, and what does not fit where it is used: docs/design/shared-hardware.md. */

type Known = Pick<InstanceDesign, 'deviceTypes' | 'connectorTypes' | 'signals'>;

/** What the hardware of a description names that is not there, or says twice. */
export function hardwareProblems(d: Known, content: Pick<InterfaceContent, 'hardware' | 'typeIds'>): string[] {
  const all = partsOf(content.hardware);
  if (!all.length) return [];
  const type: DeviceType | undefined = content.typeIds.length === 1 ? d.deviceTypes?.find((t) => t.id === content.typeIds[0]) : undefined;
  if (!type) return ['Only a description for exactly one LRU type can say what its hardware is.'];
  const out: string[] = [];
  const ports = new Set(type.ports.map((p) => p.id));
  const types = new Map([...BUILT_IN_TYPES, ...d.connectorTypes].map((t) => [t.id, t]));
  const connectors = new Map((content.hardware!.connectors ?? []).map((c) => [c.id, c]));
  const onType = (port: string, of: string) => { if (!ports.has(port)) out.push(`${of} is at the port ${port}, which ${type.name} does not have.`); };
  /** The contact has to be one of that connector, whether or not the connector says anything of it. */
  const onContact = (connector: string, pin: string, of: string) => {
    const c = connectors.get(connector);
    if (!c) { out.push(`${of} is on the connector ${connector}, which the description does not have.`); return; }
    const known = types.get(c.type);
    if (pin && known && !contactIds(known).includes(pin)) out.push(`${of} is on contact ${pin} of ${c.ref}, which ${known.label} does not have.`);
  };
  const twice = (xs: string[]) => [...new Set(xs.filter((x, i) => xs.indexOf(x) < i))];
  for (const ref of twice([...connectors.values()].map((c) => c.ref))) out.push(`Two connectors are called ${ref}.`);
  for (const x of all) {
    if (x.kind === 'connector') {
      const known = types.get(x.type);
      if (!known) out.push(`${x.ref} is of the connector type ${x.type}, which does not exist.`);
      for (const [contact, pin] of Object.entries(x.pins)) {
        if (known && !contactIds(known).includes(contact)) out.push(`${known.label} has no contact ${contact}, which ${x.ref} names.`);
        if (pin.port !== undefined) onType(pin.port, `Contact ${contact} of ${x.ref}`);
      }
      continue;
    }
    onType(x.port, x.name);
    if (!x.modes.length) out.push(`${x.name} has no mode. It needs one at least.`);
    if (x.kind === 'discrete') {
      for (const m of x.modes) {
        for (const label of twice(m.rows.map(([k]) => k))) out.push(`${x.name} says ${label} twice.`);
        // Such a name is how what a wire says is called.
        for (const [label] of m.rows) if (WIRE_FIELD.test(label)) out.push(`${label} of ${x.name} cannot be called that.`);
      }
      for (const w of x.wires) if (w.contact) onContact(w.contact.connector, w.contact.pin, `${w.name || x.name}`);
    } else for (const m of x.modes) {
      if (m.end.pins) for (const pin of [m.end.pins.high, m.end.pins.low, m.end.pins.shield]) if (pin) onContact(m.end.pins.connector, pin, x.name);
      if (m.scaling && x.side === 'receiver') out.push(`${x.name} is a receiver. The scaling belongs to the source that drives it.`);
      if (m.scaling && !d.signals.some((s) => s.id === m.scaling!.signalId)) out.push(`The scaling of ${x.name} is for the signal ${m.scaling.signalId}, which does not exist.`);
    }
  }
  return [...new Set(out)];
}

/** Why the scalings of a description are not final: as for a message, a signal that was replaced is not one to release. */
export const retiredScalings = (d: Known, content: Pick<InterfaceContent, 'hardware'>): string[] => (content.hardware?.analog ?? []).flatMap((x) => x.modes.flatMap((m) => {
  const s = m.scaling && d.signals.find((y) => y.id === m.scaling!.signalId);
  return s?.retiredBy ? [`The scaling of ${x.name} is for the signal ${s.name}, which is retired.`] : [];
}));

export interface ScalingFinding { level: 'Error' | 'Warning'; about: string; text: string; revision: string; devices: string[] }
/**
 * Scalings of descriptions for a signal that is not there, or that another one replaced. An edit cannot make the first, but a
 * merge can. Not of an old revision that no LRU is on: nobody gets anything of that any more, and nobody can put it right.
 */
export function scalingFindings(d: InstanceDesign): ScalingFinding[] {
  let signals: Map<string, Signal> | undefined;
  return d.interfaces.flatMap((x) => x.revisions.flatMap((r, i) => (r.hardware?.analog ?? []).flatMap((part) => part.modes.flatMap((m): ScalingFinding[] => {
    if (!m.scaling) return [];
    signals ??= new Map(d.signals.map((s) => [s.id, s] as const).reverse());
    const s = signals.get(m.scaling.signalId);
    if (s && !s.retiredBy) return [];
    const devices = d.devices.flatMap((y) => (y.interfaceRevision === r.id ? [y.id] : []));
    if (!devices.length && r.state === 'released' && i < x.revisions.length - 1) return [];
    const at = { about: `${r.id}/${m.id}/${m.scaling.signalId}`, revision: r.id, devices };
    const what = `The scaling of ${part.name}, ${m.name}, in the description ${r.name} ${r.label} is for`;
    const how = r.state === 'released' ? ' The description is released, so this takes a new revision of it.' : '';
    return [s ? { ...at, level: 'Warning', text: `${what} ${s.name} (${s.id}), which was replaced by ${s.retiredBy}. A channel with the new signal does not have it from the description.${how}` }
      : { ...at, level: 'Error', text: `${what} the signal ${m.scaling.signalId}, which does not exist.${how}` }];
  }))));
}

export interface HardwareFinding { rule: 'reference' | 'value' | 'hardware'; level: 'Error' | 'Warning'; item: string; about: string; text: string; device: string; realization?: string }
/** What is wrong with what LRUs have of the hardware of their descriptions. Nothing where nobody has any. */
export function hardwareFindings(d: InstanceDesign): HardwareFinding[] {
  if (!usesHardware(d)) return [];
  const out: HardwareFinding[] = [];
  const h = hardwareOf(d);
  const devices = new Map(d.devices.map((x) => [refTo(x.id), x]));
  const nameOf = (ref: string) => devices.get(ref)?.name ?? ref;
  const idOf = (ref: string) => devices.get(ref)?.id ?? ref;
  const say = (rule: HardwareFinding['rule'], level: HardwareFinding['level'], item: string, about: string, text: string, device: string, realization?: string) => { out.push({ rule, level, item, about, text, device: idOf(device), ...(realization ? { realization } : {}) }); };

  const types = new Map(d.deviceTypes?.map((t) => [t.id, t]));
  const wired = new Map<string, string>([...d.realizations.map((r) => [`realizations/${r.id}`, r.bus] as const), ...d.discreteLinks.map((l) => [`discreteLinks/${l.bus}`, l.bus] as const)]);
  const same = new Map<string, string>();
  for (const x of usesOf(d)) {
    const realization = x.kind === 'analog' ? x.at.split('/')[1] : undefined;
    const item = x.kind === 'connector' ? `${nameOf(x.device)} ${x.item}` : x.item;
    const lost = lostOf(h, x);
    const part = h.unit(x.device)?.part(x.use.of, x.kind);
    if (lost !== undefined) say('reference', 'Error', item, `${x.at}/part`, `${item} at ${nameOf(x.device)} is ${lost} of a description, and the description of the LRU does not have that. So its values are not known.`, x.device, realization);
    if (!part) continue;
    if (part.kind === 'connector') {
      const first = same.get(`${x.device}|${part.id}`);
      if (first !== undefined) say('hardware', 'Error', item, `${x.at}/twice`, `${first} and ${x.item} at ${nameOf(x.device)} are both ${part.ref} of its description.`, x.device);
      else same.set(`${x.device}|${part.id}`, x.item);
    } else {
      const unit = h.unit(x.device)!;
      const { name, bus } = unit.port(part.port);
      const device = devices.get(x.device);
      const on = wired.get(x.at.split('/').slice(0, 2).join('/'));
      if (on !== undefined && bus !== on) say('hardware', 'Error', item, `${x.at}/wiring`, `${item} at ${nameOf(x.device)} is ${part.name}, which is at the port ${name}. That port is not wired to it.`, x.device, realization);
      const way = types.get(device?.typeId ?? '')?.ports.find((p) => p.id === part.port)?.direction;
      if (way === (part.side === 'source' ? 'Receive' : 'Transmit')) say('hardware', 'Error', item, `${x.at}/direction`, `${item} at ${nameOf(x.device)} is ${part.name}, an ${part.side === 'source' ? 'output' : 'input'}, and its port ${name} can only ${part.side === 'source' ? 'receive' : 'transmit'}.`, x.device, realization);
    }
    for (const own of x.use.own ?? []) {
      const wrong = ownProblem(part, own);
      if (wrong) say('value', 'Error', item, `${x.at}/own/${own.field}`, `${item} at ${nameOf(x.device)}: ${wrong}`, x.device, realization);
    }
    for (const field of (x.use.own ?? []).map((o) => o.field).filter((f, i, all) => all.indexOf(f) < i)) say('value', 'Error', item, `${x.at}/own/${field}/twice`, `${item} at ${nameOf(x.device)} says "${fieldLabel(x.kind, field)}" twice.`, x.device, realization);
  }

  for (const stored of d.realizations) for (const c of stored.channels ?? []) {
    const [source] = [c.source.use];
    for (const e of c.receivers) {
      const part = e.use && h.unit(e.device)?.part(e.use.of, 'analog');
      const takes = part && fieldsOfPart(part, e.use!.mode)?.get('quantity');
      const { quantity } = channelRead(h, c);
      if (takes !== undefined && takes !== quantity) say('hardware', 'Error', c.id, `${c.id}/${idOf(e.device)}/quantity`, `${c.id} carries a ${quantity}${source ? '' : ' as it is entered'}, and ${nameOf(e.device)} takes a ${String(takes)}.`, e.device, stored.id);
    }
  }
  const connectors = new Map(d.connectors.map((c) => [`${c.dev}|${c.ref}`, c]));
  for (const l of d.discreteLinks) {
    if (!l.sourceUse && !l.receiverUse) continue;
    const read = linkRead(h, l);
    for (const x of read.discretes) {
      const to = l.receiverUse && h.unit(l.to)?.part(l.receiverUse.of, 'discrete')?.wires.find((w) => w.id === x.toWire);
      if (to?.activeState && to.activeState !== x.activeState) say('hardware', 'Error', x.id, `${x.id}/active`, `${x.name} is active when the wire is ${x.activeState === 'Ground' ? 'at ground' : 'open'}, as its source says, and ${nameOf(l.to)} takes it the other way round.`, l.to);
      // The pins of a discrete are a text that a person wrote. Where the description says the contact, that has to have the link.
      for (const [device, use, wire] of [[l.from, l.sourceUse, x.fromWire], [l.to, l.receiverUse, x.toWire]] as const) {
        const unit = use && h.unit(device);
        const contact = unit?.part(use!.of, 'discrete')?.wires.find((w) => w.id === wire)?.contact;
        if (!unit || !contact) continue;
        const ref = unit.ref(contact.connector);
        const c = connectors.get(`${device}|${ref}`);
        const pin = c && connectorRead(h, c).pins[contact.pin];
        // Both as words of it, whatever stands between: J1-6, J1 pin 6.
        const words = x.pins.split(/[^A-Za-z0-9]+/);
        const said = [ref, contact.pin].every((w) => w.split(/[^A-Za-z0-9]+/).every((y) => words.includes(y)));
        if ((x.pins.trim() && !said) || (pin?.[1] && pin[1] !== l.bus)) say('hardware', 'Warning', x.id, `${x.id}/${idOf(device)}/contact`, `${x.name} is on contact ${contact.pin} of ${ref} by the description of ${nameOf(device)}, ${pin?.[1] && pin[1] !== l.bus ? 'and that contact is for something else' : `and its pins say "${x.pins}"`}.`, device);
        // Not where the connector is not entered yet, or the port is not wired to it: that is said by itself.
        else if (c && !pin?.[1] && unit.port(unit.part(use!.of, 'discrete')!.port).bus === l.bus) say('hardware', 'Warning', x.id, `${x.id}/${idOf(device)}/contact`, `${x.name} is on contact ${contact.pin} of ${ref} by the description of ${nameOf(device)}, and ${pin?.[0] ? `${ref} has "${pin[0]}" there without a port` : `${ref} has nothing there`}. State the port of the contact.`, device);
      }
    }
  }
  return out;
}
