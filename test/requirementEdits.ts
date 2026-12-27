import { byHand } from './present';
import { settled } from '../src/core/stored/names';
import { addBus, removeBus } from '../src/core/busEdit';
import { addDevice } from '../src/core/deviceEdit';
import { remove } from '../src/core/removeRealization';
import { rename } from '../src/core/rename';
import { keepRemoved, nextId, usedIds } from '../src/core/usedIds';
import type { Project, Realization } from '../src/core/model/types';

/** Edits at random of what requirement IDs rest on, the same ones for the same seed. */

/** Mulberry32: small, and the same everywhere. */
export function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Names whose codes are the same, or run together with a neighbour, once they are in an ID. */
const DEVICES = ['FCC-A', 'FCC_A', 'FCC__A', 'CAN-A', 'A-1', '1', 'ADC-2', 'FCC-A-2', 'M0142', 'P0301-F1'];
const BUSES = ['CAN-A', 'CAN_A', 'CAN', 'CAN-A-1', 'FCC-A', 'CAN__A', 'CAN-A-2'];

/** The next ID as it was given out up to version 0.0.22: four digits, one above the highest. */
function counted(p: Project, prefix: string): string {
  const top = [...usedIds(p)].reduce((n, x) => (x.startsWith(prefix) && /^\d+$/.test(x.slice(prefix.length)) ? Math.max(n, Number(x.slice(prefix.length))) : n), 0);
  return prefix + String(top + 1).padStart(4, '0');
}

/** Version 0.0.21 let an LRU and a bus have one name, and projects from then can hold such a pair. Now neither is made with the name of the other. */
const beside = (p: Project, name: string, add: (p: Project) => Project): Project => {
  const other = (x: string) => (x === name ? `${x}~` : x);
  const apart = { ...p, devices: p.devices.map((d) => (d.id === name ? { ...d, id: other(d.id) } : d)), buses: p.buses.map((b) => (b.name === name ? { ...b, name: other(b.name) } : b)) };
  const next = add(apart);
  return settled({ ...next, devices: next.devices.map((d) => p.devices.find((x) => x.uid === d.uid) ?? d), buses: next.buses.map((b) => p.buses.find((x) => x.id === b.id) ?? b) });
};

/** With `old`, new records get the IDs that version 0.0.21 gave them. */
export function edit(p: Project, r: () => number, old = false): Project {
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const shuffled = <T,>(xs: T[]): T[] => xs.map((x) => [r(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  /** Four digits or six, so that both are side by side. */
  const id = (kind: 'signals' | 'messages' | 'realizations', prefix: string) => (old ? counted(p, prefix) : r() < 0.5 && !p[kind].some((x) => /\d{6}/.test(x.id)) ? `${prefix}${100000 + Math.floor(r() * 800000)}` : nextId(p, kind));
  const [m, d, b] = [p.messages.length ? pick(p.messages) : undefined, p.devices.length ? pick(p.devices) : undefined, p.buses.length ? pick(p.buses) : undefined];
  const edits: (() => Project)[] = [
    () => ({ ...byHand(p), messages: shuffled(p.messages), signals: shuffled(p.signals), realizations: shuffled(p.realizations), devices: shuffled(p.devices), buses: shuffled(p.buses) }),
    () => {
      const name = pick(DEVICES);
      return p.devices.some((x) => x.id === name) ? p : beside(p, name, (q) => addDevice(q, name, 'Another'));
    },
    // With everything that names it, as a person has to do first.
    () => (d ? keepRemoved(p, { ...byHand(p), devices: p.devices.filter((x) => x !== d), mappings: p.mappings.filter((x) => x.device !== d.id), roles: Object.fromEntries(Object.entries(p.roles).map(([k, row]) => [k, Object.fromEntries(Object.entries(row).filter(([x]) => x !== d.id))])) }) : p),
    () => { const name = pick(DEVICES); return d && !p.devices.some((x) => x.id === name) ? rename(p, 'devices', d.id, name) : p; },
    () => { const name = pick(BUSES); return b && !p.buses.some((x) => x.name === name) ? rename(p, 'buses', b.name, name) : p; },
    () => { const name = pick(BUSES); return p.buses.some((x) => x.name === name) ? p : beside(p, name, (q) => addBus(q, name, 'CAN')); },
    () => (b ? removeBus(p, b.name) : p),
    () => ({ ...byHand(p), messages: [...p.messages, { id: id('messages', 'ICD-MSG-'), name: `Message ${p.messages.length}`, subsystemId: 'air', requirements: [], signalIds: shuffled(p.signals).slice(0, 3).map((s) => s.id) }] }),
    () => {
      if (!m) return p;
      const { [m.id]: _row, ...roles } = p.roles;
      return keepRemoved(p, { ...byHand(p), messages: p.messages.filter((x) => x !== m), realizations: p.realizations.filter((x) => x.messageId !== m.id), roles });
    },
    () => ({ ...byHand(p), messages: p.messages.map((x) => (x === m ? { ...x, name: `${x.name}'` } : x)) }),
    () => { const s = pick(p.signals); return { ...byHand(p), messages: p.messages.map((x) => (x !== m ? x : { ...x, signalIds: x.signalIds.includes(s.id) ? x.signalIds.filter((y) => y !== s.id) : [...x.signalIds, s.id] })) }; },
    () => ({ ...p, signals: [{ id: id('signals', 'ICD-SIG-'), name: `[S${p.signals.length}]`, type: 'float' as const }, ...p.signals] }),
    () => { const s = pick(p.signals); return p.signals.length < 5 ? p : keepRemoved(p, { ...byHand(p), signals: p.signals.filter((x) => x !== s), messages: p.messages.map((x) => ({ ...x, signalIds: x.signalIds.filter((y) => y !== s.id) })) }); },
    () => {
      if (!m || !b) return p;
      const own = id('realizations', 'ICD-PHY-');
      const half = Math.ceil(m.signalIds.length / 2);
      const parts = r() < 0.5 ? [m.signalIds] : [m.signalIds.slice(0, half), m.signalIds.slice(half - 1)];
      const made: Realization = { id: own, messageId: m.id, bus: b.name, title: 'New', frames: parts.map((signalIds, i) => ({ id: `${own}-F${i + 1}`, address: `0x${i + 1}`, rateHz: 50, payloadBytes: 8, signalIds })) };
      return { ...byHand(p), realizations: [made, ...p.realizations] };
    },
    () => (p.realizations.length ? remove(p, pick(p.realizations).id) : p),
    () => { const role = pick(['P', 'S', ''] as const); return m && d ? { ...byHand(p), roles: { ...p.roles, [m.id]: { ...p.roles[m.id], [d.id]: role } } } : p; },
    () => { const s = pick(p.signals); return !d || p.mappings.some((x) => x.device === d.id && x.signalId === s.id) ? p : { ...p, mappings: [...p.mappings, { device: d.id, signalId: s.id, variable: `v${p.mappings.length}`, type: 'float', requirement: '' }] }; },
  ];
  // As the store does after every edit.
  return settled(pick(edits)());
}
