import { discreteOf, lruByUid, lrusOf, messagesFor, ratesAt, readersOf, signalOf, uidOf } from '../blocks/binding';
import { blockById, blocksOf } from '../blocks/find';
import { ratesDiffer } from '../blocks/order';
import { typeById, typeOfPort } from '../blocks/types';
import { neededStep, plainNumber } from '../delivered';
import { messagesAt, messagesWith, roleOf } from '../lookup';
import { list, publishersOf } from '../routing';
import { messageText } from '../sources';
import { whyNot } from '../subscribeGuard';
import type { BlockPort, Device, Message, PortBinding, Project, Signal, SoftwareBlock } from '../model/types';
import { addressOf } from '../targets';
import { sameUnit } from '../units';
import { finding, rule } from './rule';
import type { Finding, Unassessed } from './types';

/** The ports of root blocks and the signals of the ICD that they are (section 3 of docs/design/software-blocks.md, #452). */

const LIMITS: Record<string, [number, number]> = Object.fromEntries([8, 16, 32, 64].flatMap((bits) => [
  [`int${bits}`, [-(2 ** (bits - 1)), 2 ** (bits - 1) - 1]],
  [`uint${bits}`, [0, 2 ** bits - 1]],
]));

/** So many signals are named in one sentence. */
const FEW = 20;
const few = (names: string[]): string => list(names.length > FEW ? [...names.slice(0, FEW), `${names.length - FEW} more`] : names);

/** The step between two values of a float just below this size: it holds 24 binary digits. */
const floatStep = (size: number): number => (size > 0 ? 2 ** (Math.ceil(Math.log2(size)) - 24) : 0);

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
  /** The signals that a block of each LRU reads, each with the messages that the ports name. '' where a port names none. */
  const read = new Map<string, Set<string>>();
  const sender = (m: Message) => publishersOf(p, m).join('/');
  /** For each port with a mark for two rates: whether a rate that it was judged against differs, or one is not known. */
  const marks = new Map<string, { item: string; port: string; signal: string; lru: string; needed: boolean }>();
  /** Whether a block reads the port, or its value leaves the program again. */
  const isRead = (block: SoftwareBlock, port: BlockPort) => block.kind !== 'parent' || readersOf(p, port.id).length > 0 || block.ports.some((x) => x.direction === 'out' && x.from === port.id);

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
          } else if (b.signal !== undefined && isRead(block, port)) {
            const key = `${uid} ${b.signal}`;
            read.set(key, (read.get(key) ?? new Set<string>()).add(b.message ?? ''));
          }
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

  const running = new Map<string, string[]>();
  for (const block of blocks) if (block.parent === undefined) for (const uid of new Set(block.lrus)) running.set(uid, [...running.get(uid) ?? [], block.id]);
  // One finding for the LRUs that run the same root blocks, so that a program on redundant LRUs is said once.
  const together = new Map<string, { lru: Device; signals: { name: string; id: string }[] }[]>();
  for (const [uid, roots] of running) {
    const lru = lruByUid(p, uid);
    const signals = lru ? unreadAt(lru, uid) : [];
    if (!signals.length) continue;
    const key = roots.sort().join('/');
    together.set(key, [...together.get(key) ?? [], { lru: lru!, signals }]);
  }
  for (const [key, all] of together) {
    all.sort((a, b) => a.lru.id.localeCompare(b.lru.id));
    const roots = key.split('/');
    const names = roots.map((id) => blockById(p, id)!.name);
    const alike = new Map<string, string[]>();
    for (const { lru, signals } of all) { const what = `${few(signals.map((s) => s.name))}, and no block of ${list(names)} reads ${signals.length === 1 ? 'it' : 'them'}`; alike.set(what, [...alike.get(what) ?? [], lru.id]); }
    const text = [...alike].map(([what, lrus]) => `${list(lrus)} ${lrus.length === 1 ? 'receives' : 'receive'} ${what}.`).join(' ');
    out.findings.push(finding('block-signal', `${key}:unread`, {
      item: list(names), level: 'Warning', text, where: 'blocks', devices: all.map((x) => x.lru.id),
      // By permanent ID: one signal more opens an accepted warning again, and another name does not.
      evidence: all.flatMap(({ lru, signals }) => signals.map((s) => `${uidOf(lru)} ${s.id}`)).sort().join(', '),
      targets: roots.map((id, i) => open(names[i], id)),
    }));
  }
  return out;

  /** What an LRU receives and no block reads. Of a signal that arrives from several LRUs, each that none reads. */
  function unreadAt(lru: Device, uid: string): { name: string; id: string }[] {
    const arriving = new Map<string, Message[]>();
    for (const m of messagesAt(p, lru.id)) {
      if (roleOf(p, m.id, lru.id) === 'S') for (const id of new Set(m.signalIds)) arriving.set(id, [...arriving.get(id) ?? [], m]);
    }
    return [...arriving].flatMap(([id, messages]) => {
      const s = signalOf(p, id);
      const by = read.get(`${uid} ${id}`);
      if (!s || s.retiredBy || by?.has('')) return [];
      if (!by) return [{ name: s.name, id }];
      const heard = new Set(messages.filter((m) => by.has(m.id)).map((m) => sender(m)));
      return messages.filter((m) => !heard.has(sender(m))).map((m) => ({ name: `${s.name} in ${messageText(p, m)}`, id: `${id} ${m.id}` }));
    });
  }

  /* ---------- One binding at one LRU ---------- */

  function judge({ block, port, lru }: At, b: PortBinding): void {
    const item = `${block.name}.${port.name}`;
    const about = `${b.id}:${uidOf(lru)}`;
    const fail = (what: string, text: string, level: 'Error' | 'Warning' = 'Error') => say(`${about}:${what}`, item, text, port.id, [lru.id], level);
    const sends = port.direction === 'out';
    // Of a port that hands a value on, the type is that of the port it comes from.
    const type = typeOfPort(p, port);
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
    const carrying = messagesWith(p, s.id).filter((m) => b.message === undefined || m.id === b.message);
    const messages = messagesFor(p, lru, s.id, port.direction).filter((m) => b.message === undefined || m.id === b.message);
    if (b.message !== undefined && !carrying.length) fail('message', `${item} is bound to ${s.name} in a message that does not carry it or is gone.`);
    else if (!messages.length) {
      const why = !sends && carrying.length ? whyNot(p, carrying[0].id, lru.id) : undefined;
      fail('receives', `${item} is bound to ${s.name}, which ${lru.id} does not ${sends ? 'send' : 'receive'}.${why ? ` ${why}` : ''}`);
    }
    const from = new Set(messages.map(sender));
    if (!sends && from.size > 1) {
      fail('source', `${item} is bound to ${s.name}, which ${lru.id} receives from ${list([...new Set(messages.flatMap((m) => publishersOf(p, m)))])}. Nothing says which of them it reads. Choose the message.`, 'Warning');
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
    if (s.type === 'float') { if (kind !== 'float' && kind !== 'double') fail('type', `${item} is not a float or double, and signal ${s.name} is a float. Nothing is converted.`); else if (kind === 'float') step(s, fail, item); return; }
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

  /** A latitude in a float moves by metres at a time. */
  function step(s: Signal, fail: (what: string, text: string, level?: 'Error' | 'Warning') => void, item: string): void {
    const need = neededStep(s);
    if (need === undefined || s.min === undefined || s.max === undefined) return;
    const size = Math.max(Math.abs(s.min), Math.abs(s.max));
    if (floatStep(size) > need * (1 + 1e-9)) {
      fail('step', `${item} is a float, which has steps of ${plainNumber(floatStep(size), 3)} near ${plainNumber(size)}. Signal ${s.name} needs steps of ${plainNumber(need)}. A double holds them.`, 'Warning');
    }
  }

  function rate(s: Signal, { port, lru }: At, message: string | undefined, fail: (what: string, text: string) => void, item: string): void {
    const { arrives, open: some, read } = ratesAt(p, port.id, lru, s.id, message);
    const marked = !!port.rateChange;
    const rates = read.flatMap((r) => (r.rateHz === undefined ? [] : [r.rateHz]));
    // Each way counts: a second bus is there for the time when the first one is lost.
    const differ = rates.filter((r) => arrives.some((a) => ratesDiffer(r, a)));
    const complete = !some && rates.length === read.length;
    if (marked) {
      // Where a rate is not known, nobody can say that the mark is not needed.
      marks.set(port.id, { item, port: port.id, signal: s.name, lru: lru.id, needed: differ.length > 0 || !complete || !!marks.get(port.id)?.needed });
      return;
    }
    if (!differ.length) {
      if (complete) return;
      const text = !arrives.length ? `How often ${s.name} arrives at ${lru.id} is not known, so the rate of ${item} is not judged.`
        : some ? `How often ${s.name} arrives at ${lru.id} is not known for each way, so the rate of ${item} is not judged.`
          : `A block that reads ${item} has no rate, so it is not judged against ${s.name}.`;
      out.unassessed.push({ item, about: `${item}:${uidOf(lru)}:rate`, text, where: 'blocks' });
      return;
    }
    // The faster one first: it reads one value several times. A slower one does not see each value.
    const [slowest, fastest] = [arrives[0], arrives[arrives.length - 1]];
    const worst = Math.max(...differ) > slowest ? Math.max(...differ) : Math.min(...differ);
    const who = read.flatMap((r) => (r.rateHz === worst && r.path ? [r.path] : []));
    const often = slowest === fastest ? `${slowest} Hz` : `${slowest} to ${fastest} Hz`;
    fail('rate', `${item} is read at ${worst} Hz${who.length ? ` by ${list(who)}` : ''}, and ${s.name} arrives at ${lru.id} at ${often}. Mark the port as a rate change if the newest value that arrived will do.`);
  }
};

const blockSignal = rule({
  id: 'block-signal',
  says: 'Each bound port of a root block has the unit of its signal of the ICD, a type that holds it, and its rate or a mark for a rate change',
  applies: ({ p }) => !!p.blocks?.some((b) => b.lrus?.length || b.ports.some((x) => x.icd?.length)),
  check: ({ p }) => { const out = find(p); return { ...out, holds: !out.findings.length && !out.unassessed.length }; },
});

export const blockSignalRules = [blockSignal];
