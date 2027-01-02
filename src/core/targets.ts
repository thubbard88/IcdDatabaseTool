import type { BlockPort, Project, SoftwareBlock } from './model/types';
import type { Place, ScreenId } from './places';
import { definitionOf } from './blocks/logic/elements';
import { blockById, linesOf, portById, blockOfPort, blocksOf, type BlockLine } from './blocks/find';
import { frameSignals, layoutSignals } from './frames';
import { busOf, deviceOf, realizationById } from './lookup';
import { once } from './once';
import { recordsOf } from './sharedRecords';
import { busByName, deviceById, messageById, roleOf, signalById } from './routing';

/** Whether the exact record a link names still exists. Any screen can ask before it opens one. */

export interface MissingPart {
  kind: 'message' | 'signal' | 'device' | 'bus' | 'discrete' | 'channel' | 'block' | 'item' | 'realization' | 'frame' | 'field' | 'definition' | 'interface' | 'revision';
  id: string;
  /** A sentence saying what is missing. */
  text: string;
  /** The record itself is gone. Otherwise it exists, but no longer in the place the link describes. */
  deleted: boolean;
  /** It is the record the whole screen is about, so there is nothing for the screen to show. */
  main: boolean;
}

type Kind = MissingPart['kind'];
/** What the item in an address means on each screen. Screens left out do not open a record. */
const PARAM: Partial<Record<ScreenId, Kind[]>> = {
  signals: ['signal'], requirements: ['signal'], timing: ['signal'], messages: ['message'], checks: ['message'], routing: ['message', 'bus', 'device'],
  devices: ['device'], connectors: ['device'], software: ['device'], buses: ['bus'], code: ['bus'], topology: ['bus', 'device', 'message'], discretes: ['bus', 'discrete'], analog: ['bus', 'channel'],
};

function exists(p: Project, kind: Kind, id: string): boolean {
  if (kind === 'message') return !!messageById(p, id);
  if (kind === 'signal') return !!signalById(p, id);
  if (kind === 'device') return !!deviceById(p, id);
  if (kind === 'bus') return !!busByName(p, id);
  if (kind === 'channel') return p.realizations.some((r) => r.channels?.some((c) => c.id === id));
  return p.discreteLinks.some((l) => l.discretes.some((d) => d.id === id));
}

/** What the item of an address of Blocks stands for. `in` is the parent that shows it. Without one, that is the list of root blocks, which also has the blocks whose parent is gone. */
export type BlockItem = { in?: string; block: SoftwareBlock } & (
  | { kind: 'block' }
  | { kind: 'port'; port: BlockPort }
  /** `port` is the one that the line feeds, or that calls. A line into an element of a logic block has none. */
  | { kind: 'line'; line: BlockLine; port?: BlockPort }
  | { kind: 'element' | 'state' | 'transition'; name: string }
);

/** The block and those around it, from the outermost inwards. It stops where a parent is gone, or inside itself. */
export function blockChain(p: Project, id: string | undefined): SoftwareBlock[] {
  const out: SoftwareBlock[] = [];
  for (let at = id === undefined ? undefined : blockById(p, id); at && !out.includes(at); at = at.parent === undefined ? undefined : blockById(p, at.parent)) out.unshift(at);
  return out;
}

/** The lines of each parent by ID, kept, as Checks asks for the address of thousands of them. */
const kept = once((_blocks: SoftwareBlock[]) => new Map<string, Map<string, BlockLine>>());
function lineIn(p: Project, parentId: string, lineId: string): BlockLine | undefined {
  const all = kept(blocksOf(p));
  let lines = all.get(parentId);
  if (!lines) all.set(parentId, (lines = new Map(linesOf(p, parentId).map((x) => [x.id, x]))));
  return lines.get(lineId);
}

/**
 * The blocks that no root block leads to, by ID: the parent is gone, or the block is inside itself. A Git merge can leave both.
 * Of a block further inside one of them only the outer one is here, as it leads to the rest.
 */
export const blocksWithoutRoot = once((blocks: SoftwareBlock[]): SoftwareBlock[] => {
  const seen = new Set<SoftwareBlock>();
  const found = new Set<SoftwareBlock>();
  for (const b of blocks) {
    const way: SoftwareBlock[] = [];
    let at: SoftwareBlock | undefined = b;
    while (at && !seen.has(at)) {
      seen.add(at);
      way.push(at);
      const outer: SoftwareBlock | undefined = at.parent === undefined ? undefined : blockById({ blocks }, at.parent);
      if (at.parent !== undefined && !outer) found.add(at);
      at = outer;
    }
    // Back at a block of this same way: from there on it goes round.
    if (at && way.includes(at)) way.slice(way.indexOf(at)).forEach((x) => found.add(x));
  }
  return blocks.filter((b) => found.has(b));
});

/**
 * A line has the ID of the port that it feeds. So the ID of such a port is the line where `open`, the parent on screen, shows
 * it, and the port elsewhere. Without `open` it is the line.
 */
export function blockItem(p: Project, item: string, open?: string): BlockItem | undefined {
  const block = blockById(p, item);
  // A parent that is gone shows nothing. The list of root blocks does.
  const shownIn = (b: SoftwareBlock) => (b.parent !== undefined && blockById(p, b.parent) ? b.parent : undefined);
  if (block) return { kind: 'block', block, in: shownIn(block) };
  const port = portById(p, item);
  const owner = blockById(p, port ? blockOfPort(item)! : /^(ICD-BLK-\d+)-/.exec(item)?.[1] ?? '');
  if (!owner) return undefined;
  const within = open === undefined ? [owner.parent, owner.id] : [open];
  for (const at of within) {
    const line = at === undefined ? undefined : lineIn(p, at, item);
    if (line) return { kind: 'line', block: owner, port, line, in: at };
  }
  if (port) return { kind: 'port', block: owner, port, in: shownIn(owner) };
  const inside = { block: owner, in: owner.id };
  const element = owner.logic?.elements.find((x) => x.id === item);
  if (element) return { ...inside, kind: 'element', name: element.name ?? definitionOf(element)?.name ?? `${element.kind} element` };
  const state = owner.chart?.states.find((x) => x.id === item);
  if (state) return { ...inside, kind: 'state', name: state.name };
  const move = owner.chart?.transitions.find((x) => x.id === item);
  const named = (id: string) => owner.chart!.states.find((x) => x.id === id)?.name ?? 'a state that is gone';
  return move ? { ...inside, kind: 'transition', name: `transition from ${named(move.from)} to ${named(move.to)}` } : undefined;
}

/**
 * What the screen Blocks shows for an address. On the list of root blocks a port of a root is the port, also when a line
 * inside that root feeds it: to select it there must not open the root. A link to such a line names the root as `block`.
 */
export function shownItem(p: Project, item: string, block?: string): BlockItem | undefined {
  const port = block === undefined ? portById(p, item) : undefined;
  const owner = port && blockById(p, blockOfPort(item)!);
  return port && owner && owner.parent === undefined ? { kind: 'port', block: owner, port } : blockItem(p, item, block);
}

/** The parts of a link that lead nowhere, outermost first. Empty when all of it still resolves. */
export function missingParts(p: Project, { screen, param, target: t = {} }: Place): MissingPart[] {
  const out: MissingPart[] = [];
  const gone = (kind: Kind, id: string, main = false) => void out.push({ kind, id, main, deleted: true, text: `${kind[0].toUpperCase()}${kind.slice(1)} ${id} is not in the project any more.` });
  const moved = (kind: Kind, id: string, text: string) => void out.push({ kind, id, main: false, deleted: false, text });

  const kinds = PARAM[screen];
  if (param && kinds && !kinds.some((k) => exists(p, k, param))) gone(kinds.length === 1 ? kinds[0] : 'item', param, true);

  const realization = t.realization === undefined ? undefined : realizationById(p, t.realization);
  if (t.realization && !realization) gone('realization', t.realization);
  const about = kinds?.[0] === 'message' && param ? messageById(p, param) : undefined;
  if (realization && about && realization.messageId !== about.id) moved('realization', realization.id, `${realization.id} no longer belongs to ${about.name}.`);

  if (screen === 'blocks') {
    if (t.block && !blockById(p, t.block)) gone('block', t.block, true);
    if (t.item && !blockItem(p, t.item)) gone('item', t.item);
  }

  if (t.message && !messageById(p, t.message)) gone('message', t.message);
  else if (t.message && realization && realization.messageId !== t.message) moved('realization', realization.id, `${realization.id} no longer belongs to ${messageById(p, t.message)!.name}.`);
  // Inside a realization that has gone, everything has: naming it once is enough.
  const within = t.realization ? (realization ? [realization] : []) : p.realizations;
  const home = t.frame ? within.find((r) => r.frames.some((f) => f.id === t.frame)) : undefined;
  const frame = home?.frames.find((f) => f.id === t.frame);
  if (t.frame && !frame && within.length) gone('frame', t.frame);
  if (t.channel && !exists(p, 'channel', t.channel)) gone('channel', t.channel);
  if (t.field && frame && !frame.layout?.fields.some((f) => f.tag === t.field)) gone('field', t.field);

  if (t.signal) {
    const signal = signalById(p, t.signal);
    if (!signal) {
      if (!out.some((x) => x.id === t.signal)) gone('signal', t.signal);
    } else if (home && frame) {
      const carried = frameSignals(p, home, frame);
      if (!carried.ambiguous && ![...carried.signalIds, ...layoutSignals(frame.layout)].includes(signal.id)) moved('signal', signal.id, `Frame ${frame.id} no longer carries ${signal.name}.`);
    }
  }

  if (t.device && !deviceOf(p, t.device)) gone('device', t.device);
  if (t.bus && !busOf(p, t.bus)) gone('bus', t.bus);

  if (t.definition || t.interface || t.revision) {
    const records = recordsOf(p);
    const owners = [...(records?.definitions.filter((x) => x.id === t.definition) ?? []), ...(records?.interfaces.filter((x) => x.id === t.interface) ?? [])];
    if (t.definition && !owners.some((x) => x.id === t.definition)) gone('definition', t.definition, true);
    if (t.interface && !owners.some((x) => x.id === t.interface)) gone('interface', t.interface, true);
    if (t.revision && owners.length && !owners.some((x) => x.revisions.some((r) => r.id === t.revision))) gone('revision', t.revision);
  }

  const message = about ?? messageById(p, (realization ?? home)?.messageId ?? t.message ?? '');
  for (const [id, role, verb] of [[t.publisher, 'P', 'no longer sends'], [t.receiver, 'S', 'is no longer a receiver of']] as const) {
    if (!id) continue;
    if (!deviceById(p, id)) gone('device', id);
    else if (message && roleOf(p, message.id, id) !== role) moved('device', id, `${id} ${verb} ${message.name}.`);
  }
  return out;
}

/** The address of a record known only by its ID, or by a device ID with more after it ("FCC-A J1"). Empty when it has no page of its own. */
export function addressOf(p: Project, where: ScreenId, item: string): Pick<Place, 'param' | 'target'> {
  if (where === 'messages' || where === 'devices') {
    const [key, all] = where === 'messages' ? ['definition' as const, recordsOf(p)?.definitions] : ['interface' as const, recordsOf(p)?.interfaces];
    const owner = all?.find((x) => x.id === item || x.revisions.some((r) => r.id === item));
    if (owner) return { target: { [key]: owner.id, ...(owner.id === item ? {} : { revision: item }) } };
  }
  if (where === 'blocks') {
    const found = blockItem(p, item);
    // After a Git merge the block around it can be gone. Then there is nothing to open around it.
    return found ? { target: { ...(found.in === undefined || !blockById(p, found.in) ? {} : { block: found.in }), item } } : {};
  }
  if (where === 'signals') return signalById(p, item) ? { param: item } : {};
  if (where === 'messages') {
    if (messageById(p, item)) return { param: item };
    const r = p.realizations.find((x) => x.id === item || x.frames.some((f) => f.id === item));
    return r ? { param: r.messageId, target: { realization: r.id, ...(r.id === item ? {} : { frame: item }) } } : {};
  }
  if (where === 'analog') {
    const r = p.realizations.find((x) => x.channels?.some((c) => c.id === item));
    return r ? { param: r.bus, target: { realization: r.id, channel: item } } : {};
  }
  if (where === 'buses') {
    const bus = busByName(p, item) ?? p.buses.find((b) => b.id === item);
    return bus ? { param: bus.name } : {};
  }
  if (where === 'devices' || where === 'connectors') {
    const [d] = p.devices.filter((x) => item === x.id || item.startsWith(x.id + ' ')).sort((a, b) => b.id.length - a.id.length);
    return d ? { param: d.id } : {};
  }
  return {};
}
