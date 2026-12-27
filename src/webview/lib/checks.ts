import { designOfStored, keptToShow } from '../../storage/records';
import type { Wire } from './expected/shown';
import { shownFindings, usesInstances } from './instances/shown';
import type { Frame, Project, Realization, Signal } from '../../core/model/types';
import { referenceProblems, repeated } from '../../storage/validate';
import { analogChains, analogChecks } from './analogChecks';
import { busLoad, loadAssumption, loadFault, loadOpen, loadPartial } from './busLoad';
import { orderGaps } from './byteOrder';
import { builtHeader, codegenBuses, frameNames, sameInCode, sameInCodeText } from './codegen';
import { codeNameFaults, enumClashes } from './codeNameChecks';
import { historySteps, longHistory, type HistoryProblem } from './commits';
import { countsPaths, coverage, pathCover } from './coverage';
import { allTargets, BUILT_IN_TARGETS } from './bindings/data';
import { placeRecords } from './bindings/paths';
import { bindingsInUse } from './bindings/follow';
import { signalBindingsOf } from './bindings/bound';
import { provenInTime, requiredDeliveries, type Deliveries } from './deliveries';
import { assessFrame, coarseStep, boundsProblems } from './encoding';
import { neededOn, ownWords, timedOut } from './expected/limits';
import { addressTwins, beside00, frameAddress, frameName, frameProblem, frameSignals, labelDoubt, parseAddress, wordOn } from './frames';
import { carriesFrames, limitUnread } from './framing';
import { isPositive } from './inputFaults';
import { inputProblems } from './inputProblems';
import { explainIssue, wiringProblems } from './interfaces';
import { overlaps } from './layout';
import { devicesWith, messagesAt, messagesWith } from './lookup';
import { portLabel, transmitterConflicts } from './ports';
import { addressProblem, addressWords, delayRule, payloadLimit, screenOf, valueOf, withBusTypes, type ScheduleId } from '../../core/protocols';
import type { Target } from './router';
import { duplicatePinNames, portsWithoutPins } from './pins';
import { unavailableSubscriptions } from './eligibility';
import { lostPathsOf, type LostPath } from './lostPaths';
import { busByName, busesOf, busScreen, deviceById, devicesOn, list, messageById, plural, publishersOf, realizationsOn, routingIssues, signalById, retiredInUse } from './routing';
import { NO_SPECIFIED_DELAY, rateEnough, rateForDelay, slowText, tooSlow, type ReceiverDelay } from './endToEndDelay';
import { messageText, realizationText } from './sources';
import { addressOf } from './targets';
import type { TimingPath } from './timing';
import { signalVariables } from './discreteVariables';

/** Every rule, run across the whole project. */

/** How the finding about two words with one label ends: by their source where both record it, and else by what is missing to tell them apart. */
function whyTwins(a: ScheduleId | undefined, b: ScheduleId | undefined): string {
  if (!a || !b) return '.';
  if (a.source !== undefined && b.source !== undefined) return `, with the same SDI ${a.source}.`;
  const lacks = (x: ScheduleId) => (x.note?.includes('carry data') ? 'uses bits 9 and 10 for data' : 'records no SDI value');
  const missing = [a, b].flatMap((x, i) => (x.source === undefined ? [`${i ? 'the other word' : 'this word'} ${lacks(x)}`] : []));
  return `. The two words cannot be told apart, as ${missing.join(' and ')}.`;
}

export type ScreenId =
  | 'philosophy' | 'signals' | 'messages' | 'descriptions' | 'devices' | 'buses' | 'discretes' | 'analog' | 'connectors' | 'topology'
  | 'routing' | 'endtoend' | 'timing' | 'software' | 'endpoints' | 'code' | 'health' | 'checks' | 'changes' | 'baselines' | 'requirements';

/** One place to go to look at or fix a finding. */
export interface FindingTarget {
  /** Tells several targets of one finding apart: "[Mach] to FCC-A in label 205". */
  label: string;
  /** What the link does: "Locate field". */
  action: 'Locate field' | 'Open frame' | 'Compare rates' | 'Inspect route' | 'Open' | 'Open in Code';
  screen: ScreenId;
  param?: string;
  target?: Target;
}

export interface Finding {
  /** The rule and the record it is about. Does not change with wording, order or values. */
  id: string;
  rule: string;
  /** What the finding rests on. When this changes, a decision to accept it no longer holds. */
  evidence: string;
  targets: FindingTarget[];
  /** What is sent beside what a receiver expects, field by field. */
  wire?: Wire;
  /** The failing value and what it should be, where the rule compares two values. */
  actual?: string;
  expected?: string;
  item: string;
  /** Info is worth knowing and needs no action. */
  level: 'Error' | 'Warning' | 'Info';
  text: string;
  /** ID of the realization that `item` names. */
  record?: string;
  /** Screen where it is fixed. */
  where: ScreenId;
  /** Devices it concerns. */
  devices: string[];
}

/** Something a rule could not judge, because data is missing or the case is not modelled. Neither a pass nor a failure. */
export interface Unassessed {
  item: string;
  /** ID of the realization that `item` names, or of all of them. */
  record?: string;
  /** The same by ID, where `item` is a name that can change or that two of them share. Keys are made from it. */
  about?: string;
  text: string;
  where: ScreenId;
  /** The record to open there, when it is a single one. */
  param?: string;
  /** What is not judged and why, when the text also holds figures or a list that change without that changing. */
  gap?: string;
  /** Names of the signals, or IDs of the frames, that the text lists or counts. */
  covers?: string[];
}

export interface CheckReport {
  findings: Finding[];
  unassessed: Unassessed[];
  /** Names of the rules with nothing to report. */
  passing: string[];
}

const fmt = (ms: number) => ms.toFixed(1);
const byGuess = (r: ReceiverDelay) => r.status === 'estimated' && !r.late;
/** " to RX-2" where what is said holds for some receivers of these paths and not for others. */
const onlyTo = (paths: TimingPath[], holds: (r: ReceiverDelay) => boolean) => {
  const results = paths.flatMap((x) => x.results);
  return results.every(holds) ? '' : ` to ${list([...new Set(results.filter(holds).map((r) => r.receiver))])}`;
};

type Loose = Omit<Finding, 'id' | 'rule' | 'evidence' | 'targets'> & { evidence?: string; targets?: FindingTarget[] };
/** Completes a finding. `about` is the ID of the record, or several joined, and must be unique within the rule. */
function finding(rule: string, about: string, f: Loose): Finding {
  return { ...f, id: `${rule}:${about}`, rule, evidence: f.evidence ?? [f.text, f.actual, f.expected].filter(Boolean).join(' | '), targets: f.targets ?? [{ label: f.item, action: 'Open', screen: f.where }] };
}

/** The checks run on every edit, but the history only changes with a commit. */
/** By both, so that two who ask in turn about different histories of one committed design do not start each other over. */
const histories = new WeakMap<Project['committed'], WeakMap<Project['history'], { steps: ReturnType<typeof historySteps>; problems?: HistoryProblem[] }>>();

/** Does the next part of checking the history. True once all of it is done. Whoever asks next goes on from there. */
export function stepHistory(p: Project): boolean {
  let of = histories.get(p.committed);
  if (!of) histories.set(p.committed, of = new WeakMap());
  let at = of.get(p.history);
  if (!at) of.set(p.history, at = { steps: historySteps(p) });
  if (at.problems) return true;
  try {
    const { done, value } = at.steps.next();
    if (done) at.problems = value;
  } catch (e) {
    // What is left of it would say that nothing is wrong.
    of.delete(p.history);
    throw e;
  }
  return !!at.problems;
}

/** What is wrong with the history, all of it, worked out once for each commit. */
export function checkedHistory(p: Project): HistoryProblem[] {
  while (!stepHistory(p));
  return histories.get(p.committed)!.get(p.history)!.problems!;
}

/** Whether checking the history takes long enough to be felt, and is not done yet. */
export function historyWaits(p: Project): boolean {
  return !histories.get(p.committed)?.get(p.history)?.problems && longHistory(p);
}

/** The names of each LRU that are on no path and none that is gone: they are assigned by hand. Those set aside are not these. */
function namesNotAssigned(p: Project): { device: string; names: string[] }[] {
  const out = new Map<string, string[]>();
  // In stored form, with IDs for names, paths cannot be listed.
  if (p.devices.some((d) => d.name !== undefined)) return [];
  const add = (of: string, signalId: string, name: string) => {
    // A signal that the LRU no longer handles is listed as that, not here.
    const d = deviceById(p, of);
    if (!d || !messagesAt(p, d.id).some((m) => m.signalIds.includes(signalId))) return;
    const own = out.get(d.id) ?? out.set(d.id, []).get(d.id)!;
    own.push(`${signalId} ${name}`);
  };
  for (const { record: m, place } of placeRecords(p, signalVariables(p)).off) {
    if (place.at === 'gone') continue;
    for (const name of [m.variable, m.simulation]) if (name?.trim()) add(m.device, m.signalId, name.trim());
  }
  const used = new Set(bindingsInUse(p));
  for (const { record: b, place } of placeRecords(p, signalBindingsOf(p)).off) {
    if (place.at !== 'gone' && used.has(b)) add(b.device, b.signalId, b.path);
  }
  return [...out].map(([device, names]) => ({ device, names }));
}


/** One path of a receiver that is lost while another one still brings the message: a warning, as only the redundancy is gone. */
function lostPath(p: Project, x: LostPath): Finding {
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

/** What only the header generator finds. A frame that is not complete, or a name or ID that is wrong, has a finding of its own. */
const OF_FRAME = /is already declared by|^Two fields are named|neither a basic type nor an enumeration/;
const OF_ENUM = /has two values with the same name|does not fit the enumeration's type/;

/**
 * What keeps a frame out of a generated header and no other rule says, such as a name that is declared twice. An error
 * where the C header cannot have it, a warning where only C++ cannot. One for each frame, and one for an enumeration
 * however many frames use it. And, to know, where two messages of one definition are told apart by the name in code. `said` are
 * the frames of which another finding says that their ID is not the expected one.
 */
function headerFaults(p: Project, said: ReadonlySet<string>): Finding[] {
  const out = new Map<string, { item: string; why: string; inC: boolean; left: Set<string>; buses: Set<string> }>();
  const pairs = new Map<string, Finding>();
  const apart: Finding[] = [];
  const toCode = (bus: string): FindingTarget => ({ label: bus, action: 'Open in Code', screen: 'code', param: bus });
  for (const bus of codegenBuses(p)) {
    for (const other of sameInCode(p, bus)) {
      const key = [bus.id, other.id].sort().join('/');
      if (!pairs.has(key)) pairs.set(key, finding('header', `${key}/name`, { item: bus.name, level: 'Error', text: sameInCodeText(bus, other), where: 'code', devices: [], targets: [toCode(bus.name)] }));
    }
    for (const lang of ['c', 'cpp'] as const) for (const d of builtHeader(p, bus.name, lang, 'values').definitions) {
      if (d.state !== 'blocked' || d.example) continue;
      const ofEnum = d.notes.filter((n) => OF_ENUM.test(n));
      // One frame declares several names, and the first says it. Values of one name are declared twice for that reason alone.
      const own = d.notes.find((n) => OF_FRAME.test(n) && !(ofEnum.length && n.endsWith('by this same frame.')));
      for (const [about, item, why] of [...(own ? [[`${bus.id}/${d.frameId}`, `${d.title} on ${bus.name}`, own]] : []), ...ofEnum.map((n) => [`enum/${n}`, n.split(/:| has /)[0], n])]) {
        const known = out.get(about) ?? { item, why, inC: false, left: new Set<string>(), buses: new Set<string>() };
        known.inC ||= lang === 'c';
        known.left.add(`${d.title} on ${bus.name}`);
        known.buses.add(bus.name);
        out.set(about, known);
      }
    }
    const names = frameNames(p, bus.name);
    for (const [id, { name, beside }] of names) if (beside && !said.has(id) && !said.has(beside)) {
      apart.push(finding('header', `${bus.id}/${id}/apart`, { item: `${name} on ${bus.name}`, level: 'Info', text: `Two messages of one definition are on ${bus.name}. In code, ${id} is ${name} and ${beside} is ${names.get(beside)!.name}.`, where: 'code', devices: [], targets: [toCode(bus.name)] }));
    }
  }
  return [...pairs.values(), ...[...out].map(([about, x]) => finding('header', about, {
    item: x.item, level: x.inC ? 'Error' : 'Warning', text: `${x.why} The ${x.inC ? '' : 'C++ '}header leaves out ${list([...x.left])}.`, where: 'code', devices: [], targets: [...x.buses].map(toCode),
  })), ...apart];
}

/** The deliveries are given by a caller that has them for this project already. */
export function runChecks(p: Project, required = requiredDeliveries(p)): CheckReport {
  return withBusTypes(p.busTypes, () => checksIn(p, required));
}

/** As `referenceProblems` calls the roles of a message. */
const ROUTING_OF = 'Routing of ';

function checksIn(p: Project, required: Deliveries): CheckReport {
  const findings: Finding[] = [];
  const passing: string[] = [];
  const unassessed: Unassessed[] = [];
  const rule = (name: string, found: Finding[] | boolean) => {
    if (Array.isArray(found)) findings.push(...found);
    if (found === true || (Array.isArray(found) && found.length === 0)) passing.push(name);
  };

  // Everything below assumes records refer to records that exist, so say first where they do not.
  /** Who still subscribes to a message that is gone. The finding is the same one when one of them no longer does. */
  const readersOf = (item: string) => { const id = item.slice(ROUTING_OF.length); return item.startsWith(ROUTING_OF) && !messageById(p, id) ? Object.entries(p.roles[id] ?? {}).flatMap(([d, role]) => (role === 'S' && deviceById(p, d) ? [d] : [])) : []; };
  rule('Every reference points to a record that exists', referenceProblems(p).filter((x) => !(x.where === 'signals' && x.text.startsWith('More than one'))).map((x) => {
    const readers = x.where === 'routing' ? readersOf(x.item) : [];
    return finding('reference', `${x.item}/${x.key ?? x.text}`, {
      item: x.item, level: 'Error', ...(x.key === undefined ? {} : { evidence: x.key }), text: x.text + (readers.length ? ` ${list(readers)} ${readers.length === 1 ? 'is a receiver' : 'are receivers'} of it.` : ''), where: x.where, devices: readers,
      targets: [{ label: x.item, action: 'Open', screen: x.where, ...addressOf(p, x.where, x.item) }, ...readers.map((d) => ({ label: d, action: 'Open' as const, screen: 'devices' as const, param: d }))],
    });
  }));

  // The forms refuse these too. A project that holds one still opens, so that it can be put right.
  findings.push(...inputProblems(p).map((x) => finding('invalid-input', x.about, {
    item: x.item, record: x.record, level: 'Error', text: x.text, where: x.where, devices: x.devices, targets: [{ label: x.item, action: x.where === 'messages' ? 'Open frame' : 'Open', screen: x.where, param: x.param, target: x.target }],
  })));

  // Names and IDs
  const active = p.signals.filter((s) => !s.retiredBy);
  // One that a library brought to replace another stands beside it, for as long as some LRUs are on the older revision.
  const replaced = new Set(active.flatMap((s) => s.replaces ?? []));
  rule('Signal names and IDs are unique', [...repeated(active.filter((s) => !replaced.has(s.id)).map((s) => s.name)), ...repeated(p.signals.map((s) => s.id))].map((x) => finding('unique-signal', x, { item: x, level: 'Error', text: 'Used by more than one signal.', where: 'signals', devices: [] })));
  // The forms refuse such a range, so it can only have come from the files. A retired signal cannot be changed any more.
  rule('No signal has a minimum above its maximum', active.filter((s) => s.min !== undefined && s.max !== undefined && s.min > s.max).map((s) => finding('range', s.id, {
    item: s.name, level: 'Error', text: `The minimum, ${s.min}, is above the maximum, ${s.max}.`, where: 'signals', devices: [], targets: [{ label: s.name, action: 'Open', screen: 'signals', param: s.id }],
  })));
  rule('No message holds a retired signal', retiredInUse(p).map(({ message: m, signal: s }) => finding('retired-signal', `${m.id}/${s.id}`, {
    item: m.name, level: 'Error', text: `Holds ${s.name} (${s.id}), which was retired in favour of ${s.retiredBy}.`, where: 'messages', devices: [],
    targets: [{ label: m.name, action: 'Open', screen: 'messages', param: m.id }, { label: `${s.name}, ${s.retiredBy}`, action: 'Open', screen: 'signals', param: s.retiredBy }],
  })));

  // Routing
  const routing = routingIssues(p).map((i) => explainIssue(p, i));
  findings.push(...routing.map((i) => {
    const byDevice = i.kind === 'undelivered' || i.kind === 'publisher-off-bus';
    const about = messageById(p, i.messageId);
    const name = about ? messageText(p, about) : i.name;
    return finding(`routing-${i.kind}`, [i.messageId, i.about].filter(Boolean).join('/'), {
      item: name, level: i.level, text: i.detail, evidence: i.evidence, where: 'routing', devices: i.devices,
      targets: [{
        label: byDevice ? `${name} at ${i.about}` : name, action: 'Inspect route', screen: 'routing', param: i.messageId,
        target: i.kind === 'undelivered' ? { receiver: i.about } : i.kind === 'publisher-off-bus' ? { publisher: i.about } : i.kind === 'no-sender' || i.kind === 'no-reach' ? { realization: i.about } : undefined,
      }],
    });
  }));
  // One finding for a message, whoever receives it. That it does not arrive, or that an input does not accept it, is said already.
  const unsent = new Set(routing.flatMap((i) => (i.kind === 'undelivered' ? [`${i.messageId}/${i.about}`] : i.kind === 'no-publisher' ? [i.messageId] : [])));
  const unavailable = unavailableSubscriptions(p, (m, d, kind) => (kind === 'revision' ? !!p.records && usesInstances(p.records) : kind !== 'incomplete' && (unsent.has(m) || unsent.has(`${m}/${d}`))));
  const subscribed = p.messages.some((m) => Object.values(p.roles[m.id] ?? {}).includes('S'));
  rule('Every message with a receiver is available', !unavailable.length ? subscribed : unavailable.map(({ message: m, receivers, reasons }) => finding('subscription-unavailable', m.id, {
    item: messageText(p, m), level: 'Warning', where: 'messages', devices: receivers,
    text: `${receivers.length === 1 ? 'The subscription' : 'The subscriptions'} of ${list(receivers)} ${receivers.length === 1 ? 'is' : 'are'} kept, though the message is not available. ${reasons.map((x) => x.text).join(' ')}`,
    targets: [...new Map(reasons.flatMap((r) => r.missing ?? [{ at: r.at, about: '' }]).map((x): [string, FindingTarget] => [JSON.stringify(x.at), { label: x.about || messageText(p, m), action: 'Open', ...x.at }])).values(), ...receivers.map((d) => ({ label: d, action: 'Open' as const, screen: 'devices' as const, param: d }))],
  })));
  // Only ports with a definition can contradict it, so a project without LRU types has nothing to report here.
  if (p.deviceTypes?.length) {
    rule('Every wired port fits its bus', wiringProblems(p).map(({ id, endpoint, faults }) => finding('interface', id, {
      item: portLabel(endpoint), level: 'Error', text: faults.join(' '), where: 'devices', devices: [endpoint.device],
      targets: [{ label: portLabel(endpoint), action: 'Open', screen: 'devices', param: endpoint.device }],
    })));
  }
  // Needs only the direction, which a role gives, so it holds for ports without a type too.
  findings.push(...transmitterConflicts(p).map(({ bus, ports }) => finding('transmitters', bus.name, {
    item: bus.name, level: 'Error', where: 'buses', devices: [...new Set(ports.map((x) => x.device))],
    text: `${ports.map(portLabel).join(', ')} transmit on ${bus.name}. ${/^[aeiou]/i.test(bus.protocol) ? 'An' : 'A'} ${bus.protocol} bus takes one. Make the others receivers, or wire them to another bus.`,
    targets: [{ label: bus.name, action: 'Open' as const, screen: 'buses' as const, param: bus.name }, ...ports.map((x) => ({ label: portLabel(x), action: 'Open' as const, screen: 'devices' as const, param: x.device }))],
  })));
  if (p.messages.every((m) => publishersOf(p, m).length === 1)) passing.push('Every message has exactly one publisher');

  // Frames and layouts
  const frames = p.realizations.flatMap((r) => r.frames.map((f) => {
    const bus = busByName(p, r.bus);
    const name = frameName(bus, f);
    return { r, f, bus, item: realizationText(p, r), name, at: name ? `${name[0].toUpperCase() + name.slice(1)}: ` : '' };
  }));
  /** Who gets it by this path, as a sentence, where the text does not name them already. The evidence of a finding does not hold it, so that a decision to accept stays. */
  const readBy = (r: Realization): string => {
    const readers = devicesWith(p, r.messageId, 'S').filter((d) => d.ports.some((x) => x.bus === r.bus)).map((d) => d.id);
    return readers.length ? ` ${list(readers)} ${readers.length === 1 ? 'receives' : 'receive'} it.` : '';
  };
  const toFrame = (r: Realization, f: Frame, field?: string, signal?: string): FindingTarget => ({
    label: [signal && signalById(p, signal)?.name, frameName(busByName(p, r.bus), f) || realizationText(p, r)].filter(Boolean).join(' in '),
    action: field ? 'Locate field' : 'Open frame', screen: 'messages', param: r.messageId,
    target: { realization: r.id, frame: f.id, ...(field ? { field } : {}), ...(signal ? { signal } : {}) },
  });
  rule('No fields overlap in any frame or word', frames.flatMap(({ r, f, item, at }) =>
    (f.layout ? overlaps(f.layout) : []).map(([a, b]) => finding('overlap', `${f.id}/${a.tag}/${b.tag}`, { item, record: r.id, level: 'Error', text: `${at}${a.name} and ${b.name} overlap.`, where: 'messages', devices: [], targets: [a, b].map((x) => ({ ...toFrame(r, f, x.tag, x.signalId), label: x.name })) }))));
  const misfits = frames.flatMap(({ r, f, bus, item, at }) =>
    (bus ? boundsProblems(bus, f) : []).map((text) => finding('payload', `${f.id}/${text}`, { item, record: r.id, level: 'Error', text: at + text, where: 'messages', devices: [], targets: [toFrame(r, f)] })));
  // With no limit to hold the frames of a bus to, nothing shows that they fit.
  rule('Every frame and field fits its payload', misfits.length || !frames.some((x) => x.bus && payloadLimit(x.bus).status === 'unassessed') ? misfits : false);
  const used = p.buses.filter((b) => frames.some((x) => x.r.bus === b.name));
  for (const b of used) {
    // Settings that cannot be read are reported with the load.
    const limit = payloadLimit(b);
    if (limit.status === 'unassessed' && !limitUnread(b).length) unassessed.push({ item: b.name, text: `${limit.reason.replace(/\.$/, '')}, so the payload of its frames is not checked.`, where: 'buses', param: b.name });
  }

  let judged = 0;
  const tooSmall: Finding[] = [];
  for (const { r, f, bus, item, at } of frames) {
    const { layout } = f;
    if (!layout) {
      if (!r.example) unassessed.push({ item, record: r.id, about: `${r.id} on ${r.bus}`, text: `${at}No bit layout yet, so its fields are not checked.`, where: 'messages' });
      continue;
    }
    if (!r.example) unassessed.push(...orderGaps(bus, layout).map((text) => ({ item, record: r.id, about: `${r.id} on ${r.bus}`, text: at + text, where: 'messages' as const, param: r.messageId })));
    const needs = neededOn(p, r);
    for (const { field, signal: s, got } of assessFrame(p, f, (x) => needs(x).signal)) {
      const coarse = coarseStep(got);
      const by = needs(s).stepBy;
      const unfit = `${at}The field does not hold it: ${got.reasons.join('; ')}.${by.length && got.reasons.some((x) => x.startsWith('it needs steps')) ? ` The step is one ${ownWords(by)}.` : ''}`;
      if (got.status === 'unassessed') unassessed.push({ item: `${s.name} on ${r.bus}`, text: `${at}Range and resolution not checked: ${list(got.reasons)}.`, where: 'messages' });
      else judged += 1;
      // A step that is only too coarse is a fact of what the unit sends, and matters to those who receive it.
      if (got.status === 'fails') tooSmall.push(finding('encoding', `${f.id}/${field.tag}/${s.id}`, { item: `${s.name} on ${r.bus}`, level: 'Error', text: coarse ? `${messageById(p, r.messageId)?.name ?? item} carries ${s.name} in steps of ${coarse.step}; required is ${coarse.required}${by.length ? `, a step ${ownWords(by)}.` : `.${readBy(r)}`}` : unfit, evidence: unfit, where: 'messages', devices: [], targets: [toFrame(r, f, field.tag, s.id)] }));
    }
  }
  if (tooSmall.length) findings.push(...tooSmall);
  else if (judged) passing.push('Every field assessed holds its signal’s full range and resolution');

  findings.push(...p.realizations.filter((r) => r.unassignedLayout).map((r) => finding('unassigned-layout', r.id, {
    item: realizationText(p, r), record: r.id, level: 'Warning', text: 'A layout from an earlier version matches none of its frames, so it is not used. Auto-assign the message again.', where: 'messages', devices: [],
    targets: [{ label: realizationText(p, r), action: 'Open', screen: 'messages', param: r.messageId, target: { realization: r.id } }],
  })));

  // An error, as no header can be built from it. A name that only C++ refuses is a warning, which a project that builds in C can accept.
  rule('Every name can be used in code', [...enumClashes(p).map((x) => finding('code-name', `enum-clash/${x.about}`, {
    item: `${x.type} on ${x.bus}`, level: 'Error', text: `${x.text} The headers leave out what would get the wrong values.`, evidence: x.text, where: 'messages', devices: [], targets: [
      ...x.signals.map((s): FindingTarget => ({ label: `${s.name}, ${s.id}`, action: 'Open', screen: 'signals', param: s.id })),
      ...x.places.map((at) => toFrame(at.realization, at.frame, at.field.tag, at.field.signalId)),
    ],
  })), ...codeNameFaults(p).map((x) => finding('code-name', x.about, x.bus ? {
    item: x.name, level: x.cppOnly ? 'Warning' : 'Error', text: x.text, evidence: x.name, where: screenOf(x.bus.protocol), devices: [], targets: [{ label: x.name, action: 'Open', screen: screenOf(x.bus.protocol), param: x.name }],
  } : {
    item: x.message?.name ?? x.signal?.name ?? realizationText(p, x.places[0].realization), level: x.cppOnly ? 'Warning' : 'Error',
    text: `${x.text} The ${x.cppOnly ? 'C++ header leaves' : 'headers leave'} out ${x.places.every((at) => at.channel) ? 'every analog channel' : x.places.some((at) => at.channel) ? 'every frame and analog channel' : 'every frame'} that uses it.`, evidence: x.name, where: x.inRecord ? (x.signal ? 'signals' : 'messages') : x.places[0].channel ? 'analog' : 'messages', devices: [],
    targets: [
      ...(x.message ? [{ label: x.message.name, action: 'Open' as const, screen: 'messages' as const, param: x.message.id }] : []),
      ...(x.signal ? [{ label: x.signal.name, action: 'Open' as const, screen: 'signals' as const, param: x.signal.id }] : []),
      ...(x.inRecord ? [] : x.places).flatMap((at): FindingTarget[] => (at.frame ? [toFrame(at.realization, at.frame, at.field?.tag, at.field?.signalId)]
        : at.channel ? [{ label: `${signalById(p, at.channel.signalId)?.name ?? at.channel.id} on ${at.realization.bus}`, action: 'Open', screen: 'analog', param: at.realization.bus, target: { realization: at.realization.id, channel: at.channel.id } }] : [])),
    ],
  }))]);

  // Addresses
  const addressed = frames.filter((x) => !x.r.example);
  const unread = p.buses.flatMap((b) => { const a = addressProblem(b, '0'); return a.status === 'unassessed' && addressed.some((x) => x.r.bus === b.name) ? [{ b, reason: a.reason }] : []; });
  for (const { b, reason } of unread) unassessed.push({ item: b.name, text: `${reason.replace(/\.$/, '')}, so the IDs of its frames are not checked.`, where: 'buses', param: b.name });
  const misaddressed = p.buses.flatMap((b): Finding[] => {
    const here = addressed.filter((x) => x.r.bus === b.name && (frameAddress(b, x.f) || labelDoubt(b, x.f)));
    return here.flatMap((x, i): Finding[] => {
      const bad = frameProblem(b, x.f);
      if (bad) return [finding('address', x.f.id, { item: x.item, record: x.r.id, level: 'Error', text: x.at + bad, where: 'messages', devices: [], targets: [toFrame(x.r, x.f)] })];
      // One that clashes for certain is told before one that only may.
      const twins = addressTwins(b, here.slice(0, i), x.f);
      const word = wordOn(b, x.f);
      const first = twins.find((y) => !beside00(word, wordOn(b, y.f))) ?? twins[0];
      if (!first) return [];
      const used = `${x.at}${frameAddress(b, x.f)} is already used by ${realizationText(p, first.r)}`;
      // Evidence stays what it was before the source of a word was told apart, so that nothing decided about it is opened again.
      const other = beside00(word, wordOn(b, first.f));
      const text = other === undefined ? used + whyTwins(word, wordOn(b, first.f))
        : `${used}, with SDI 00 beside ${other}. 00 can mean all receivers, so a receiver of ${other} may take both. Accept this if 00 is a source of its own here.`;
      // A warning is accepted for what it says, so that another pair of sources opens it again.
      return [finding('address-reused', x.f.id, { item: x.item, record: x.r.id, level: other === undefined ? 'Error' : 'Warning', text, evidence: other === undefined ? `${used}.` : text, where: 'messages', devices: [], targets: [x, first].map((y) => toFrame(y.r, y.f)) })];
    });
  });
  for (const x of addressed) {
    const bus = busByName(p, x.r.bus);
    const id = bus && valueOf(delayRule(bus.protocol))?.kind === 'priority' ? parseAddress(frameAddress(bus, x.f)) : undefined;
    if (id !== undefined && x.f.priority !== undefined && x.f.priority !== id) findings.push(finding('priority', x.f.id, { item: x.item, record: x.r.id, level: 'Warning', text: `${x.at}Priority ${x.f.priority} is stored beside ID ${frameAddress(bus, x.f)}. The bus goes by the ID, so the priority is not used. Clear it, or correct the ID.`, where: 'messages', devices: [], targets: [toFrame(x.r, x.f)] }));
  }
  rule('Every frame ID set is valid and used once', misaddressed.length || !unread.length ? misaddressed : false);
  for (const b of p.buses.filter((x) => carriesFrames(x) && addressProblem(x, '0').status !== 'none')) {
    const none = addressed.filter((x) => x.r.bus === b.name && !frameAddress(b, x.f) && !labelDoubt(b, x.f));
    if (none.length) unassessed.push({ item: b.name, text: `${plural(none.length, 'frame')} of ${list([...new Set(none.map((x) => messageById(p, x.r.messageId)?.name ?? x.r.id))])} ${none.length === 1 ? 'has' : 'have'} no ${addressWords(b).noun}, so its use and priority are not checked.`, where: 'messages', gap: `${b.name} frame ID`, covers: none.map((x) => x.f.id) });
  }

  // Rates, whether or not the delay of the signal can be worked out
  const slow: Finding[] = [];
  const late: Finding[] = [];
  let held = 0;
  let doubtful = false;
  const onChange = new Set<string>();
  /** Sent in a frame, and nobody has said how often it is needed. */
  const unrequired = new Map<string, Signal>();
  let compared = 0;
  const framesOf = new Map(p.realizations.map((r): [Realization, typeof addressed] => [r, []]));
  for (const x of addressed) framesOf.get(x.r)!.push(x);
  for (const r of p.realizations.filter((x) => !x.example)) {
    const mine = framesOf.get(r) ?? [];
    const seen = new Set<string>();
    const needs = neededOn(p, r);
    let unclear = false;
    const fast: { is: string; why: string }[] = [];
    for (const { f, item, at, name } of mine) {
      findings.push(...timedOut(p, r, f.rateHz).map((x) => finding('input-timeout', `${f.id}/${x.receiver}/${x.input.id}`, {
        item, record: r.id, level: 'Error', text: `${at}Sent every ${Number((1000 / f.rateHz).toPrecision(5))} ms, and ${x.receiver} times out after ${x.timeoutMs} ms at ${x.input.name}.`,
        actual: `${f.rateHz} Hz`, expected: `${rateForDelay(x.timeoutMs)} or faster`, where: 'messages', devices: [x.receiver], targets: [toFrame(r, f)],
      })));
      const carried = frameSignals(p, r, f);
      if (carried.ambiguous) {
        unclear = true;
        findings.push(finding('membership', f.id, { item, record: r.id, level: 'Warning', text: `${at || `${f.id}: `}Does not say which signals it carries, so their rates cannot be checked.`, where: 'messages', devices: [], targets: [toFrame(r, f)] }));
      }
      for (const id of carried.signalIds) {
        seen.add(id);
        const known = signalById(p, id);
        if (!known) continue;
        const { signal: s, rateBy } = needs(known);
        // A signal sent on change is still sent only when its frame is.
        if (s.latencyMs !== undefined && !(isPositive(s.latencyMs) && isPositive(f.rateHz))) doubtful = true;
        else if (s.latencyMs !== undefined) {
          held += 1;
          if (tooSlow(s.latencyMs, f.rateHz)) late.push(finding('specified-delay', `${f.id}/${s.id}`, { item: `${s.name} on ${r.bus}`, level: 'Error', text: `${name ? `In ${name}. ` : ''}${slowText(s.latencyMs, f.rateHz)}`, actual: `${f.rateHz} Hz, every ${Number((1000 / f.rateHz).toPrecision(5))} ms`, expected: `${rateForDelay(s.latencyMs)} or faster, every ${s.latencyMs} ms`, where: 'messages', devices: [], targets: [toFrame(r, f, undefined, s.id)] }));
        }
        if (s.onChange) { onChange.add(s.name); continue; }
        if (s.rateHz === undefined) unrequired.set(s.id, s);
        if (!isPositive(s.rateHz)) continue;
        compared += 1;
        if (!(f.rateHz >= s.rateHz)) {
          const text = `Sent at ${f.rateHz} Hz in ${name || realizationText(p, r)}, slower than the ${s.rateHz} Hz ${rateBy.length ? ownWords(rateBy) : 'it needs'}.`;
          slow.push(finding('rate', `${f.id}/${s.id}`, { item: `${s.name} on ${r.bus}`, level: 'Error', text: rateBy.length ? text : text + readBy(r), evidence: `${text} | ${f.rateHz} Hz | ${s.rateHz} Hz or faster`, actual: `${f.rateHz} Hz`, expected: `${s.rateHz} Hz or faster`, where: 'messages', devices: [], targets: [toFrame(r, f, undefined, s.id)] }));
        }
        else {
          const enough = rateEnough(s, s.rateHz);
          if (f.rateHz > enough) fast.push({ is: `${s.name}${name ? ` in ${name}` : ''} at ${f.rateHz} Hz, needs ${enough} Hz`, why: enough === s.rateHz ? '' : ` for its delay of ${s.latencyMs} ms` });
        }
      }
    }
    if (fast.length) findings.push(finding('rate-faster', r.id, { item: realizationText(p, r), record: r.id, level: 'Info', text: `Sent faster than required: ${fast.map((x) => x.is + x.why).join('; ')}.`, evidence: `Sent faster than required: ${fast.map((x) => x.is).join('; ')}.`, where: 'messages', devices: [], targets: mine.map((x) => toFrame(r, x.f)) }));
    const lost = unclear ? [] : (messageById(p, r.messageId)?.signalIds ?? []).filter((id) => !seen.has(id));
    if (lost.length && mine.length) findings.push(finding('not-carried', r.id, { item: realizationText(p, r), record: r.id, level: 'Warning', text: `No frame carries ${list(lost.map((id) => signalById(p, id)?.name ?? id))}.`, evidence: [...lost].sort().join(', '), where: 'messages', devices: [], targets: [{ label: realizationText(p, r), action: 'Open', screen: 'messages', param: r.messageId, target: { realization: r.id } }] }));
  }
  // A signal that nothing carries is not sent fast enough either. The finding is that of the frame, link or route.
  const missed = [...required.unsent, ...required.signals.filter((x) => x.state === 'not carried')].some(({ signal: s }) => !s.onChange && isPositive(s.rateHz));
  if (slow.length) findings.push(...slow);
  else if (compared && !missed && !unrequired.size) passing.push('Every periodic signal is sent at least as fast as it needs');
  for (const s of unrequired.values()) unassessed.push({ item: s.name, where: 'signals', param: s.id, gap: `${s.id} required rate`, covers: [s.name], text: 'No required rate is stated, so the rate it is sent at is not compared with anything.' });
  if (late.length) findings.push(...late);
  else if (held && !doubtful) passing.push('Every frame is sent often enough for the specified delay of its signals');
  if (onChange.size) unassessed.push({ item: 'Signals sent on change', text: `${list([...onChange])} ${onChange.size === 1 ? 'has' : 'have'} no fixed rate to compare with.`, where: 'signals', gap: 'on change', covers: [...onChange] });

  // Timing
  const groups = new Map<string, TimingPath[]>();
  for (const path of required.paths) groups.set(path.realization.id, [...(groups.get(path.realization.id) ?? []), path]);
  let exceeded = false;
  const waiting = new Map<string, ReceiverDelay[]>();
  for (const paths of groups.values()) {
    const { message, bus } = paths[0];
    const item = realizationText(p, { messageId: message.id, bus: bus.name });
    const lateAt = (x: TimingPath) => x.results.filter((r) => r.late);
    const devicesOf = (xs: TimingPath[]) => [...new Set(xs.flatMap(lateAt).map((r) => r.receiver))];
    // One target for each signal and receiver that is late, so a reviewer goes straight to the case that fails.
    const compare = (xs: TimingPath[]): FindingTarget[] => xs.flatMap((x) => (x.results.length ? lateAt(x).map((r) => r.receiver) : [undefined]).map((receiver) => ({
      label: [`${x.signal.name}${receiver ? ` to ${receiver}` : ''}`, frameName(bus, x.frame)].filter(Boolean).join(' in '), action: 'Compare rates' as const, screen: 'timing' as const, param: x.signal.id,
      target: { realization: x.realization.id, frame: x.frame.id, signal: x.signal.id, ...(receiver ? { receiver } : {}) },
    })));
    const about = paths[0].realization.id;
    const limited = paths.filter((x) => x.limitMs !== undefined);
    const stuck = paths.filter((x) => x.status === 'overloaded');
    if (stuck.length) findings.push(finding('delay-unlimited', about, { item, level: 'Error', where: 'timing', text: `No limit can be put on the delay. ${stuck[0].bound.status === 'overload' ? stuck[0].bound.reason : ''}`.trim(), devices: devicesOf(stuck), targets: compare(stuck) }));
    // A known part that is over the limit is late whatever is still missing, since the rest can only add.
    const late = paths.filter((x) => x.late && x.status !== 'overloaded');
    if (late.length) {
      const worst = Math.max(...late.map((x) => -x.knownMarginMs!));
      const limits = [...new Set(late.map((x) => x.limitMs!))];
      const unset = [...new Set(late.flatMap(lateAt).filter((r) => r.missing.length).map((r) => r.receiver))];
      findings.push(finding('latency', about, {
        item, level: 'Error', where: 'timing', targets: compare(late),
        actual: `${fmt(worst)} ms over${unset.length ? ' or more' : ''}`, expected: limits.map((x) => `${x} ms`).join(', '),
        text: `${plural(late.length, 'signal')}${onlyTo(late, (r) => r.late)} can arrive ${fmt(worst)} ms past ${limits.length === 1 ? `their ${limits[0]} ms end-to-end limit` : 'their end-to-end limits'}${late.some((x) => x.byEstimate) ? ', by estimate' : ''}.${unset.length ? ` The sampling of ${list(unset)} is not fully configured and can only add to this.` : ''}`,
        devices: devicesOf(late),
      }));
    }
    const guess = limited.filter((x) => x.results.some(byGuess));
    if (guess.length) unassessed.push({ item, where: 'timing', gap: `${about} estimate`, covers: guess.map((x) => x.signal.name), text: `${plural(guess.length, 'signal')}${onlyTo(guess, byGuess)} ${guess.length === 1 ? 'is' : 'are'} within the end-to-end limit by estimate, not proven: every other frame is taken to go first once. ${guess[0].bound.status === 'unknown' ? guess[0].bound.reason : ''}`.trim() });
    const nowhere = limited.filter((x) => !x.results.length && !x.late);
    if (nowhere.length) unassessed.push({ item, where: 'routing', param: message.id, gap: `${about} no receiver`, covers: nowhere.map((x) => x.signal.name), text: `${plural(nowhere.length, 'signal')} with an end-to-end limit ${nowhere.length === 1 ? 'reaches' : 'reach'} no receiver on this bus, so there is no end-to-end delay to judge.` });
    for (const r of paths.flatMap((x) => x.results)) if (r.sampling.missing.length) waiting.set(r.receiver, [...(waiting.get(r.receiver) ?? []), r]);
    // Also on a bus where no subscriber is reached.
    if (limited.some((x) => x.late)) exceeded = true;
  }
  // One entry for each LRU to fill in, however many signals wait for it.
  for (const [device, results] of waiting) {
    unassessed.push({ item: device, where: 'devices', param: device, gap: `${device} ${results[0].sampling.missing.join(' ')}`, covers: results.map((r) => r.path.signal.name), text: `${list(results[0].sampling.missing)}. The delay of ${list([...new Set(results.map((r) => r.path.signal.name))])} to it is incomplete.` });
  }
  for (const s of p.signals.filter((x) => !x.retiredBy && x.endToEndMs !== undefined && x.latencyMs === undefined && messagesWith(p, x.id).length)) {
    unassessed.push({ item: s.name, where: 'signals', param: s.id, gap: `${s.id} specified delay`, covers: [s.name], text: `${NO_SPECIFIED_DELAY}. It has an end-to-end limit of ${s.endToEndMs} ms, and its delay is incomplete without it.` });
  }
  const skipped = required.untimed;
  for (const reason of new Set(skipped.map((x) => x.reason))) {
    const open = [...new Set(skipped.filter((x) => x.reason === reason).map((x) => x.realization))];
    unassessed.push({ item: [...new Set(open.map((r) => realizationText(p, r)))].join(', '), record: open.map((r) => r.id).join(', '), about: open.map((r) => r.id).join(', '), where: 'messages', gap: reason, covers: skipped.filter((x) => x.reason === reason).map((x) => x.signal.name), text: `${reason}, so the delay of ${list([...new Set(skipped.filter((x) => x.reason === reason).map((x) => x.signal.name))])} is not checked.` });
  }
  const analog = analogChecks(p, required.analog);
  findings.push(...analog.findings, ...analogChains(p));
  unassessed.push(...analog.unassessed);
  passing.push(...analog.passing);
  if (!exceeded && provenInTime(p, required)) passing.push('Every signal with an end-to-end limit is proven to arrive in time');

  // Buses
  const loaded = p.buses.filter(carriesFrames);
  // A bus that carries frames but cannot be judged is said to be so, and keeps the rule from passing.
  let unjudged = false;
  for (const b of loaded.filter((x) => realizationsOn(p, x.name).some((r) => r.frames.length))) {
    const load = busLoad(p, b);
    // Even when the part that is known is already over the limit.
    const partial = loadPartial(load);
    if (partial) unassessed.push({ item: b.name, text: partial, where: 'messages' });
    if (load.over) continue;
    const why = loadOpen(b, load);
    if (why) unassessed.push({ item: b.name, text: why, where: 'buses', param: b.name, gap: why.replace(load.text, '') });
    if (why || partial) unjudged = true;
  }
  const over = loaded.flatMap((b): Finding[] => {
    const load = busLoad(p, b);
    return load.over ? [finding('bus-load', b.name, { item: b.name, level: 'Error', text: loadFault(b, load)!, actual: load.text, expected: `${load.ceilingPct}% or less`, where: 'buses', devices: devicesOn(p, b.name).map((d) => d.id), targets: [{ label: b.name, action: 'Open', screen: 'buses', param: b.name }] })] : [];
  });
  rule('Every bus is under its load limit', over.length || !unjudged ? over : false);
  for (const b of loaded) {
    const attached = devicesOn(p, b.name);
    if (attached.length < 2) findings.push(finding('lone-device', b.name, { item: b.name, level: 'Warning', text: 'Only one LRU is attached. A link needs at least two.', evidence: attached.map((d) => d.id).sort().join(', '), actual: plural(attached.length, 'LRU'), expected: '2 or more', where: 'buses', devices: attached.map((d) => d.id), targets: [{ label: b.name, action: 'Open', screen: 'buses', param: b.name }] }));
  }

  // Connectors
  rule('No pin is used twice', [...new Set(duplicatePinNames(p))].map((x) => finding('pin-reused', x, { item: x, level: 'Error', text: 'Signal name is on more than one pin.', where: 'connectors', devices: [], targets: [{ label: x, action: 'Open', screen: 'connectors', ...addressOf(p, 'connectors', x) }] })));
  const open = p.devices.map((d) => ({ d: d.id, n: portsWithoutPins(p, d.id).length })).filter((x) => x.n > 0);
  const pins = open.reduce((n, x) => n + x.n, 0);
  if (open.length) {
    findings.push(finding('ports-without-pins', 'all', {
      item: open.map((x) => x.d).join(', '), level: 'Warning', where: 'connectors', devices: open.map((x) => x.d),
      text: `${plural(pins, 'port')} ${pins === 1 ? 'has' : 'have'} no connector pins yet.`,
      evidence: p.devices.flatMap((d) => portsWithoutPins(p, d.id).map((x) => `${d.id} ${x}`)).sort().join(', '),
      targets: open.map((x) => ({ label: `${x.d}, ${plural(x.n, 'port')}`, action: 'Open' as const, screen: 'connectors' as const, param: x.d })),
    }));
  }

  // Software mapping: flagged once a device has started mapping. These are the variables of Flight software, by its name.
  const flightSoftware = allTargets(p).find((t) => t.id === BUILT_IN_TARGETS[0].id)!.name;
  for (const d of p.devices) {
    const c = coverage(p, d.id);
    if (c.mapped > 0 && c.mapped < c.total) {
      findings.push(finding('unmapped', d.id, {
        // "Signals" while each has one path, as it has always said.
        item: d.id, level: 'Warning', text: `${c.total - c.mapped} of ${c.total} ${countsPaths(p, d.id) ? 'paths' : 'signals'} are not mapped to ${flightSoftware}.`, where: 'software', devices: [d.id],
        evidence: pathCover(p, d.id).filter((x) => !x.mapping).map((x) => x.signalId).sort().join(', '),
        targets: [{ label: d.id, action: 'Open', screen: 'software', param: d.id, target: { show: 'fill' } }],
      }));
    }
  }

  findings.push(...namesNotAssigned(p).map(({ device, names }) => finding('names-not-assigned', device, {
    item: device, level: 'Warning', text: `${plural(names.length, 'name')} ${names.length === 1 ? 'is' : 'are'} not assigned to a path.`, where: 'software', devices: [device],
    evidence: names.sort().join(', '),
    targets: [{ label: device, action: 'Open', screen: 'software', param: device }],
  })));

  // Without records it is a copy to calculate with, or as from before there were any.
  const kept = p.records && usesInstances(p.records) ? designOfStored(keptToShow(p)) : undefined;
  if (kept) {
    const shown = shownFindings(p, kept);
    const found = shown.filter((x) => !x.unassessed).map(({ rule: name, about, ...x }) => finding(name, about, x));
    findings.push(...found);
    unassessed.push(...shown.filter((x) => x.unassessed).map((x) => ({ item: x.item, about: x.about, text: x.text, where: x.where, param: x.targets[0]?.param })));
    if (found.every((f) => f.level === 'Info')) passing.push('Definitions, descriptions and installed LRUs agree');
  }

  // An ID that is not what a receiver expects is one finding, and not another one for the name in code that follows from it.
  const otherId = new Set(findings.flatMap((f) => (f.wire?.rows.some((x) => x.field === 'address' && !x.same) ? f.wire.sender.target?.realization ?? [] : [])));
  findings.push(...headerFaults(p, new Set(frames.flatMap(({ r, f }) => (otherId.has(r.id) ? [f.id] : [])))));

  // Said already: a chosen path without a wire, by its IDs, and a transmission that nobody can send, once for all who listen there.
  const reported = new Set(findings.map((f) => f.id));
  const isSaid = ({ known, messageId, subscription, realization: r, ports }: LostPath) => (known === 'chosen' ? ports.every((y) => reported.has(`instance-input:${subscription}/${r.id}/${y.id}`))
    : known === 'wired' && reported.has(`routing-no-sender:${messageId}/${r.id}`));
  findings.push(...lostPathsOf(p).filter((x) => !isSaid(x)).map((x) => lostPath(p, x)));

  // Commits made before their changes were recorded have nothing to compare.
  if (p.history.some((h) => h.changes)) {
    rule('The commit history explains the committed design', checkedHistory(p).map(({ about, text }) => finding('history', about, { item: 'Commit history', level: 'Warning', text, where: 'changes', devices: [] })));
  }

  const order = { Error: 0, Warning: 1, Info: 2 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return { findings, passing, unassessed };
}

/** What the load and timing figures take for granted on the project's buses. */
export function assumptions(p: Project): string[] {
  const groups = new Map<string, { protocol: string; text: string; buses: string[] }>();
  for (const b of p.buses.filter((x) => x.bitRate)) {
    const text = loadAssumption(b);
    if (!text) continue;
    const key = `${b.protocol}: ${text}`;
    groups.set(key, { protocol: b.protocol, text, buses: [...(groups.get(key)?.buses ?? []), b.name] });
  }
  // Buses of one protocol can differ, so each line then names the ones it is about. Where IDs are priorities, their length is set for each bus.
  const all = [...groups.values()];
  return all.map((g) => `${g.protocol}${valueOf(delayRule(g.protocol))?.kind === 'priority' || all.filter((x) => x.protocol === g.protocol).length > 1 ? ` on ${list(g.buses)}` : ''}: ${g.text}`);
}

type Findings = Pick<CheckReport, 'findings'>;
export const errorCount = (r: Findings) => r.findings.filter((f) => f.level === 'Error').length;
export const warningCount = (r: Findings) => r.findings.filter((f) => f.level === 'Warning').length;
