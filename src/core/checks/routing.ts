import { unavailableSubscriptions } from '../eligibility';
import { carriesFrames } from '../framing';
import { usesInstances } from '../instances/shown';
import { wiringProblems } from '../interfaces';
import { lostPathsOf, type LostPath } from '../lostPaths';
import { duplicatePinNames, portsWithoutPins } from '../pins';
import type { Project } from '../model/types';
import { portLabel, transmitterConflicts } from '../ports';
import { busesOf, busScreen, devicesOn, list, messageById, plural, publishersOf, type RoutingIssue } from '../routing';
import { messageText } from '../sources';
import { addressOf } from '../targets';
import { finding, rule } from './rule';
import type { Finding, FindingTarget } from './types';

/** Whether each message gets from its publisher to its receivers, and the ports, buses and pins that it needs for that. */

/** Every kind, so that the type check fails when one is not listed. */
const ISSUE_KINDS: Record<RoutingIssue['kind'], true> = { 'no-publisher': true, publishers: true, 'no-subscriber': true, 'publisher-off-bus': true, undelivered: true, 'no-sender': true, 'no-reach': true };

const aboutIssue = (i: RoutingIssue) => [i.messageId, i.about].filter(Boolean).join('/');

export const routing = rule({
  id: 'routing', needs: ['routing'],
  gives: Object.keys(ISSUE_KINDS).map((x) => `routing-${x}`),
  check: ({ p, routing: issues }) => ({ findings: issues.map((i) => {
    const byDevice = i.kind === 'undelivered' || i.kind === 'publisher-off-bus';
    const about = messageById(p, i.messageId);
    const name = about ? messageText(p, about) : i.name;
    return finding(`routing-${i.kind}`, aboutIssue(i), {
      item: name, level: i.level, text: i.detail, evidence: i.evidence, where: 'routing', devices: i.devices,
      targets: [{
        label: byDevice ? `${name} at ${i.about}` : name, action: 'Inspect route', screen: 'routing', param: i.messageId,
        target: i.kind === 'undelivered' ? { receiver: i.about } : i.kind === 'publisher-off-bus' ? { publisher: i.about } : i.kind === 'no-sender' || i.kind === 'no-reach' ? { realization: i.about } : undefined,
      }],
    });
  }) }),
});

/** One finding for a message, whoever receives it. That it does not arrive, or that an input does not accept it, is said already. */
export const subscriptionUnavailable = rule({
  id: 'subscription-unavailable', says: 'Every message with a receiver is available', needs: ['routing'],
  check: ({ p, routing: issues }) => {
    const unsent = new Set(issues.flatMap((i) => (i.kind === 'undelivered' ? [`${i.messageId}/${i.about}`] : i.kind === 'no-publisher' ? [i.messageId] : [])));
    const unavailable = unavailableSubscriptions(p, (m, d, kind) => (kind === 'revision' ? !!p.records && usesInstances(p.records) : kind !== 'incomplete' && (unsent.has(m) || unsent.has(`${m}/${d}`))));
    return {
      holds: !unavailable.length && p.messages.some((m) => Object.values(p.roles[m.id] ?? {}).includes('S')),
      findings: unavailable.map(({ message: m, receivers, reasons }) => finding('subscription-unavailable', m.id, {
        item: messageText(p, m), level: 'Warning', where: 'messages', devices: receivers,
        text: `${list(receivers)} ${receivers.length === 1 ? 'stays a receiver' : 'stay receivers'}, though the message is not available. ${reasons.map((x) => x.text).join(' ')}`,
        // The words it was first accepted on. An accepted warning stays accepted.
        evidence: `${receivers.length === 1 ? 'The subscription' : 'The subscriptions'} of ${list(receivers)} ${receivers.length === 1 ? 'is' : 'are'} kept, though the message is not available. ${reasons.map((x) => x.text).join(' ')}`,
        targets: [...new Map(reasons.flatMap((r) => r.missing ?? [{ at: r.at, about: '' }]).map((x): [string, FindingTarget] => [JSON.stringify(x.at), { label: x.about || messageText(p, m), action: 'Open', ...x.at }])).values(), ...receivers.map((d) => ({ label: d, action: 'Open' as const, screen: 'devices' as const, param: d }))],
      })),
    };
  },
});

export const wiredPorts = rule({
  id: 'interface', says: 'Every wired port fits its bus',
  // Only ports with a definition can contradict it, so a project without LRU types has nothing to report here.
  applies: ({ p }) => !!p.deviceTypes?.length,
  check: ({ p }) => ({ findings: wiringProblems(p).map(({ id, endpoint, faults }) => finding('interface', id, {
    item: portLabel(endpoint), level: 'Error', text: faults.join(' '), where: 'devices', devices: [endpoint.device],
    targets: [{ label: portLabel(endpoint), action: 'Open', screen: 'devices', param: endpoint.device }],
  })) }),
});

/** Needs only the direction, which a role gives, so it holds for ports without a type too. */
export const transmitters = rule({
  id: 'transmitters',
  check: ({ p }) => ({ findings: transmitterConflicts(p).map(({ bus, ports }) => finding('transmitters', bus.name, {
    item: bus.name, level: 'Error', where: 'buses', devices: [...new Set(ports.map((x) => x.device))],
    text: `${ports.map(portLabel).join(', ')} transmit on ${bus.name}. ${/^[aeiou]/i.test(bus.protocol) ? 'An' : 'A'} ${bus.protocol} bus takes one. Make the others receivers, or wire them to another bus.`,
    targets: [{ label: bus.name, action: 'Open' as const, screen: 'buses' as const, param: bus.name }, ...ports.map((x) => ({ label: portLabel(x), action: 'Open' as const, screen: 'devices' as const, param: x.device }))],
  })) }),
});

/** Only says when it holds. Where it does not, `routing` has the findings. */
export const onePublisher = rule({
  id: 'one-publisher', gives: [], says: 'Every message has exactly one sender',
  check: ({ p }) => ({ holds: p.messages.every((m) => publishersOf(p, m).length === 1) }),
});

export const loneDevice = rule({
  id: 'lone-device',
  check: ({ p }) => ({ findings: p.buses.filter(carriesFrames).flatMap((b): Finding[] => {
    const attached = devicesOn(p, b.name);
    return attached.length < 2 ? [finding('lone-device', b.name, { item: b.name, level: 'Warning', text: 'Only one LRU is attached. A link needs at least two.', evidence: attached.map((d) => d.id).sort().join(', '), actual: plural(attached.length, 'LRU'), expected: '2 or more', where: 'buses', devices: attached.map((d) => d.id), targets: [{ label: b.name, action: 'Open', screen: 'buses', param: b.name }] })] : [];
  }) }),
});

export const pinReused = rule({
  id: 'pin-reused', says: 'No pin is used twice',
  check: ({ p }) => ({ findings: [...new Set(duplicatePinNames(p))].map((x) => finding('pin-reused', x, { item: x, level: 'Error', text: 'Signal name is on more than one pin.', where: 'connectors', devices: [], targets: [{ label: x, action: 'Open', screen: 'connectors', ...addressOf(p, 'connectors', x) }] })) }),
});

export const portsUnpinned = rule({
  id: 'ports-without-pins',
  check: ({ p }) => {
    const open = p.devices.map((d) => ({ d: d.id, ports: portsWithoutPins(p, d.id) })).filter((x) => x.ports.length > 0);
    if (!open.length) return {};
    const pins = open.reduce((n, x) => n + x.ports.length, 0);
    return { findings: [finding('ports-without-pins', 'all', {
      item: open.map((x) => x.d).join(', '), level: 'Warning', where: 'connectors', devices: open.map((x) => x.d),
      text: `${plural(pins, 'port')} ${pins === 1 ? 'has' : 'have'} no connector pins yet.`,
      evidence: open.flatMap((x) => x.ports.map((port) => `${x.d} ${port}`)).sort().join(', '),
      targets: open.map((x) => ({ label: `${x.d}, ${plural(x.ports.length, 'port')}`, action: 'Open' as const, screen: 'connectors' as const, param: x.d })),
    })] };
  },
});

/** One path of a receiver that is lost while another one still brings the message: a warning, as only the redundancy is gone. */
export const pathLost = rule({
  id: 'path-lost', needs: ['instances', 'routing'],
  check: ({ p, instances, routing: issues }) => {
    // Said already: a chosen path without a wire, by its IDs, and a transmission that nobody can send, once for all who listen there.
    const inputs = new Set(instances.flatMap((x) => (!x.unassessed && x.rule === 'instance-input' ? [x.about] : [])));
    const unsent = new Set(issues.flatMap((i) => (i.kind === 'no-sender' ? [aboutIssue(i)] : [])));
    const isSaid = ({ known, messageId, subscription, realization: r, ports }: LostPath) => (known === 'chosen' ? ports.every((y) => inputs.has(`${subscription}/${r.id}/${y.id}`))
      : known === 'wired' && unsent.has(`${messageId}/${r.id}`));
    return { findings: lostPathsOf(p).filter((x) => !isSaid(x)).map((x) => lost(p, x)) };
  },
});

function lost(p: Project, x: LostPath): Finding {
  const { known, names, realization: { bus } } = x;
  const m = messageById(p, x.messageId)!;
  const ports = x.ports.flatMap((y) => y.name ?? []);
  const where = `${bus}${ports.length ? ` at ${list(ports)}` : ''}`;
  const one = names.length === 1;
  // It says no more than the record does, and what else to do than to connect it.
  const [says, or] = known === 'chosen' ? [`${x.receiver} was to receive it on ${where} too, as the paths chosen for it say, and does not.`, 'choose other paths for it on Routing']
    : known === 'named' ? [`${x.receiver} was to receive it on ${where} too, as ${one ? `the name ${names[0]} says` : `${names.length} names for that path say`}, and does not.`, `assign the ${one ? 'name to another path or remove it' : 'names to another path or remove them'}`]
      : [`${x.receiver} is wired to ${where}, where the message is sent, and does not receive it there.`, 'take the message off that bus'];
  // An input that does not accept the message, or a message that is not complete, is a finding of its own.
  const why = x.reasons.filter((r) => r.kind === 'ports' || r.kind === 'connection').map((r) => r.text);
  return finding('path-lost', `${x.subscription}/${x.realization.id}`, {
    item: messageText(p, m), level: 'Warning', where: busScreen(p, bus), devices: [x.receiver],
    text: `${says} ${[...why, `It still arrives on ${list(busesOf(x.by))}.`].join(' ')} Connect the ports, or ${or}.`,
    // By IDs, so that a new name of an LRU, a bus or a variable does not open an accepted one again. Losing one more path does.
    evidence: `${x.realization.id} lost, by ${x.by.map((r) => r.id).sort().join(', ')}`,
    targets: [
      { label: bus, action: 'Open', screen: busScreen(p, bus), param: bus },
      { label: x.receiver, action: 'Open', screen: 'devices', param: x.receiver },
      { label: `${messageText(p, m)} at ${x.receiver}`, action: 'Inspect route', screen: 'routing', param: m.id, target: { receiver: x.receiver } },
    ],
  });
}
