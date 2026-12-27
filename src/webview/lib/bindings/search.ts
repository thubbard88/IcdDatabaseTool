import type { Project, Signal, SignalBinding, Target } from '../../../core/model/types';
import { hasWords, wordsOf } from '../../../core/catalogue';
import { once } from '../../../core/once';
import type { Target as LinkTarget } from '../../../core/places';
import { lostVariables } from '../../../core/sources';
import { placeOfName, searchNames, whereOf, type SoftwareName } from '../../../core/softwareNames';
import { deviceById } from '../../../core/lookup';
import { bindingsAt, signalBindingsOf } from '../../../core/bindings/bound';
import { SIMULATION } from '../../../core/bindings/columns';
import { allTargets, BUILT_IN_TARGETS, isBuiltIn } from '../../../core/bindings/data';
import { bindingsOfDiscrete, discreteEnds, discreteGone, discreteNames, discreteRows, namesInDesign } from '../../../core/bindings/discretes';
import { spotsOf, type Spot } from '../../../core/bindings/fill';
import { lastName } from '../../../core/bindings/follow';
import { placeOf, placeRecords } from '../../../core/bindings/paths';
import { valueRows, type ValueRow } from '../../../core/bindings/rows';

/**
 * The search over all LRUs on Signal bindings: signal names and IDs, what every target calls a path, and requirement
 * IDs. A hit is a path of one LRU, a value that no frame carries, or a name that is on no path: one that is not assigned
 * or is set aside (core/softwareNames.ts has those of the design).
 */

export interface Found {
  key: string;
  /** What matched, and what that is. */
  text: string;
  what: string;
  /** The signal, or the discrete. */
  signal: Pick<Signal, 'id' | 'name'>;
  /** "FCC-2", or "FCC-2 from ADC-C" where the LRU has the signal from several sources. */
  where: string;
  /** False when Signal bindings has no row for it. It leads to the list of names without a value, where that has it. */
  handled: boolean;
  screen: 'software' | 'signals';
  param: string;
  target?: LinkTarget;
  /** The column of the grid that has what matched. */
  col: string;
}

const [FSW] = BUILT_IN_TARGETS;

/** One path of one value of one LRU, or a value that has none. */
interface Item { row: ValueRow; spot?: Spot }

/** Every path of every LRU. Made only once something is searched for. */
const everyItem = once((p: Project): Item[] => p.devices.flatMap((d) => {
  const spots = spotsOf(p, d.id);
  const carried = new Set(spots.map((x) => JSON.stringify([x.row.signal.id, x.row.role, x.row.from])));
  return [...spots.map((spot): Item => ({ row: spot.row, spot })), ...valueRows(p, d.id).filter((r) => !carried.has(JSON.stringify([r.signal.id, r.role, r.from]))).map((row): Item => ({ row }))];
}));

/** Where a row is, and how it is told from the others of its signal in the LRU. */
function placeOfItem(items: Item[]) {
  const alike = new Map<string, Item[]>();
  for (const x of items) {
    const key = JSON.stringify([x.row.device, x.row.signal.id]);
    const so = alike.get(key);
    if (so) so.push(x); else alike.set(key, [x]);
  }
  return ({ row, spot }: Item) => {
    const same = alike.get(JSON.stringify([row.device, row.signal.id]))!;
    const several = new Set(same.filter((x) => x.row.role === 'Receives').map((x) => x.row.from)).size > 1;
    return {
      where: row.device + (several && row.from !== undefined ? ` from ${row.from}` : '') + (spot?.where ? ` by ${spot.where}` : ''),
      handled: true, screen: 'software' as const, param: `${row.device}~${row.signal.id}`, signal: row.signal,
      ...(same.length > 1 ? { target: { message: spot?.on.messageId ?? row.messages[0].id } } : {}),
    };
  };
}

const WHAT: Record<SoftwareName['kind'], string> = { variable: 'Variable', 'software requirement': 'Requirement', 'simulation signal': 'Simulation signal' };

export function searchAll(p: Project, search: string): Found[] {
  const words = wordsOf(search);
  if (!words.length) return [];
  const whole = search.trim().toLowerCase();
  const items = everyItem(p);
  const at = placeOfItem(items);
  const byPath = new Map(items.flatMap((x) => (x.spot ? [[x.spot.on.key, x] as const] : [])));
  const levels: Found[][] = [[], [], []];
  /** Rows that are listed already, so that the signal's own name does not list them again. */
  const listed = new Set<string>();
  const add = (hit: Found) => {
    const text = hit.text.toLowerCase();
    levels[text === whole ? 0 : text.includes(whole) ? 1 : 2].push(hit);
  };

  for (const n of searchNames(p, search)) {
    // A name whose value is gone is dealt with in the list of the LRU that has it, where that lists it.
    const lost = n.handled ? undefined : n.devices.find((d) => p.devices.some((x) => x.id === d) && lostVariables(p, d).some((x) => x.mapping === n.mapping));
    const place = lost === undefined ? placeOfName(n) : { screen: 'software' as const, param: lost, target: { show: 'lost' as const } };
    // The path of the name, or that it is on none. One name of several LRUs is told by the LRUs.
    const one = n.devices.length === 1 ? placeOf(p, n.mapping) : undefined;
    const item = one?.at === 'path' ? byPath.get(one.path.key) : undefined;
    const off = !n.handled || !one || one.at === 'path' ? '' : one.at === 'gone' ? ', set aside' : ', not assigned';
    add({
      key: JSON.stringify(['name', n.kind, n.text, n.devices[0], n.signal.id, n.mapping.subscriptionId ?? '', n.mapping.frameId ?? '', n.mapping.port ?? '']),
      text: n.text, what: WHAT[n.kind], signal: n.signal, where: whereOf(n) + (item?.spot?.where ? ` by ${item.spot.where}` : '') + off, handled: n.handled,
      ...place, ...(item?.spot?.where ? { target: { message: item.spot.on.messageId } } : {}), col: n.kind === 'simulation signal' ? SIMULATION.key : FSW.key,
    });
    for (const x of items) {
      if (!n.devices.includes(x.row.device) || x.row.signal.id !== n.signal.id) continue;
      if (item ? x === item : n.source === undefined || x.row.messages.some((m) => m.id === n.message)) listed.add(x.row.key);
    }
  }

  const targets = allTargets(p).filter((t) => !isBuiltIn(t.id) && !t.retired);
  if (p.signalBindings?.length) {
    const names = (b: SignalBinding, t: Target) => ([[b.path, `${t.name} name`], ...(b.alternates ?? []).map((x) => [x, `${t.name} earlier name`] as const), [b.requirement, `${t.name} requirement`]] as const);
    const matches = (text: string | undefined, lru: string, from: string, signal: Signal): text is string => {
      const own = `${signal.name}\n${signal.id}\n${lru}\n${from}`.toLowerCase();
      // Words that are all in the signal's name are for its own hit, not for each of its bindings.
      return !!text && hasWords(`${text}\n${own}`.toLowerCase(), words) && !hasWords(own, words);
    };
    for (const item of items) {
      if (!item.spot) continue;
      const { row, spot } = item;
      for (const t of targets) {
        for (const b of bindingsAt(p, t.id, spot.on)) {
          for (const [text, what] of names(b, t)) {
            if (!matches(text, row.device, row.from ?? '', row.signal)) continue;
            add({ key: JSON.stringify([b.id, what, row.key]), text, what, ...at(item), col: t.id });
            listed.add(row.key);
          }
        }
      }
    }
    for (const { record: b, place } of placeRecords(p, signalBindingsOf(p)).off) {
      const t = targets.find((x) => x.id === b.target);
      const signal = p.signals.find((x) => x.id === b.signalId);
      if (!t || !signal) continue;
      const lru = deviceById(p, b.device)?.id ?? lastName(p, b.device) ?? b.device;
      const handled = items.some((x) => x.row.device === lru && x.row.signal.id === signal.id);
      for (const [text, what] of names(b, t)) {
        if (!matches(text, lru, '', signal)) continue;
        add({
          key: JSON.stringify([b.id, what]), text, what, signal, where: `${lru}, ${place.at === 'gone' ? 'set aside' : 'not assigned'}`, handled,
          ...(handled ? { screen: 'software' as const, param: `${lru}~${signal.id}` } : { screen: 'signals' as const, param: signal.id }), col: t.id,
        });
      }
    }
  }

  for (const item of items) {
    const { row } = item;
    if (listed.has(row.key)) continue;
    const { signal } = row;
    if (!hasWords(`${signal.name}\n${signal.id}\n${row.device}\n${row.from ?? ''}`.toLowerCase(), words)) continue;
    // A search for an LRU alone would list everything it has.
    if (!words.some((w) => `${signal.name}\n${signal.id}`.toLowerCase().includes(w))) continue;
    add({ key: JSON.stringify(['signal', row.key]), text: signal.id.toLowerCase().includes(whole) ? signal.id : signal.name, what: 'Signal', ...at(item), col: FSW.key });
  }
  // Discretes, at each end: by the name of a target, or by their own.
  if (p.discreteLinks.length) {
    const shown = allTargets(p).filter((t) => !t.retired);
    const colOf = (t: Target) => (t.id === FSW.id ? FSW.key : t.id === SIMULATION.target ? SIMULATION.key : t.id);
    const whatOf = (t: Target) => (t.id === FSW.id ? WHAT.variable : t.id === SIMULATION.target ? WHAT['simulation signal'] : `${t.name} name`);
    const holds = (text: string | undefined, own: string): text is string =>
      !!text && hasWords(`${text}\n${own}`.toLowerCase(), words) && !hasWords(own.toLowerCase(), words);
    const hit = (lru: string, discrete: { id: string; name: string }, where: string) => ({ signal: discrete, where, handled: true, screen: 'software' as const, param: `${lru}~${discrete.id}` });
    for (const d of p.devices) {
      for (const row of discreteRows(p, d.id)) {
        const own = `${row.discrete.name}\n${row.discrete.id}\n${row.device}\n${row.from ?? ''}`;
        const at = hit(row.device, row.discrete, `${row.device} on ${row.where}`);
        let named = false;
        for (const t of shown) {
          for (const b of bindingsOfDiscrete(p, t.id, row)) {
            for (const [text, what] of [[b.path, whatOf(t)], ...(b.alternates ?? []).map((x) => [x, `${t.name} earlier name`])]) {
              if (!holds(text, own)) continue;
              add({ key: JSON.stringify([b.id, what, row.key]), text, what, ...at, col: colOf(t) });
              named = true;
            }
          }
        }
        if (named || !hasWords(own.toLowerCase(), words) || !words.some((w) => `${row.discrete.name}\n${row.discrete.id}`.toLowerCase().includes(w))) continue;
        add({ key: JSON.stringify(['discrete', row.key]), text: row.discrete.id.toLowerCase().includes(whole) ? row.discrete.id : row.discrete.name, what: 'Discrete', ...at, col: shown[0] ? colOf(shown[0]) : FSW.key });
      }
    }
    for (const b of [...discreteNames(p), ...namesInDesign(p)]) {
      const t = shown.find((x) => x.id === b.target);
      if (!t || !discreteGone(p, b)) continue;
      const discrete = discreteEnds(p).get(b.discreteId!)?.discrete ?? { id: b.discreteId!, name: b.discreteId! };
      const lru = deviceById(p, b.device)?.id ?? lastName(p, b.device) ?? b.device;
      if (!holds(b.path, `${discrete.name}\n${discrete.id}\n${lru}`)) continue;
      add({ key: JSON.stringify([b.id]), text: b.path, what: whatOf(t), ...hit(lru, discrete, `${lru}, set aside`), target: { show: 'aside' }, col: colOf(t) });
    }
  }
  return levels.flat();
}
