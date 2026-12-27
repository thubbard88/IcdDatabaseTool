import type { Bus, Project } from '../../../core/model/types';
import { boundsProblems, codeSpan } from '../encoding';
import { addressProblem, frameAddress } from '../frames';
import { overlaps } from '../layout';
import { extendedFrame } from '../../../core/protocols/can';
import { dataBitRate } from '../../../core/protocols/canFd';
import { devicesWith } from '../lookup';
import { list, messageById } from '../routing';
import { sendersOf } from '../connections';
import { dbcPlace, wireBits } from './bits';
import { entriesOf, enumText, framesOn, ident, nodesOn, OWN_ID, safeText } from './names';
import { EXTENDED, LONG_NAME, NOBODY } from './parse';

/** Writes one bus of a project as a DBC file, and says what the file does not hold. */

export interface Left {
  /** What it is about. */
  item: string;
  text: string;
}
export interface Exported {
  text: string;
  messages: number;
  left: Left[];
}

/** What a DBC file has no place for in any case. */
export const NO_PLACE = 'A DBC file has no place for the resolution, rate and delay a signal needs, end-to-end limits, requirements, software variables, jitter, priority or wiring. They are not in it.';

/** The bus kinds a DBC file is about. */
export const isDbcBus = (b: Pick<Bus, 'protocol'>) => b.protocol === 'CAN' || b.protocol === 'CAN FD';

/** Which choice stands for which format is agreed between tools by its place. */
const FORMATS = ['StandardCAN', 'ExtendedCAN', ...Array.from({ length: 12 }, () => 'reserved'), 'StandardCAN_FD', 'ExtendedCAN_FD'];
const MOST = 32;

const quoted = (s: string) => `"${s.replace(/\r\n?/g, '\n').replace(/"/g, '\\"')}"`;

/** `version` says what the file was made from. */
export function exportDbc(p: Project, bus: Bus, version: string): Exported {
  const left: Left[] = [];
  const say = (item: string, text: string) => void left.push({ item, text });
  const nodes = nodesOn(p, bus);
  const lines = { messages: [] as string[], senders: [] as string[], comments: [] as string[], attributes: [] as string[], values: [] as string[], floats: [] as string[] };
  const comment = (item: string, subject: string, text: string | undefined) => {
    if (!text?.trim()) return;
    const safe = safeText(text);
    if (safe !== text) say(item, 'A blank was put after a backslash in its description, or the file could not be read.');
    lines.comments.push(`CM_ ${subject} ${quoted(safe)};`);
  };
  const shorter = (names: string[]) => {
    const taken = new Set(names.filter((n) => n.length <= MOST).map((n) => n.toLowerCase()));
    return new Map(names.map((name) => {
      if (name.length <= MOST) return [name, name];
      let n = 0;
      let short;
      do short = `${name.slice(0, MOST - 1 - String(n).length)}_${n++}`; while (taken.has(short.toLowerCase()));
      taken.add(short.toLowerCase());
      return [name, short];
    }));
  };

  const nodeNames = shorter([...nodes.values()]);
  const nodeOf = (device: string) => nodeNames.get(nodes.get(device)!)!;
  for (const [device, name] of nodes) {
    const d = p.devices.find((x) => x.id === device)!;
    const short = nodeOf(device);
    comment(device, `BU_ ${short}`, d.title);
    if (d.uid) lines.attributes.push(`BA_ "${OWN_ID.node}" BU_ ${short} "${d.uid}";`);
    if (short !== name) lines.attributes.push(`BA_ "${LONG_NAME.node}" BU_ ${short} "${name}";`);
  }

  const seen = new Map<number, string>();
  const frames = framesOn(p, bus.name).flatMap((x) => {
    const m = messageById(p, x.r.messageId);
    const item = m ? `${m.name} (${x.f.id})` : x.f.id;
    const bytes = x.f.payloadBytes ?? x.f.code?.bytes;
    const extended = extendedFrame(bus, x.f);
    const out = (why: string) => { say(item, `Not in the file. ${why}`); return []; };
    if (!m) return out('Its message is not in the project.');
    const wrong = addressProblem(bus, frameAddress(bus, x.f));
    if (wrong || x.id === undefined || extended === undefined) return out(wrong ?? 'Its frame ID cannot be read.');
    if (bytes === undefined) return out('Its length is not set.');
    const id = extended ? x.id + EXTENDED : x.id;
    if (seen.has(id)) return out(`${seen.get(id)} has the same frame ID.`);
    const [bad] = boundsProblems(bus, x.f);
    if (bad) return out(bad);
    const [pair] = x.f.layout ? overlaps(x.f.layout) : [];
    if (pair) return out(`${pair[0].name} and ${pair[1].name} overlap.`);
    seen.set(id, m.name);
    return [{ ...x, m, item, bytes, id, extended }];
  });
  const frameNames = shorter(frames.map((x) => x.name));

  for (const { r, f, m, name, item, bytes, id, extended } of frames) {
    const short = frameNames.get(name)!;
    const senders = devicesWith(p, m.id, 'P').map((d) => d.id);
    const here = sendersOf(p, r).filter((d) => nodes.has(d));
    for (const d of senders) if (!here.includes(d)) say(item, `${d} publishes it and ${nodes.has(d) ? 'cannot send it' : 'has no port'} on ${bus.name}, so it is not named as a sender.`);
    if (!here.length) say(item, 'The file names no sender.');
    if (here.length > 1) { say(item, `It has ${here.length} publishers. ${here[0]} is named as the sender, and all of them as transmitters.`); lines.senders.push(`BO_TX_BU_ ${id} : ${here.map(nodeOf).join(',')};`); }
    const receivers = devicesWith(p, m.id, 'S').map((d) => d.id).filter((d) => nodes.has(d)).map(nodeOf).join(',') || NOBODY;

    const unsettled: string[] = [];
    const entries = entriesOf(p, f).flatMap((e) => {
      const it = `${e.signal?.name ?? e.field.name} in ${item}`;
      const out = (why: string) => { say(it, `Not in the file. ${why}`); return []; };
      const { code } = e;
      if (!code) return out('Its encoding is not recorded.');
      const { start, width } = codeSpan(f.layout!, e.field, code);
      const bits = wireBits(f.layout!, start, width);
      const place = bits && dbcPlace(bits, f.layout!.byteOrder !== 'big');
      if (!place) { unsettled.push(e.field.name); return []; }
      const raw = /^(?:([ui])(8|16|32|64)|(float|double))$/.exec(code.raw);
      const float = raw?.[3] === 'float' ? 32 : raw?.[3] === 'double' ? 64 : undefined;
      if (!raw || (float ? float !== width : Number(raw[2]) < width)) return out(`Its raw type ${code.raw} does not go with ${width} bits.`);
      if (code.scale === 0) return out('Its scale is zero.');
      return [{ ...e, it, place, width, signed: !!float || raw[1] === 'i', float }];
    });
    if (unsettled.length) say(item, `The byte order of its layout is not recorded, so where the bits of ${list(unsettled)} are is not known. ${unsettled.length === 1 ? 'It is' : 'They are'} not in the file.`);
    const placed = new Set(entries.map((e) => e.signal?.id));
    const has = f.signalIds ?? (r.frames.length === 1 ? m.signalIds : []);
    for (const s of has) if (!placed.has(s) && !entriesOf(p, f).some((e) => e.signal?.id === s)) say(`${p.signals.find((x) => x.id === s)?.name ?? s} in ${item}`, 'Not in the file. It has no place in the frame.');

    const signalNames = shorter(entries.map((e) => e.name));
    lines.messages.push('', `BO_ ${id} ${short}: ${bytes} ${here.length ? nodeOf(here[0]) : NOBODY}`);
    for (const e of entries) {
      const { signal: s, code, place } = e;
      const sig = signalNames.get(e.name)!;
      const numeric = s?.type === 'float' || s?.type === 'uint';
      const [min, max] = numeric && s.min !== undefined && s.max !== undefined ? [s.min, s.max] : [0, 0];
      const at = `${id} ${sig}`;
      lines.messages.push(` SG_ ${sig} : ${place.start}|${e.width}@${place.intel ? 1 : 0}${e.signed ? '-' : '+'} (${code!.scale ?? 1},${code!.offset ?? 0}) [${min}|${max}] ${quoted((s ? s.unit : code!.unit) ?? '')} ${receivers}`);
      comment(e.it, `SG_ ${at}`, s?.description);
      if (s) lines.attributes.push(`BA_ "${OWN_ID.signal}" SG_ ${at} "${s.id}";`);
      if (sig !== e.name) lines.attributes.push(`BA_ "${LONG_NAME.signal}" SG_ ${at} "${e.name}";`);
      if (s?.type === 'enum' && s.enumValues?.length) lines.values.push(`VAL_ ${at} ${s.enumValues.map((v) => `${v.value} ${quoted(enumText(v))}`).join(' ')} ;`);
      if (e.float) lines.floats.push(`SIG_VALTYPE_ ${at} : ${e.float === 32 ? 1 : 2};`);
      if (code!.invalid?.length || code!.reserved?.length) say(e.it, 'The counts that are set as invalid or reserved are not in the file.');
      const reserved = s?.type === 'enum' ? (s.enumValues ?? []).filter((v) => v.reserved).map((v) => v.name) : [];
      if (reserved.length) say(e.it, `The file does not say that ${list(reserved)} ${reserved.length === 1 ? 'is' : 'are'} set aside.`);
    }
    comment(item, `BO_ ${id}`, m.description);
    lines.attributes.push(`BA_ "${OWN_ID.message}" BO_ ${id} "${f.id}";`);
    if (short !== name) lines.attributes.push(`BA_ "${LONG_NAME.message}" BO_ ${id} "${name}";`);
    const ms = Math.round(1000 / f.rateHz);
    if (!(f.rateHz > 0)) say(item, 'It has no rate, so the file has no cycle time for it.');
    else if (ms < 1 || ms > 65535 || Math.abs(1000 / f.rateHz - ms) > 1e-6) say(item, `${f.rateHz} Hz is not a whole number of milliseconds from 1 to 65535, so the file has no cycle time for it.`);
    else lines.attributes.push(`BA_ "GenMsgCycleTime" BO_ ${id} ${ms};`);
    lines.attributes.push(`BA_ "VFrameFormat" BO_ ${id} ${FORMATS.indexOf(`${extended ? 'Extended' : 'Standard'}CAN${bus.protocol === 'CAN FD' ? '_FD' : ''}`)};`);
  }

  const data = bus.protocol === 'CAN FD' ? dataBitRate(bus) : undefined;
  const text = [
    `VERSION ${quoted(version)}`, '', 'NS_ :', '', 'BS_:', '', `BU_: ${[...nodes.keys()].map(nodeOf).join(' ')}`.trimEnd(), ...lines.messages, '', ...lines.senders, ...lines.comments,
    `BA_DEF_ "BusType" STRING ;`, `BA_DEF_ "DBName" STRING ;`, `BA_DEF_ "Baudrate" INT 0 1000000;`, `BA_DEF_ "BaudrateCANFD" INT 0 16000000;`,
    `BA_DEF_ BU_ "${OWN_ID.node}" STRING ;`, `BA_DEF_ BU_ "${LONG_NAME.node}" STRING ;`,
    `BA_DEF_ BO_ "${OWN_ID.message}" STRING ;`, `BA_DEF_ BO_ "${LONG_NAME.message}" STRING ;`, 'BA_DEF_ BO_ "GenMsgCycleTime" INT 0 65535;', `BA_DEF_ BO_ "VFrameFormat" ENUM ${FORMATS.map(quoted).join(',')};`,
    `BA_DEF_ SG_ "${OWN_ID.signal}" STRING ;`, `BA_DEF_ SG_ "${LONG_NAME.signal}" STRING ;`,
    'BA_DEF_DEF_ "BusType" "CAN";', ...['DBName', OWN_ID.node, LONG_NAME.node, OWN_ID.message, LONG_NAME.message, OWN_ID.signal, LONG_NAME.signal].map((x) => `BA_DEF_DEF_ "${x}" "";`),
    'BA_DEF_DEF_ "Baudrate" 0;', 'BA_DEF_DEF_ "BaudrateCANFD" 0;', 'BA_DEF_DEF_ "GenMsgCycleTime" 0;', 'BA_DEF_DEF_ "VFrameFormat" "StandardCAN";',
    `BA_ "BusType" "${bus.protocol}";`, `BA_ "DBName" "${ident(bus.name)}";`, ...(bus.bitRate ? [`BA_ "Baudrate" ${bus.bitRate};`] : []), ...(data ? [`BA_ "BaudrateCANFD" ${data};`] : []),
    ...lines.attributes, ...lines.values, ...lines.floats, '',
  ].join('\n');
  return { text, messages: frames.length, left };
}
