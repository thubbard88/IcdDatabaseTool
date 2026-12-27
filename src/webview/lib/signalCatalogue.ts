import type { AnalogChannel, Bus, CodeField, Frame, Layout, LayoutField, Message, Project, Realization, Signal, SoftwareMapping } from '../../core/model/types';
import { coverage, tellsPaths } from './coverage';
import { pathsByMessage, type SignalPath } from './bindings/paths';
import { variablesAt } from './bindings/pathVariables';
import { channelsOf } from './analogPolicy';
import type { AnalogPath } from './analogDelay';
import { grouped, hasWords, number, text, wordsOf, type Group as Rows } from './catalogue';
import { connectionsOf, pathsTo, receiversOf, sendersOf } from './connections';
import { assess } from './encoding';
import { completeCount, endToEnd, isComplete, type Stage } from './endToEnd';
import { frameName, frameSignals, placeOf } from './frames';
import { position } from './layout';
import { carriesChannels } from '../../core/protocols';
import { plainText } from './richText';
import { messagesAt, messagesWith, realizationsOf, roleOf, signalById } from './lookup';
import { once } from './once';
import { connectorFor } from './pins';
import { busByName, deviceById, list, publishersOf, receiversOn, subscribersOf } from './routing';
import { analogOf, pathsOf } from './shared';
import { definitionKey, isShared, mappingFor, messageTexts, namedApart, otherSources, publishedBy, severalSources, sourceOf, subscriptionOf } from './sources';
import { nameText, namesOfSignal, type SoftwareName } from './softwareNames';
import { hasDelay, rateForDelay } from './endToEndDelay';
import type { TimingPath } from './timing';

/** Sorting, grouping and filtering for the signal catalogue, and the trace of one signal down to the wire. */

export type SignalStatus = 'Current' | 'Retired' | 'Unused';

export interface CatalogueRow {
  signal: Signal;
  status: SignalStatus;
  messages: Message[];
  /** The messages in words, with the sources of one that several LRUs send. */
  usedBy: string[];
  subsystems: string[];
  publishers: string[];
  /** Who receives it from one of several sources. */
  receivers: string[];
  buses: string[];
  /** Open problems that concern this signal, in plain words. */
  problems: string[];
  /** How far the signal is defined, from specification to simulation. */
  chain: Stage[];
  /** What software and simulation call it. */
  names: SoftwareName[];
}

export interface Endpoint {
  device: string;
  port?: string;
  connector?: string;
  /** Software variable the signal maps to in this device. */
  variable?: string;
}

/** One place a signal is put on a bus. */
export interface Implementation {
  message: Message;
  /** Who sends it, where several LRUs send the same message definition. */
  source?: string;
  realization: Realization;
  bus: Bus;
  frame?: Frame;
  layout?: Layout;
  field?: LayoutField;
  code?: CodeField;
  /** On an analog link, in place of a frame. */
  channel?: AnalogChannel;
  /** "bits 42–51" or "label 213", when known. */
  where?: string;
  bits?: number;
  sentHz?: number;
  /** An analog channel that nothing samples, so it has no rate to state. */
  continuous?: boolean;
  /** False when the frame is sent slower than the signal needs. */
  rateOk?: boolean;
  /** Every device that publishes the message. There should be one. */
  publishers: Endpoint[];
  receivers: Endpoint[];
  timing?: TimingPath | AnalogPath;
}

/** One device's software handling of a signal. A device that has it from several LRUs that send one message has one of these for each. */
export interface SoftwareUse {
  device: string;
  /** Publishes or receives, across every message that carries the signal. */
  roles: ('Publishes' | 'Receives')[];
  messages: Message[];
  mapping?: SoftwareMapping;
  /** Subscription.id, where the variable is for one of several sources. */
  subscriptionId?: string;
  /** Who that source is. */
  source?: string;
  /** The path, where the paths of the value have variables of their own. Only in `byPath`. */
  path?: SignalPath;
}

/** "CAN-A at CAN1" */
export const onWords = (path: SignalPath) => `on ${path.bus}${path.portName ? ` at ${path.portName}` : ''}`;

/** "FCC-2", or "FCC-2 from ADC-C" where it has a variable for each source, and "by CAN-A at CAN1" where each path has one. */
export const userOf = (u: Pick<SoftwareUse, 'device' | 'source' | 'path'>) => (u.source === undefined ? u.device : `${u.device} from ${u.source}`) + (u.path ? ` ${onWords(u.path)}` : '');

/** A line for each path where the paths have variables of their own, as the requirements and the exports give them. */
export function softwareByPath(p: Project, signalId: string, uses = softwareFor(p, signalId)): SoftwareUse[] {
  if (!tellsPaths(p)) return uses;
  return uses.flatMap((u) => {
    const { each } = variablesAt(p, u.device, signalId, u.messages.map((m) => m.id));
    return each ? each.map(({ path, mapping }) => ({ ...u, path, mapping })) : [u];
  });
}

/**
 * Whether what a device does with a signal in a message it reads is apart: from another instance of the definition, which
 * it reads or sends as well, or from another source of the signal that has been given a variable of its own.
 */
export const isApart = (p: Project, device: string, messageId: string, signalId: string) => severalSources(p, device).has(messageId)
  || (isShared(p, messageId) && messagesAt(p, device).some((m) => m.id !== messageId && roleOf(p, m.id, device) === 'P' && definitionKey(p, m.id) === definitionKey(p, messageId)))
  || (namedApart(p, device, signalId) && otherSources(p, device, signalId).some((m) => m.id === messageId));

/** Every device that publishes or receives the signal, with its software variable if it has one. */
export function softwareFor(p: Project, signalId: string): SoftwareUse[] {
  const out: SoftwareUse[] = [];
  for (const message of messagesWith(p, signalId)) {
    const add = (device: string, role: SoftwareUse['roles'][number]) => {
      const subscriptionId = role === 'Receives' && isApart(p, device, message.id, signalId) ? subscriptionOf(p, message.id, device) : undefined;
      let use = out.find((u) => u.device === device && u.subscriptionId === subscriptionId);
      if (!use) out.push((use = { device, roles: [], messages: [], mapping: undefined, ...(subscriptionId === undefined ? {} : { subscriptionId, source: sourceOf(p, message.id) ?? (list(publishersOf(p, message)) || 'nobody') }) }));
      use.mapping ??= mappingFor(p, device, signalId, message.id);
      if (!use.roles.includes(role)) use.roles.push(role);
      if (!use.messages.includes(message)) use.messages.push(message);
    };
    publishersOf(p, message).forEach((d) => add(d, 'Publishes'));
    subscribersOf(p, message).forEach((d) => add(d, 'Receives'));
  }
  return out;
}

/** Who handles the signal as this message brings it, or as another instance of its definition does, and has no software variable for it. */
export function withoutVariable(p: Project, messageId: string, signalId: string): SoftwareUse[] {
  const key = definitionKey(p, messageId);
  return softwareByPath(p, signalId).filter((u) => !u.mapping?.variable && u.messages.some((m) => definitionKey(p, m.id) === key) && deviceById(p, u.device));
}

export interface SignalTrace {
  signal: Signal;
  status: SignalStatus;
  messages: Message[];
  implementations: Implementation[];
  software: SoftwareUse[];
  /** The same, with a line for each path that has a variable of its own. */
  byPath: SoftwareUse[];
  problems: string[];
}

/** The variable of the signal where this transmission brings it: of each of its paths, or the one of the value. */
function variableOn(p: Project, device: string, signalId: string, messageId: string, transmission: string): string | undefined {
  const own = tellsPaths(p) ? pathsByMessage(p, device, signalId, messageId).filter((x) => x.transmission === transmission).map((x) => mappingFor(p, x)?.variable).filter(Boolean) : [];
  return own.length ? [...new Set(own)].join(', ') : mappingFor(p, device, signalId, messageId)?.variable;
}

const endpoint = (p: Project, device: string, bus: string, signalId: string, messageId: string, transmission: string, port?: string): Endpoint => ({
  device,
  port: port ?? deviceById(p, device)?.ports.find((port) => port.bus === bus)?.name,
  connector: connectorFor(p, device, bus),
  variable: variableOn(p, device, signalId, messageId, transmission),
});

/** What the trace of every signal needs from the project as a whole. Worked out per signal, it made the catalogue take seconds at a few hundred signals. */
const wholeProject = once((p: Project) => {
  const paths = new Map<string, TimingPath>();
  const key = (realizationId: string, signalId: string) => JSON.stringify([realizationId, signalId]);
  for (const x of pathsOf(p)) {
    const k = key(x.realization.id, x.signal.id);
    // A signal sent in two frames of a realization is shown by the first.
    if (!paths.has(k)) paths.set(k, x);
  }
  // As in the project checks, software is expected of a device once it has started mapping.
  const mapping = new Set(p.devices.filter((d) => coverage(p, d.id).mapped > 0).map((d) => d.id));
  return { mapping, pathOf: (realizationId: string, signalId: string) => paths.get(key(realizationId, signalId)) };
});

export function signalTrace(p: Project, signalId: string): SignalTrace | undefined {
  const signal = signalById(p, signalId);
  if (!signal) return undefined;
  const messages = messagesWith(p, signalId);
  const { mapping, pathOf } = wholeProject(p);
  const implementations: Implementation[] = [];

  for (const message of messages) {
    const sent = sourceOf(p, message.id);
    const source = sent === undefined ? {} : { source: sent };
    for (const realization of realizationsOf(p, message.id, true)) {
      const bus = busByName(p, realization.bus);
      if (!bus) continue;
      const frame = realization.frames.find((f) => frameSignals(p, realization, f).signalIds.includes(signalId));
      const layout = frame?.layout;
      const place = placeOf(layout, signalId);
      const field = place?.field;
      const code = place?.code;
      const here = [frame ? frameName(bus, frame) : '', layout && field ? position(layout, field) : ''].filter(Boolean);
      const channel = carriesChannels(bus) ? channelsOf(p, realization).find((c) => c.signalId === signalId) : undefined;
      const timing = channel ? analogOf(p).find((x) => x.channel === channel && !!x.governing && hasDelay(signal)) : pathOf(realization.id, signalId);
      // Until somebody can send it here, whoever publishes it still has to.
      const senders = realization.example ? [] : sendersOf(p, realization);
      const publishers = (senders.length ? senders : publishersOf(p, message)).map((d) => endpoint(p, d, bus.name, signalId, message.id, realization.id));
      if (channel) {
        const ends = [channel.source, ...channel.receivers].filter((e) => e.kind === 'converter');
        const rates = [channel.source.kind === 'converter' ? channel.source.updateRateHz : undefined, ...channel.receivers.map((r) => (r.kind === 'converter' ? r.sampleRateHz : undefined))].filter((x) => x !== undefined);
        const sentHz = rates.length ? Math.min(...rates) : undefined;
        implementations.push({
          message, ...source, realization, bus, channel, where: `channel ${channel.id}`, bits: ends.length ? Math.min(...ends.map((e) => e.converter?.bits ?? NaN)) || undefined : undefined, sentHz, ...(ends.length ? {} : { continuous: true }),
          rateOk: sentHz !== undefined && signal.rateHz !== undefined && !signal.onChange ? sentHz >= signal.rateHz : undefined,
          publishers,
          receivers: receiversOn(p, message, bus.name).filter((d) => channel.receivers.some((r) => r.device === d)).map((d) => endpoint(p, d, bus.name, signalId, message.id, realization.id)),
          timing,
        });
        continue;
      }
      implementations.push({
        message, ...source, realization, bus, frame, layout, field, code,
        where: here.length ? here.join(', ') : undefined,
        bits: layout && field ? field.len * (layout.unit === 'byte' ? 8 : 1) : undefined,
        sentHz: frame?.rateHz,
        rateOk: frame && signal.rateHz !== undefined && !signal.onChange ? frame.rateHz >= signal.rateHz : undefined,
        publishers,
        receivers: realization.example ? [] : receiversOf(p, realization).map((d) => endpoint(p, d, bus.name, signalId, message.id, realization.id, pathsTo(p, message.id, d).find((x) => x.realization === realization)?.to[0]?.name)),
        timing,
      });
    }
  }

  const status: SignalStatus = signal.retiredBy ? 'Retired' : messages.length === 0 ? 'Unused' : 'Current';
  const problems: string[] = [];
  const software = softwareFor(p, signalId);
  const byPath = softwareByPath(p, signalId, software);
  if (status === 'Current') {
    const real = implementations.filter((i) => !i.realization.example);
    if (real.length === 0) problems.push('Not on any bus yet.');
    for (const i of real) {
      const from = publishedBy(p, i.message) ?? i.source;
      const on = `on ${i.bus.name}${from === undefined ? '' : ` from ${from}`}`;
      if (i.timing?.status === 'overloaded') problems.push(`No limit can be put on its delay ${on}.`);
      else if (i.timing?.late) problems.push(`Can arrive ${(-i.timing.knownMarginMs!).toFixed(1)} ms past its ${signal.endToEndMs} ms end-to-end limit ${on}.`);
      if (i.timing && 'periodMs' in i.timing && i.timing.slow) problems.push(`Sent at ${i.sentHz} Hz ${on}, too slow for its specified delay of ${signal.latencyMs} ms, which needs ${rateForDelay(signal.latencyMs!)} or faster.`);
      else if (i.timing && !('periodMs' in i.timing) && i.timing.slow) problems.push(`O${on.slice(1)}: ${i.timing.slow}`);
      if (i.rateOk === false) problems.push(`${i.channel ? 'Converted' : 'Sent'} at ${i.sentHz} Hz ${on}, slower than the ${signal.rateHz} Hz it needs.`);
    }
    for (const u of byPath) if (mapping.has(u.device) && !u.mapping) problems.push(`Not mapped to software in ${userOf(u)}.`);
    for (const m of messages) {
      if (!isShared(p, m.id)) continue;
      const lost = connectionsOf(p, m.id).routes.filter((r) => !r.paths.length).map((r) => r.receiver);
      if (lost.length) problems.push(`Not delivered to ${list(lost)} from ${sourceOf(p, m.id)}.`);
    }
  }
  return { signal, status, messages, implementations, software, byPath, problems };
}

export function catalogueRows(p: Project): CatalogueRow[] {
  return p.signals.map((signal) => {
    const trace = signalTrace(p, signal.id)!;
    const uniq = (xs: string[]) => [...new Set(xs)];
    const real = trace.implementations.filter((i) => !i.realization.example);
    return {
      signal,
      status: trace.status,
      messages: trace.messages,
      usedBy: messageTexts(p, trace.messages),
      subsystems: uniq(trace.messages.map((m) => p.subsystems.find((s) => s.id === m.subsystemId)?.name ?? 'No subsystem')),
      publishers: uniq(trace.messages.flatMap((m) => publishersOf(p, m))),
      receivers: uniq(trace.messages.filter((m) => isShared(p, m.id)).flatMap((m) => subscribersOf(p, m))),
      buses: uniq(real.map((i) => i.bus.name)),
      problems: trace.problems,
      chain: endToEnd(p, trace),
      names: namesOfSignal(p, signal.id),
    };
  });
}

export type SortKey = 'name' | 'id' | 'type' | 'rate' | 'latency' | 'usedBy' | 'buses' | 'problems' | 'chain';
export type GroupKey = 'none' | 'subsystem' | 'publisher' | 'bus' | 'type' | 'status';
export type StatusFilter = 'all' | 'current' | 'problems' | 'incomplete' | 'unused' | 'retired';

export interface View {
  search: string;
  status: StatusFilter;
  group: GroupKey;
  sort: SortKey;
  descending: boolean;
}

export const DEFAULT_VIEW: View = { search: '', status: 'all', group: 'subsystem', sort: 'name', descending: false };

function compare(a: CatalogueRow, b: CatalogueRow, key: SortKey, descending: boolean): number {
  const flip = descending ? -1 : 1;
  switch (key) {
    case 'id': return flip * text(a.signal.id, b.signal.id);
    case 'type': return flip * text(a.signal.type, b.signal.type);
    case 'rate': return number(a.signal.rateHz, b.signal.rateHz, descending);
    case 'latency': return number(a.signal.latencyMs, b.signal.latencyMs, descending);
    case 'usedBy': return flip * text(a.messages.map((m) => m.name).join(), b.messages.map((m) => m.name).join());
    case 'buses': return flip * text(a.buses.join(), b.buses.join());
    case 'problems': return flip * (b.problems.length - a.problems.length);
    case 'chain': return flip * (completeCount(a.chain) - completeCount(b.chain));
    default: return flip * text(a.signal.name, b.signal.name);
  }
}

/** A signal still in use whose chain has a gap. */
export const isIncomplete = (row: CatalogueRow) => row.status !== 'Retired' && !isComplete(row.chain);

/** What a row says of itself. Kept, as every key press asks for that of every row. */
const hayOf = new WeakMap<CatalogueRow, string>();
function hay(row: CatalogueRow): string {
  let text = hayOf.get(row);
  if (text === undefined) {
    // Name, ID, unit, type, description, message, subsystem, device or bus.
    text = [row.signal.name, row.signal.id, row.signal.unit, row.signal.type, row.signal.description ? plainText(row.signal.description) : '', ...row.messages.flatMap((m) => [m.name, m.id]), ...row.subsystems, ...row.publishers, ...row.receivers, ...row.buses]
      .join(' ').toLowerCase();
    hayOf.set(row, text);
  }
  return text;
}
/** The names in software and simulation that hold every word the row itself does not. */
function namesFor(row: CatalogueRow, words: string[]): SoftwareName[] {
  const rest = words.filter((w) => !hay(row).includes(w));
  return rest.length ? row.names.filter((n) => hasWords(n.hay, rest)) : [];
}
/** Why a row is there that does not show what was typed: "variable air_1.cas_kt in FCC-1". */
export function whyFound(row: CatalogueRow, search: string): string | undefined {
  const found = namesFor(row, wordsOf(search));
  return found.length ? found.slice(0, 2).map(nameText).join(', ') + (found.length > 2 ? ` and ${found.length - 2} more` : '') : undefined;
}

export function matches(row: CatalogueRow, view: Pick<View, 'search' | 'status'>): boolean {
  if (view.status === 'current' && row.status !== 'Current') return false;
  if (view.status === 'retired' && row.status !== 'Retired') return false;
  if (view.status === 'unused' && row.status !== 'Unused') return false;
  if (view.status === 'problems' && row.problems.length === 0) return false;
  if (view.status === 'incomplete' && !isIncomplete(row)) return false;
  // Every word must appear somewhere: in what the row says, and the rest together in one name of software or simulation.
  const words = wordsOf(view.search);
  return hasWords(hay(row), words) || namesFor(row, words).length > 0;
}

export type Group = Rows<CatalogueRow>;

const NONE: Record<GroupKey, string> = { none: '', subsystem: 'Not in a message', publisher: 'No publisher', bus: 'Not on a bus', type: '', status: '' };

function groupsOf(row: CatalogueRow, key: GroupKey): string[] {
  const or = (xs: string[]) => (xs.length ? xs : [NONE[key]]);
  switch (key) {
    case 'subsystem': return or(row.subsystems);
    case 'publisher': return or(row.publishers);
    case 'bus': return or(row.buses);
    case 'type': return [row.signal.type];
    case 'status': return [row.status];
    default: return [''];
  }
}

/**
 * Filters, groups and sorts. A signal carried by two subsystems or buses is
 * listed under each. Within every order, a tie falls back to name then ID, and
 * the "nothing" group (not in a message, not on a bus) comes last.
 */
export function arrange(rows: CatalogueRow[], view: View, groupOrder: string[] = []): Group[] {
  return grouped(
    rows.filter((r) => matches(r, view)), (r) => groupsOf(r, view.group),
    (a, b) => compare(a, b, view.sort, view.descending) || text(a.signal.name, b.signal.name) || text(a.signal.id, b.signal.id),
    groupOrder, view.group === 'none' ? undefined : NONE[view.group],
  );
}

/** Order in which groups should appear, following the project rather than the alphabet. */
export function groupOrder(p: Project, key: GroupKey): string[] {
  switch (key) {
    case 'subsystem': return p.subsystems.map((s) => s.name);
    case 'publisher': return p.devices.map((d) => d.id);
    case 'bus': return p.buses.map((b) => b.name);
    case 'status': return ['Current', 'Unused', 'Retired'];
    default: return [];
  }
}

/** "0.25 °C per count, offset −100 °C" */
export function scaling(code: CodeField | undefined, unit: string | undefined): string | undefined {
  if (!code || (code.scale === undefined && code.offset === undefined)) return undefined;
  const u = unit ? ' ' + unit : '';
  const offset = code.offset === undefined ? '' : `, offset ${String(code.offset).replace('-', '−')}${u}`;
  return `${code.scale ?? 1}${u} per count${offset}`;
}

/**
 * The scaling of a signal where it is on a bus, or undefined when the data does
 * not settle it. An entry stores no scale both when it is 1 and when nobody has
 * chosen one, so a missing scale counts as 1 only when nothing else fits: the
 * raw value is a float, the engineering value is itself an integer, or 1 per
 * count holds the signal's range and resolution.
 */
export function scalingOf(s: Signal, { layout, field, code }: Pick<Implementation, 'layout' | 'field' | 'code'>): string | undefined {
  if (!layout || !field || !code) return undefined;
  const set = code.scale !== undefined || code.offset !== undefined;
  const isOne = /^(float|double)$/.test(code.raw) || /^[ui]\d+$/.test(code.value) || assess(s, layout, field, code).status === 'fits';
  return set || isOne ? scaling({ ...code, scale: code.scale ?? 1 }, s.unit) : undefined;
}
