import type { Project, Signal, SoftwareMapping } from '../model/types';
import { publishersOf } from './routing';
import { softwareFor } from './signalCatalogue';

/**
 * Proposes a software variable, software type and simulation signal for every
 * LRU that handles a signal and has none. Existing values are never changed.
 * Names follow the pattern already used in the project: adc_in.cas_kt for a
 * signal received from ADC-1, fcc_out.mode_cmd for one FCC-A publishes.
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
  device: string;
  signalId: string;
  variable: string;
  type: string;
  simulation: string;
}

/** What each LRU of one signal would be given. Fields that already have a value are returned as they are. */
export function suggestFor(p: Project, signalId: string): Suggestion[] {
  const signal = p.signals.find((s) => s.id === signalId);
  if (!signal || signal.retiredBy) return [];
  const uses = softwareFor(p, signalId);
  const slug = signalSlug(signal);
  const publisher = uses.flatMap((u) => u.messages).map((m) => publishersOf(p, m)[0]).find(Boolean);
  // One simulation signal stands in for the signal, so every LRU shares the name already in use.
  const simulation = uses.map((u) => u.mapping?.simulation).find(Boolean) ?? `sim/${snake(publisher ?? 'bus').replace(/_/g, '')}/${slug}`;
  const taken = new Set(p.mappings.map((m) => `${m.device}/${m.variable}`));
  return uses.map((u) => {
    const publishes = u.roles.includes('Publishes');
    let variable = u.mapping?.variable ?? '';
    if (!variable) {
      const base = publishes ? `${family(u.device)}_out.${slug}` : `${family(publisher ?? u.device)}_in.${slug}`;
      variable = base;
      for (let n = 2; taken.has(`${u.device}/${variable}`); n++) variable = `${base}_${n}`;
      taken.add(`${u.device}/${variable}`);
    }
    return { device: u.device, signalId, variable, type: u.mapping?.type || TYPES[signal.type], simulation: u.mapping?.simulation || simulation };
  });
}

/** Number of LRU mappings that lack a variable or a simulation signal, over signals in use. */
export function missingMappings(p: Project): number {
  return p.signals.filter((s) => !s.retiredBy).flatMap((s) => softwareFor(p, s.id)).filter((u) => !u.mapping?.variable || !u.mapping?.simulation).length;
}

/** Fills every blank across the project. Returns the same project when there is nothing to fill. */
export function fillMappings(p: Project, signalIds: string[] = p.signals.map((s) => s.id)): Project {
  let mappings = p.mappings;
  let changed = false;
  for (const id of signalIds) {
    for (const s of suggestFor({ ...p, mappings }, id)) {
      const cur = mappings.find((m) => m.device === s.device && m.signalId === id);
      if (cur?.variable === s.variable && cur.type === s.type && cur.simulation === s.simulation) continue;
      const next: SoftwareMapping = { device: s.device, signalId: id, variable: s.variable, type: s.type, requirement: cur?.requirement ?? '', simulation: s.simulation };
      mappings = cur ? mappings.map((m) => (m === cur ? next : m)) : [...mappings, next];
      changed = true;
    }
  }
  return changed ? { ...p, mappings } : p;
}
