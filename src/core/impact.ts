import { asStored, named, namedDesign, namesAcross, shownKey, stored } from './stored/names';
import { keptDesign } from './stored/records';
import type { Bus, Design, Project } from './model/types';
import { notRead, readChanges } from './readChanges';
import { kindLabel, natureOf, shownId, type ChangedItem, type Nature } from './changes';
import { partsOfVariable, type Change } from './diff';
import { busLoad } from './busLoad';
import { pathsTo, sentBy } from './connections';
import { frameName } from './frames';
import type { InstanceDesign } from './instances/types';
import { once } from './once';
import { carriesChannels, withBusTypes } from './protocols';
import { deviceById, publishersOf, subscribersOf } from './routing';
import { checksum } from './sha256';
import { signalTrace, onWords } from './signalCatalogue';
import { calledWithSource, mappingFor } from './sources';
import { tellsPaths } from './coverage';
import { deviceOf } from './lookup';
import { pathsByMessage } from './bindings/paths';
import { outcomeText } from './timing';

/**
 * Which LRUs a change reaches, worked out from both the committed and the
 * working design, so a route that was removed still shows who used it.
 */

export interface ImpactPath {
  key: string;
  device: string;
  role: 'Publisher' | 'Subscriber';
  signalId: string;
  signalName: string;
  messageId: string;
  messageName: string;
  /** Absent when no bus joins the device to the message. */
  bus?: string;
  realizationId?: string;
  frame?: string;
  /** Where the paths of the value have different ones, each with its path. */
  variable?: string;
  requirement?: string;
  /** Each, where the paths have more than one. */
  requirements?: string[];
  /** A path of several is not mapped. */
  halfMapped?: boolean;
  /** Timing margin at this LRU in words, or its delay when the signal has no end-to-end limit. */
  margin?: string;
  loadText?: string;
}

export interface ImpactRow extends ImpactPath {
  route: 'Added' | 'Removed' | 'Retained';
  before?: ImpactPath;
  after?: ImpactPath;
  /** Kinds of change that reach this path. Empty when it is shown only for completeness. */
  natures: Nature[];
  /** Why the path is listed. */
  why: string;
  /** Set when the data does not say what the effect is. */
  unknown?: string;
  action: 'Update' | 'Read only' | 'Unknown' | 'None';
}

export interface Impact {
  rows: ImpactRow[];
  /** Each LRU once, by the most it has to do. */
  devices: { id: string; action: ImpactRow['action'] }[];
  requirements: string[];
  /** Changes that lead to no signal path, with the reason. */
  untraced: string[];
  /** Revisions that changed and that no LRU has, so that nothing follows from them yet. Only where there are any. */
  unused?: string[];
}

/** A version of the design in the form the other modules read. */
export const versionOf = (p: Project, d: Design): Project => ({ ...p, ...d, samplingMethods: d.samplingMethods, deviceTypes: d.deviceTypes, busTypes: d.busTypes, requirementIds: d.requirementIds, sourceNeeds: d.sourceNeeds, blocks: d.blocks, blockTypes: d.blockTypes, records: d.records } as Project);

/** Load of each bus, by name. One bus carries many paths. Where two share a name the first counts, as in busByName. */
const loadTexts = once((p: Project) => new Map([...p.buses].reverse().map((b) => [b.name, carriesChannels(b) ? 'no bus load' : busLoad(p, b).text])));

/** Each version is looked at with its own bus types, which can differ under one name. */
const pathsOf = (p: Project, signalId: string): ImpactPath[] => withBusTypes(p.busTypes, () => pathsIn(p, signalId));

/** What the variables of the paths by which one transmission brings the signal are called, where they are not all one. */
function variablesOn(p: Project, device: string, signalId: string, messageId: string, transmission: string): Partial<ImpactPath> {
  if (!tellsPaths(p)) return {};
  const paths = pathsByMessage(p, device, signalId, messageId).filter((x) => x.transmission === transmission);
  const all = paths.map((path) => ({ path, mapping: mappingFor(p, path) }));
  const variables = new Set(all.map((x) => x.mapping?.variable || undefined));
  const requirements = [...new Set(all.flatMap((x) => x.mapping?.requirement || []))];
  if (!all.some((x) => x.mapping)) return {};
  return {
    variable: variables.size > 1 ? all.map((x) => `${x.mapping?.variable || 'not mapped'} ${onWords(x.path)}`).join(', ') : [...variables][0],
    requirement: requirements.join(', ') || undefined,
    ...(requirements.length > 1 ? { requirements } : {}),
    ...(variables.size > 1 && variables.has(undefined) ? { halfMapped: true } : {}),
  };
}

function pathsIn(p: Project, signalId: string): ImpactPath[] {
  const trace = signalTrace(p, signalId);
  if (!trace) return [];
  return trace.messages.flatMap((m) => {
    const row = (device: string, role: ImpactPath['role']): ImpactPath[] => {
      const mapping = mappingFor(p, device, signalId, m.id);
      const base = { device, role, signalId, signalName: trace.signal.name, messageId: m.id, messageName: calledWithSource(p, m), variable: mapping?.variable || undefined, requirement: mapping?.requirement || undefined };
      const by = role === 'Publisher' ? sentBy(p, m.id, device) : pathsTo(p, m.id, device).map((x) => x.realization);
      const on = trace.implementations.filter((i) => by.includes(i.realization));
      if (!on.length) return [{ ...base, key: [role, device, signalId, m.id].join('|') }];
      const margin = (i: (typeof on)[number]) => { const r = i.timing?.results.find((x) => x.receiver === device); return r && outcomeText(r); };
      return on.map((i) => ({
        ...base, ...variablesOn(p, device, signalId, m.id, i.realization.id), key: [role, device, signalId, m.id, i.realization.id].join('|'),
        bus: i.bus.name, realizationId: i.realization.id, frame: i.frame ? frameName(i.bus, i.frame) || undefined : undefined,
        margin: role === 'Subscriber' ? margin(i) : undefined, loadText: loadTexts(p).get(i.bus.name),
      }));
    };
    return [...publishersOf(p, m).flatMap((d) => row(d, 'Publisher')), ...subscribersOf(p, m).flatMap((d) => row(d, 'Subscriber'))];
  });
}

/** Whether a bus has the changed bus type. The first types of a project are one change without an ID. */
const hasType = (p: Project, b: Bus, id: string) => (id ? b.protocol === id : !!p.busTypes?.some((t) => t.name === b.protocol));

const needIn = (p: Project, id: string) => p.sourceNeeds?.find((n) => n.id === id);

/** Signals a changed record concerns, in either version. */
function signalsOf(item: ChangedItem, versions: Project[]): string[] {
  const ids = new Set<string>();
  const message = (p: Project, id: string | undefined) => p.messages.find((m) => m.id === id)?.signalIds.forEach((x) => ids.add(x));
  for (const p of versions) {
    switch (item.collection) {
      case 'signals': {
        const s = p.signals.find((x) => x.id === item.id);
        // A signal and the one that replaces it are one change to whoever used the old one.
        for (const id of [s && item.id, s?.retiredBy, s?.replaces]) if (id) ids.add(id);
        p.signals.filter((x) => x.retiredBy === item.id || x.replaces === item.id).forEach((x) => ids.add(x.id));
        break;
      }
      case 'messages': case 'roles': message(p, item.id); break;
      case 'realizations': message(p, p.realizations.find((r) => r.id === item.id)?.messageId); break;
      // The variable of a discrete concerns no signal.
      case 'mappings': { const { signalId } = partsOfVariable(item.id); if (!signalId.startsWith('ICD-DSC-')) ids.add(signalId); break; }
      case 'sourceNeeds': { const n = needIn(p, item.id); if (n) ids.add(n.signalId); break; }
      case 'devices': p.messages.filter((m) => p.roles[m.id]?.[item.id]).forEach((m) => message(p, m.id)); break;
      case 'buses': {
        const bus = p.buses.find((b) => b.id === item.id);
        p.realizations.filter((r) => r.bus === bus?.name && !r.example).forEach((r) => message(p, r.messageId));
        break;
      }
      case 'busTypes': p.realizations.filter((r) => !r.example && p.buses.some((b) => b.name === r.bus && hasType(p, b, item.id))).forEach((r) => message(p, r.messageId)); break;
    }
  }
  return [...ids];
}

/** True when a change bears on this path. */
function touches(c: Change, item: ChangedItem, r: ImpactPath, versions: Project[]): boolean {
  switch (item.collection) {
    case 'signals': return true;
    case 'messages': return r.messageId === item.id;
    case 'roles': return r.messageId === item.id && (c.path.length < 3 || c.path[2] === r.device);
    case 'realizations': return r.realizationId === item.id;
    case 'mappings': {
      const { device, signalId: signal, source, frame, port } = partsOfVariable(item.id);
      if (device !== r.device || signal !== r.signalId) return false;
      // One that says its path counts for that path, and for no other transmission.
      if (frame !== undefined && !versions.some((p) => withBusTypes(p.busTypes, () => pathsByMessage(p, r.device, r.signalId, r.messageId))
        .some((x) => x.transmission === r.realizationId && x.frameId === frame && (x.port ?? '') === (port ?? '')))) return false;
      // One for a source counts for the message that comes from there.
      const from = source === undefined ? [] : versions.flatMap((p) => p.records?.subscriptions.filter((s) => s.id === source).map((s) => s.messageId) ?? []);
      return !from.length || from.includes(r.messageId);
    }
    case 'sourceNeeds': return versions.some((p) => { const n = needIn(p, item.id); return n?.signalId === r.signalId && r.role === 'Subscriber' && deviceOf(p, n.receiver)?.id === r.device; });
    case 'devices': return r.device === item.id;
    case 'buses': return versions.some((p) => p.buses.find((b) => b.id === item.id)?.name === r.bus);
    case 'busTypes': return versions.some((p) => p.buses.some((b) => b.name === r.bus && hasType(p, b, item.id)));
    default: return false;
  }
}

/** True for a definition or an interface of which only revisions changed that no message is of, and no LRU has. */
function hasNoUser(item: ChangedItem, sides: InstanceDesign[]): boolean {
  if (!item.changes.every((c) => c.path[0] === 'definitions' || c.path[0] === 'interfaces')) return false;
  const used = new Set(sides.flatMap((d) => [...d.messages.map((m) => m.definition), ...d.devices.map((x) => x.interfaceRevision)]));
  return item.changes.every(({ path }) => (path[3] === undefined ? sides.flatMap((d) => [...d.definitions, ...d.interfaces]).filter((x) => x.id === path[1]).flatMap((x) => x.revisions.map((r) => r.id)) : [path[3]]).every((r) => !used.has(r)));
}

const RANK = { Update: 0, Unknown: 1, 'Read only': 2, None: 3 } as const;

export const inRank = (rows: ImpactRow[]) => rows.sort((a, b) => RANK[a.action] - RANK[b.action] || a.role.localeCompare(b.role) || a.device.localeCompare(b.device));
/** Each LRU once, by the first of its rows, which has the most to do. */
export function impactDevices(rows: ImpactRow[]): Impact['devices'] {
  const most = new Map<string, ImpactRow['action']>();
  for (const r of rows) if (!most.has(r.device)) most.set(r.device, r.action);
  return [...most].map(([id, action]) => ({ id, action }));
}

export function impactOf(p: Project, changed: ChangedItem[], before: Design = p.committed, after: Design = p): Impact {
  // Both versions in the names of the later one, so that a device with another name is not one gone and one new.
  const [first, last] = [asStored(before), asStored(after)];
  const names = namesAcross(last, first, stored(p));
  const old = versionOf(p, namedDesign(first, names));
  const now = versionOf(p, 'committed' in after ? named(after as Project) : namedDesign(last, names));
  const items = readChanges(p, changed, before, after).map((i) => ({ ...i, id: shownKey(names, i.collection, i.id), changes: i.changes.map((c) => ({ ...c, path: c.path.map((x, n) => (n > 1 ? shownKey(names, 'devices', x) : x)) })) }));
  const versions = [old, now];
  const rows = new Map<string, ImpactRow>();
  const untraced: string[] = [];
  for (const item of items) {
    const signals = signalsOf(item, versions);
    const found = signals.flatMap((id) => {
      const a = new Map(pathsOf(old, id).map((x) => [x.key, x]));
      const b = new Map(pathsOf(now, id).map((x) => [x.key, x]));
      return [...new Set([...a.keys(), ...b.keys()])].map((key) => ({ key, before: a.get(key), after: b.get(key) }));
    });
    if (!found.length) {
      untraced.push(`${item.name}: ${signals.length ? 'no LRU sends it or is a receiver of it' : 'this kind of record is not traced to signals'}, so its effect on LRUs is not known.`);
      continue;
    }
    for (const { key, before: a, after: b } of found) {
      const route = a && b ? 'Retained' : a ? 'Removed' : 'Added';
      const base = (b ?? a)!;
      const mine = item.changes.filter((c) => touches(c, item, base, versions));
      const prior = rows.get(key);
      // A path can get or lose a variable by a change to the record of another, which says that one's path.
      const software: Nature[] = a && b && (a.variable !== b.variable || a.requirement !== b.requirement) ? ['Software'] : [];
      const natures = [...new Set([...(prior?.natures ?? []), ...mine.map(natureOf), ...software])];
      const unknown = !base.bus ? 'No bus joins this LRU to the message, so its route is not known.' : !base.variable ? 'Not mapped to software, so what uses it is not known.' : base.halfMapped ? 'Not mapped to software on every path, so what uses it is not known.' : undefined;
      const documentation = natures.length > 0 && natures.every((n) => n === 'Documentation');
      const work = route !== 'Retained' || (natures.length > 0 && !documentation);
      const why = [
        route === 'Added' ? 'This path is new.' : route === 'Removed' ? 'This path existed and is gone.' : '',
        natures.length ? `${natures.join(', ')} changed.` : '',
        a && b && a.variable !== b.variable ? `Variable was ${a.variable ?? 'not mapped'}.` : '',
        route === 'Retained' && !natures.length ? 'Same signal, but nothing on this path changed.' : '',
        documentation && route === 'Retained' ? 'Documentation only.' : '',
      ].filter(Boolean).join(' ');
      rows.set(key, {
        ...base, route, before: a, after: b, natures, why, unknown,
        action: work ? (unknown ? 'Unknown' : 'Update') : unknown ? 'Unknown' : documentation ? 'Read only' : 'None',
      });
    }
  }
  const list = inRank([...rows.values()]);
  const requirements = [...new Set(list.filter((r) => r.action !== 'None').flatMap((r) => [r.before, r.after].flatMap((x) => x?.requirements ?? x?.requirement ?? [])))];
  const unused: string[] = [];
  // Each by itself: a list of LRUs that another change reaches must not look like all there is to say.
  for (const i of notRead(changed, before, after)) {
    if (hasNoUser(i, [keptDesign(before), keptDesign(after)])) unused.push(`No LRU uses what changed in ${i.name} yet.`);
    else untraced.push(`${i.name}: what changed in it is not traced to signals, so its effect on LRUs is not known.`);
  }
  return { rows: list, devices: impactDevices(list), requirements, untraced, ...(unused.length ? { unused } : {}) };
}

const known = (x: ImpactPath | undefined) => (x ? x.margin ?? 'not known' : 'none');
export const marginChange = (r: ImpactRow) => (r.role === 'Publisher' ? '' : r.before?.margin === r.after?.margin ? r.after?.margin ?? 'not known' : `${known(r.before)} to ${known(r.after)}`);
export const loadChange = (r: ImpactRow) => (r.before?.loadText === r.after?.loadText ? r.after?.loadText ?? '' : `${r.before?.loadText ?? 'none'} to ${r.after?.loadText ?? 'none'}`);

/** The exact content of a project, in short, with the commit it is on. */
export const contentOf = (p: Project) => `${checksum(keptDesign(p)).slice(0, 12)}, ${p.history[0] ? `on ${p.history[0].rev}` : 'nothing committed yet'}`;

/** Why a path is listed, for the screen. That a path came or went is said by the route, so it is not said again as a kind of change. */
export function reasonOf(r: ImpactRow): string {
  const kinds = r.natures.filter((n) => n !== 'Added or removed');
  if (kinds.length === r.natures.length) return r.why;
  return r.why.replace(`${r.natures.join(', ')} changed.`, kinds.length ? `${kinds.join(', ')} changed.` : r.route === 'Retained' ? 'Something on this path was added or removed.' : '').replace(/\s+/g, ' ').trim();
}

/** Plain text for a review record. `candidate` names the exact content reviewed. */
export function impactSummary(p: Project, items: ChangedItem[], impact: Impact, candidate: string): string {
  const row = (r: ImpactRow) =>
    `- ${r.device}${deviceById(p, r.device)?.title ? ` (${deviceById(p, r.device)!.title})` : ''}, ${r.role === 'Publisher' ? 'sender' : 'receiver'} of ${r.signalName} in ${r.messageName}${r.bus ? ` on ${r.bus}${r.frame ? `, ${r.frame}` : ''}` : ''}: ${r.route.toLowerCase()} path. ${r.why}${r.variable ? ` Variable ${r.variable}.` : ''}${r.requirement ? ` Requirement ${r.requirement}.` : ''}${r.unknown ? ` UNKNOWN: ${r.unknown}` : ''}`;
  return [
    `Change impact. Candidate ${candidate}`,
    '',
    'Changes:',
    ...items.map((i) => `- ${i.name} (${shownId(i) || kindLabel(i.collection)}), ${i.replacedBy ? `replaced by ${i.replacedBy}` : i.kind}: ${[...new Set(i.rows.map((r) => r.nature))].join(', ')}`),
    '',
    `LRUs: ${impact.devices.map((d) => `${d.id} (${d.action.toLowerCase()})`).join(', ') || 'none found'}`,
    ...impact.rows.filter((r) => r.action !== 'None').map(row),
    ...impact.untraced.map((u) => `- UNKNOWN: ${u}`),
    ...(impact.unused ?? []).map((u) => `- ${u}`),
    '',
    `Linked requirements: ${impact.requirements.join(', ') || 'none recorded'}`,
  ].join('\n') + '\n';
}
