import type { Project, Signal, SoftwareMapping } from '../../core/model/types';
import { withVariables, type VariableWrite } from './softwareCsv';
import { mappingFor } from './sources';
import type { SignalPath } from './bindings/paths';
import { pathOf } from './bindings/data';
import { signalById } from './lookup';
import { list, publishersOf, sourcesOf } from './routing';
import { softwareByPath, type SoftwareUse } from './signalCatalogue';
import { isShared } from './sources';

/**
 * Proposes a software variable, software type and simulation signal for every
 * LRU that handles a signal and has none. Existing values are never changed.
 * Names follow the pattern already used in the project: adc_in.cas_kt for a
 * signal received from ADC-1, fcc_out.mode_cmd for one FCC-A publishes. A name
 * made from the publisher is left blank while a message has several of them. One
 * that stands for several messages names the publisher of each: adc_dcu_in.cas_kt.
 * Where several LRUs send one message, each source has a variable and a
 * simulation signal of its own, with its whole name: adc_l_in.cas_kt.
 */

const snake = (text: string) => text.replace(/°/g, 'deg').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
/** "ADC-1" → "adc", "FCC-A" → "fcc", "DCU" → "dcu": the unit type without its instance. A last letter is one only after a separator. */
const family = (device: string) => snake(device.replace(/[-_ ][A-Za-z]$|[-_ ]?\d+$/, '')) || snake(device);

const TYPES: Record<Signal['type'], string> = { float: 'float32', bool: 'boolean', enum: 'uint8', uint: 'uint16' };

export function signalSlug(s: Signal): string {
  const name = snake(s.name);
  const unit = s.unit ? snake(s.unit) : '';
  return unit && !name.endsWith('_' + unit) ? `${name}_${unit}` : name;
}

export interface Suggestion {
  /** The path, where each has a variable of its own. */
  path?: SignalPath;
  device: string;
  signalId: string;
  variable: string;
  type: string;
  simulation: string;
  /** The source it is for, where the LRU has the signal from several. */
  subscriptionId?: string;
}

/** Every variable of every LRU, so that none is proposed twice. */
const takenIn = (p: Project) => new Set(p.mappings.map((m) => `${m.device}/${m.variable}`));

/** What each LRU of one signal would be given. Fields that already have a value are returned as they are. '' where no name can be proposed. What is proposed is added to `taken`. */
export function suggestFor(p: Project, signalId: string, taken = takenIn(p), uses = softwareByPath(p, signalId)): Suggestion[] {
  const signal = signalById(p, signalId);
  if (!signal || signal.retiredBy) return [];
  const slug = signalSlug(signal);
  const messages = uses.flatMap((u) => u.messages);
  const sources = sourcesOf(p, messages);
  const several = messages.some((m) => publishersOf(p, m).length > 1);
  /** Who this LRU gets it from. With one publisher in all, also for a message that has none yet. */
  const from = (u: SoftwareUse) => {
    if (u.source !== undefined) return snake(u.source);
    const own = sources.length > 1 ? sourcesOf(p, u.messages) : sources;
    return [...new Set((own.length ? own : [u.device]).map(family))].join('_');
  };
  // One simulation signal stands in for the signal, so every LRU shares the name already in use. Each of several LRUs that send one message has a value of its own.
  const oneOfSeveral = (u: SoftwareUse) => (u.messages.length === 1 && isShared(p, u.messages[0].id) ? u.messages[0].id : undefined);
  const simulations = new Map<string | undefined, string>();
  const simulationOf = (u: SoftwareUse) => {
    const own = oneOfSeveral(u);
    const known = simulations.get(own);
    if (known !== undefined) return known;
    const from = own === undefined ? sources : sourcesOf(p, u.messages);
    const name = uses.filter((x) => oneOfSeveral(x) === own).map((x) => x.mapping?.simulation).find(Boolean)
      ?? (several ? '' : `sim/${(from.length ? from : ['bus']).map((d) => snake(d).replace(/_/g, '')).join('_')}/${slug}`);
    simulations.set(own, name);
    return name;
  };
  return uses.map((u) => {
    const publishes = u.roles.includes('Publishes');
    let variable = u.mapping?.variable ?? '';
    if (!variable && (publishes || !several)) {
      const base = publishes ? `${family(u.device)}_out.${slug}` : `${from(u)}_in.${slug}`;
      variable = base;
      for (let n = 2; taken.has(`${u.device}/${variable}`); n++) variable = `${base}_${n}`;
      taken.add(`${u.device}/${variable}`);
    }
    return { device: u.device, signalId, variable, type: u.mapping?.type || (variable ? TYPES[signal.type] : ''), simulation: u.mapping?.simulation || simulationOf(u), ...(u.subscriptionId === undefined ? {} : { subscriptionId: u.subscriptionId }), ...(u.path ? { path: u.path } : {}) };
  });
}

/** Number of LRU mappings that lack a variable or a simulation signal, over signals in use. */
export function missingMappings(p: Project): number {
  return p.signals.filter((s) => !s.retiredBy).flatMap((s) => softwareByPath(p, s.id)).filter((u) => !u.mapping?.variable || !u.mapping?.simulation).length;
}

/** Why some names stay blank after filling: the messages with several publishers that the signals still without one are in. */
export function heldBack(p: Project, signalIds: string[] = p.signals.map((s) => s.id)): string | undefined {
  const names = p.messages.filter((m) => publishersOf(p, m).length > 1
    && m.signalIds.some((id) => signalIds.includes(id) && suggestFor(p, id).some((s) => !s.variable || !s.simulation))).map((m) => m.name);
  if (!names.length) return undefined;
  return `Names made from the publisher are left blank for ${list(names)}, which ${names.length === 1 ? 'has' : 'have'} more than one. Keep exactly one in Routing first.`;
}

/** Fills every blank across the project. Returns the same project when there is nothing to fill. */
export function fillMappings(p: Project, signalIds: string[] = p.signals.map((s) => s.id)): Project {
  // One signal's mappings say nothing about another's, except for the variables that are taken.
  const taken = takenIn(p);
  const filled = new Map<SoftwareMapping, SoftwareMapping>();
  const added: SoftwareMapping[] = [];
  const byPath: VariableWrite[] = [];
  for (const id of new Set(signalIds)) {
    const uses = softwareByPath(p, id);
    for (const [i, s] of suggestFor(p, id, taken, uses).entries()) {
      const cur = uses[i].mapping;
      if (!cur && !s.variable && !s.simulation) continue;
      if (cur?.variable === s.variable && cur.type === s.type && (cur.simulation ?? '') === s.simulation) continue;
      // A variable of one path is written there, and says so.
      const on = uses[i].path;
      if (on) {
        byPath.push({ device: s.device, signalId: id, path: on, had: mappingFor(p, on), change: { variable: s.variable, type: s.type, simulation: s.simulation } });
        continue;
      }
      const source = s.subscriptionId ?? cur?.subscriptionId;
      const next: SoftwareMapping = { device: s.device, signalId: id, variable: s.variable, type: s.type, ...(cur?.unit ? { unit: cur.unit } : {}), requirement: cur?.requirement ?? '', ...(s.simulation ? { simulation: s.simulation } : {}), ...(source === undefined ? {} : { subscriptionId: source }), ...pathOf(cur) };
      if (cur) filled.set(cur, next);
      else added.push(next);
    }
  }
  const next = filled.size || added.length ? { ...p, mappings: [...p.mappings.map((m) => filled.get(m) ?? m), ...added] } : p;
  return byPath.length ? withVariables(next, byPath) : next;
}
