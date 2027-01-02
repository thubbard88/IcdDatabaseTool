import { discreteOf, lruByUid, lrusOf, messagesFor, ratesAt, signalOf, uidOf } from '../blocks/binding';
import { blockById, blocksOf } from '../blocks/find';
import { ratesDiffer } from '../blocks/order';
import { typeById } from '../blocks/types';
import { subscribersOf, list } from '../routing';
import { whyNot } from '../subscribeGuard';
import type { BlockPort, Device, PortBinding, Project, Signal, SoftwareBlock } from '../model/types';
import { addressOf } from '../targets';
import { sameUnit } from '../units';
import { finding, rule } from './rule';
import type { Finding, Unassessed } from './types';

/** The ports of root blocks and the signals of the ICD that they are (section 3 of docs/design/software-blocks.md, #452). */

const LIMITS: Record<string, [number, number]> = Object.fromEntries([8, 16, 32, 64].flatMap((bits) => [
  [`int${bits}`, [-(2 ** (bits - 1)), 2 ** (bits - 1) - 1]],
  [`uint${bits}`, [0, 2 ** bits - 1]],
]));

interface Said { findings: Finding[]; unassessed: Unassessed[] }
interface At { block: SoftwareBlock; port: BlockPort; lru: Device }

const find = (p: Project): Said => {
  const out: Said = { findings: [], unassessed: [] };
  const open = (label: string, at: string) => ({ label, action: 'Open' as const, screen: 'blocks' as const, ...addressOf(p, 'blocks', at) });
  const say = (about: string, item: string, text: string, at: string, devices: string[], level: 'Error' | 'Warning' = 'Error') => {
    out.findings.push(finding('block-signal', about, { item, level, text, where: 'blocks', devices, targets: [open(item, at)] }));
  };
  const blocks = blocksOf(p).filter((b) => blockById(p, b.id) === b);
  const lruName = (uid: string) => lruByUid(p, uid)?.id ?? 'an LRU that is gone';
  /** Who writes each signal or discrete of each LRU. */
  const writers = new Map<string, string[]>();
  /** Signals that a port of each LRU reads. */
  const read = new Set<string>();
  /** For each port with a mark for two rates: whether a rate that it was judged against differs. */
  const marks = new Map<string, { item: string; port: string; signal: string; lru: string; needed: boolean }>();

  for (const block of blocks) {
    const root = block.parent === undefined;
    const name = block.name;
    if (!root && block.lrus?.length) say(`${block.id}:lrus`, name, `Block ${name} is inside another block, and names LRUs. Only a root block does.`, block.id, []);
    for (const uid of root ? block.lrus ?? [] : []) {
      if (!lruByUid(p, uid)) say(`${block.id}:${uid}:gone`, name, `Block ${name} runs on an LRU that is gone.`, block.id, []);
    }
    for (const port of block.ports) {
      if (!port.icd?.length) continue;
      const item = `${name}.${port.name}`;
      if (!root) { say(`${port.id}:inside`, item, `${item} is bound to the ICD, and block ${name} is inside another block. Only a port of a root block is.`, port.id, []); continue; }
      if (port.call || port.calls !== undefined) { say(`${port.id}:call`, item, `${item} is a call port and is bound to the ICD. A call has no signal.`, port.id, []); continue; }
      if (!block.lrus?.length) { say(`${port.id}:no-lru`, item, `${item} is bound to the ICD, and block ${name} runs on no LRU.`, port.id, []); continue; }
      const seen = new Set<string>();
      for (const b of [...port.icd].sort((x, y) => (x.id < y.id ? -1 : 1))) {
        if (b.lru !== undefined && !block.lrus.includes(b.lru)) { say(`${b.id}:lru`, item, `${item} is bound for ${lruName(b.lru)}, which does not run block ${name}.`, port.id, []); continue; }
        if ((b.signal === undefined) === (b.discrete === undefined)) { say(`${b.id}:what`, item, `A binding of ${item} names ${b.signal === undefined ? 'neither a signal nor a discrete' : 'both a signal and a discrete'}.`, port.id, []); continue; }
        for (const uid of lrusOf(block, b)) {
          if (seen.has(uid)) { say(`${port.id}:${uid}:twice`, item, `${item} is bound twice for ${lruName(uid)}.`, port.id, [lruName(uid)]); continue; }
          seen.add(uid);
          const lru = lruByUid(p, uid);
          if (!lru) continue; // Said above, for the block.
          if (port.direction === 'out') {
            const key = `${uid} ${b.signal ?? b.discrete}`;
            writers.set(key, [...writers.get(key) ?? [], `${port.id} ${item}`]);
          } else if (b.signal !== undefined) read.add(`${uid} ${b.signal}`);
          judge({ block, port, lru }, b);
        }
      }
    }
  }

  for (const [key, who] of writers) {
    if (who.length < 2) continue;
    const [uid, id] = key.split(' ');
    const what = signalOf(p, id)?.name ?? discreteOf(p, id)?.discrete.name ?? 'a signal that is gone';
    const ids = who.map((x) => x.slice(0, x.indexOf(' ')));
    const names = who.map((x) => x.slice(x.indexOf(' ') + 1));
    say(`${uid}:${id}:writers`, what, `${list(names)} are all bound to ${what} of ${lruName(uid)}. One port writes a value.`, ids[0], [lruName(uid)]);
  }

  for (const m of marks.values()) {
    if (!m.needed) say(`${m.port}:mark`, m.item, `${m.item} is marked as a rate change, and is read at the rate at which ${m.signal} arrives.`, m.port, [m.lru], 'Warning');
  }

  /* ---------- What is received and read by no block ---------- */

  const running = new Map<string, SoftwareBlock>();
  for (const block of blocks) if (block.parent === undefined) for (const uid of block.lrus ?? []) if (!running.has(uid)) running.set(uid, block);
  for (const [uid, block] of running) {
    const lru = lruByUid(p, uid);
    if (!lru) continue;
    const ids = new Set(p.messages.filter((m) => subscribersOf(p, m).includes(lru.id)).flatMap((m) => m.signalIds));
    for (const id of ids) {
      const s = signalOf(p, id);
      if (!s || s.retiredBy || read.has(`${uid} ${id}`)) continue;
      say(`${uid}:${id}:unread`, `${lru.id} ${s.name}`, `${lru.id} receives ${s.name}, and no block of its software reads it.`, block.id, [lru.id], 'Warning');
    }
  }
  return out;

  /* ---------- One binding at one LRU ---------- */

  function judge({ block, port, lru }: At, b: PortBinding): void {
    const item = `${block.name}.${port.name}`;
    const about = `${b.id}:${uidOf(lru)}`;
    const fail = (what: string, text: string, level: 'Error' | 'Warning' = 'Error') => say(`${about}:${what}`, item, text, port.id, [lru.id], level);
    const sends = port.direction === 'out';
    const type = port.type;
    // Without a type, or with one that is gone, block-type says it.
    const kind = type && (typeById(p, type.base)?.kind ?? (type.base in LIMITS || ['bool', 'float', 'double'].includes(type.base) ? type.base : undefined));

    if (b.discrete !== undefined) {
      const found = discreteOf(p, b.discrete);
      if (!found) return fail('gone', `${item} is bound to a discrete that is gone.`);
      const here = sends ? found.from : found.to;
      if (here !== lru.id) fail('receives', `${item} is bound to ${found.discrete.name}, which ${lru.id} does not ${sends ? 'set' : 'receive'}.`);
      if (kind && (type!.base !== 'bool' || type!.length !== undefined)) fail('type', `${item} is not a bool, and ${found.discrete.name} is a discrete.`);
      if (type?.unit?.trim()) fail('unit', `${item} is in ${type.unit.trim()}, and the discrete ${found.discrete.name} has no unit.`);
      return;
    }

    const s = signalOf(p, b.signal!);
    if (!s) return fail('gone', `${item} is bound to a signal that is gone.`);
    const carrying = p.messages.filter((m) => m.signalIds.includes(s.id) && (b.message === undefined || m.id === b.message));
    const messages = messagesFor(p, lru, s.id, port.direction).filter((m) => b.message === undefined || m.id === b.message);
    if (b.message !== undefined && !carrying.length) fail('message', `${item} is bound to ${s.name} in a message that does not carry it or is gone.`);
    else if (!messages.length) {
      const why = !sends && carrying.length ? whyNot(p, carrying[0].id, lru.id) : undefined;
      fail('receives', `${item} is bound to ${s.name}, which ${lru.id} does not ${sends ? 'send' : 'receive'}.${why ? ` ${why}` : ''}`);
    }
    if (kind) fits(s, type!, kind, fail, item, sends);
    if (!sends && messages.length) rate(s, { block, port, lru }, b.message, fail, item);
  }

  function fits(s: Signal, type: NonNullable<BlockPort['type']>, kind: string, fail: (what: string, text: string, level?: 'Error' | 'Warning') => void, item: string, sends: boolean): void {
    const [own, its] = [type.unit?.trim() ?? '', s.unit?.trim() ?? ''];
    if (own !== its && !(own && its && sameUnit(own, its))) {
      fail('unit', `${item} is ${own ? `in ${own}` : 'without a unit'}, and signal ${s.name} is ${its ? `in ${its}` : 'without one'}. Nothing is converted.`);
    }
    if (type.length !== undefined) return fail('type', `${item} is an array, and signal ${s.name} is one value.`);
    if (s.type === 'bool') { if (kind !== 'bool') fail('type', `${item} is not a bool, and signal ${s.name} is.`); return; }
    if (s.type === 'float') { if (kind !== 'float' && kind !== 'double') fail('type', `${item} is not a float or double, and signal ${s.name} is a float. Nothing is converted.`); return; }
    if (s.type === 'enum') {
      if (kind !== 'enum') return fail('type', `${item} is not an enumeration, and signal ${s.name} is.`);
      const values = typeById(p, type.base)!.values ?? [];
      const theirs = new Map((s.enumValues ?? []).map((v) => [String(v.value), v]));
      const ours = new Map(values.map((v) => [v.number, v.name]));
      const missing = [...theirs].filter(([n, v]) => !v.reserved && !ours.has(n)).map(([n, v]) => `${v.name} (${n})`);
      const extra = values.filter((v) => !theirs.has(v.number)).map((v) => `${v.name} (${v.number})`);
      if (missing.length) fail('values', `${item}: signal ${s.name} has ${list(missing)}, and the enumeration of the port has no such number.`);
      if (extra.length) fail('extra', `${item}: the enumeration has ${list(extra)}, and signal ${s.name} has no such number.`);
      const names = [...theirs].filter(([n, v]) => !v.reserved && ours.has(n) && ours.get(n) !== v.name).map(([n, v]) => `${ours.get(n)} and ${v.name} (${n})`);
      if (names.length) fail('names', `${item}: values of one number have two names: ${list(names)}.`, 'Warning');
      return;
    }
    // A whole number of the ICD.
    const limits = LIMITS[kind];
    if (!limits) return fail('type', `${item} is not a whole number, and signal ${s.name} is. Nothing is converted.`);
    if (sends && !kind.startsWith('u')) fail('sign', `${item} is ${kind}, and signal ${s.name} cannot be below 0.`);
    const [low, high] = [s.min ?? 0, s.max];
    if (high === undefined) {
      if (kind !== 'uint64') out.unassessed.push({ item, about: `${item}:${s.id}:range`, text: `Whether ${kind} holds signal ${s.name} is not known: it states no largest value.`, where: 'signals', param: s.id });
    } else if (low < limits[0] || high > limits[1]) {
      fail('range', `${item} is ${kind}, which holds ${limits[0]} to ${limits[1]}. Signal ${s.name} goes from ${low} to ${high}.`);
    }
  }

  function rate(s: Signal, { port, lru }: At, message: string | undefined, fail: (what: string, text: string) => void, item: string): void {
    const { arrives, read } = ratesAt(p, port.id, lru, s.id, message);
    const marked = !!port.rateChange;
    const unknown = (text: string) => { if (!marked) out.unassessed.push({ item, about: `${item}:${uidOf(lru)}:rate`, text, where: 'blocks' }); };
    if (arrives === undefined) return unknown(`How often ${s.name} arrives at ${lru.id} is not known, so the rate of ${item} is not judged.`);
    const rates = read.flatMap((r) => (r.rateHz === undefined ? [] : [r.rateHz]));
    const differ = rates.filter((r) => ratesDiffer(r, arrives));
    const complete = rates.length === read.length;
    if (marked) {
      if (differ.length || complete) marks.set(port.id, { item, port: port.id, signal: s.name, lru: lru.id, needed: differ.length > 0 || !!marks.get(port.id)?.needed });
      return;
    }
    if (!differ.length) return complete ? undefined : unknown(`A block that reads ${item} has no rate, so it is not judged against ${s.name}.`);
    // The faster one first: it reads one value several times. A slower one does not see each value.
    const worst = Math.max(...differ) > arrives ? Math.max(...differ) : Math.min(...differ);
    const who = read.flatMap((r) => (r.rateHz === worst && r.path ? [r.path] : []));
    fail('rate', `${item} is read at ${worst} Hz${who.length ? ` by ${list(who)}` : ''}, and ${s.name} arrives at ${lru.id} at ${arrives} Hz. Mark the port as a rate change if the newest value that arrived will do.`);
  }
};

const blockSignal = rule({
  id: 'block-signal',
  says: 'Each bound port of a root block fits its signal of the ICD',
  applies: ({ p }) => !!p.blocks?.some((b) => b.lrus?.length || b.ports.some((x) => x.icd?.length)),
  check: ({ p }) => { const out = find(p); return { ...out, holds: !out.findings.length && !out.unassessed.length }; },
});

export const blockSignalRules = [blockSignal];
