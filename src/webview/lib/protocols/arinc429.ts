import type { Frame, Layout, LayoutField } from '../../../core/model/types';
import { limitHelp, LOAD, recorded, speedHelp } from './help';
import { kbit, oneRate, orderNotRecorded, parseAddress, parseBitRate, quantity, rateText, take, within } from './read';
import { known, unassessed, type BusView, type CompleteEntry, type FrameId, type Reader, type ScheduleId } from './types';

export const A429_WORD_BYTES = 4;
/** Speeds by name. */
const RATES: Record<string, number> = { high: 100_000, low: 12_500 };
/** Bits 11 to 29 of a discrete word, counted from zero. A number has a sign and 18 data bits in the same place: see bnr.ts. */
export const A429_DATA = { start: 10, bits: 19 };

const octal = (n: number) => n.toString(8).padStart(3, '0');
const notLabel = (text: string) => `${text} is not a label. Labels are octal, from 0 to 377, such as 206.`;

/** An ARINC 429 label as three octal digits. "206" and "0206" are the same label: labels are octal with or without a leading zero. */
export function parseLabel(text: string | undefined): string | undefined {
  const t = text?.trim() ?? '';
  return /^0?[0-7]{1,3}$/.test(t) && parseInt(t, 8) <= 0o377 ? octal(parseInt(t, 8)) : undefined;
}

/**
 * Label and address are one thing, but earlier versions stored them apart and read an address without a leading
 * zero as decimal. What such a frame should send is not guessed: it has no label until someone says which.
 */
function labelOf(f: Frame): FrameId {
  const named = f.label?.trim();
  const id = f.address?.trim();
  if (!named && !id) return {};
  const is = (label: string): FrameId => ({ name: label, text: `0${label}` });
  const label = parseLabel(named);
  if (!id) return label ? is(label) : { doubt: notLabel(named!) };
  const ask = 'Type the right label, in octal, in Frame ID.';
  const called = named ? `This frame is called ${label ? `label ${label}` : named}, but its ID` : 'The ID of this frame';
  const n = parseAddress(id);
  // A single digit up to 7 is the same number in octal and decimal.
  if (n !== undefined && /^[1-9]/.test(id) && n > 7) {
    const meant = parseLabel(id);
    return { doubt: `${called} was saved as the plain number ${id}. ${n <= 0o377 ? `It was read as decimal, which is label ${octal(n)}` : 'It was read as decimal, which is too large for a label'}${meant ? `, but label ${meant} may have been meant` : ''}. ${ask}` };
  }
  if (n === undefined || n > 0o377) return { doubt: `${called} is ${id}, which is not a label from 0 to 377. ${ask}` };
  if (named && label !== octal(n)) return { doubt: `${called} is ${id}, which is label ${octal(n)}. ${ask}` };
  return is(octal(n));
}

/** The label and the address change together, and so do the names auto-assign made from the old label, or the header would still say Label_206. */
function relabel(f: Frame, text: string): Partial<Frame> {
  const label = parseLabel(text);
  const change: Partial<Frame> = { label, address: label && `0${label}` };
  const old = f.label?.trim();
  if (label && old) {
    // The name of one LRU has its end after it: Label_206_ADC_L.
    const end = f.code?.name?.startsWith(`Label_${old}`) ? f.code.name.slice(`Label_${old}`.length) : undefined;
    if (end === '' || end?.startsWith('_')) change.code = { ...f.code!, name: `Label_${label}${end}` };
    if (f.layout) change.layout = { ...f.layout, fields: f.layout.fields.map((x) => (x.tag === 'LBL' && x.detail?.endsWith(`octal ${old}`) ? { ...x, detail: x.detail.slice(0, -old.length) + label } : x)) };
  }
  return change;
}

const COLORS = { label: '#8fd6e8', sdi: '#e8d46a', ssm: '#f28b8b', parity: '#7dd3a8' };

/** The parts of a word that are not data, in bit order. */
const wordFields = (label: string, ssm: string): LayoutField[] => [
  { tag: 'LBL', name: 'Label', start: 0, len: 8, color: COLORS.label, detail: `bits 1–8 · octal ${label}` },
  { tag: 'SDI', name: 'Source / destination', start: 8, len: 2, color: COLORS.sdi, detail: 'bits 9–10 · 00 = all receivers', code: { name: 'sdi', value: 'u8', raw: 'u8' } },
  { tag: 'SSM', name: 'Sign / status matrix', start: 29, len: 2, color: COLORS.ssm, detail: `bits 30–31 · ${ssm}`, code: { name: 'ssm', value: 'u8', raw: 'u8' } },
  { tag: 'PAR', name: 'Parity', start: 31, len: 1, color: COLORS.parity, detail: 'bit 32 · odd' },
];

/** A word with its own fields in place. The status matrix means one thing beside a number and another beside flags. */
const wordLayout = (label: string, numeric: boolean): Layout => ({
  unit: 'bit', total: 32, perRow: 32, major: 8, reversed: true, origin: 1, colLeft: 'bit 32', colRight: 'bit 1',
  tickNote: 'One 32-bit word, thin lines between bits, heavy lines every 8.', fields: wordFields(label, numeric ? '11 = normal operation' : '00 = normal operation'),
});

const isLowSpeed = (bitRate: number) => bitRate < 50_000;

/** "Low", "High, 100 kbit/s", "12.5 kbit/s". Undefined when the name and the number disagree, or the number has lost its unit. */
function parseSpeed(text: string): number | undefined {
  const low = /\blow\b/i.test(text);
  const high = /\bhigh\b/i.test(text);
  if (low && high) return undefined;
  if (!/\d/.test(text)) return low ? RATES.low : high ? RATES.high : undefined;
  const rate = parseBitRate(text);
  if (rate === undefined || rate < 10_000) return undefined;
  return (low || high) && isLowSpeed(rate) !== low ? undefined : rate;
}
const speedReader: Reader<number> = { read: parseSpeed, hint: 'Enter a speed: High, Low, or a rate such as 100 kbit/s.' };

/** Stored at one speed and described as the other, as older versions did with "Low". */
const mislabelled = (bus: BusView) => {
  const named = take(bus, 'Speed', speedReader);
  return named !== undefined && !!bus.bitRate && isLowSpeed(named) !== isLowSpeed(bus.bitRate);
};

const gapReader: Reader<number> = { read: (t) => within(quantity(t, /^bits?(\s+times?)?$/i), (n) => n >= 4), hint: 'Enter the gap in bit times, 4 or more.', usual: 4 };
const gap = (bus: BusView) => take(bus, 'Minimum word gap', gapReader);
/** Bit times of one word with its gap. */
const wordTime = (bus: BusView) => 8 * A429_WORD_BYTES + gap(bus)!;

/** The label, and the source in bits 9 and 10 as the layout records it. Some words use those bits for data. */
function wordId(f: Frame): ScheduleId {
  const { name, doubt } = labelOf(f);
  const at = f.layout?.unit === 'bit' ? f.layout.fields.filter((x) => x.start < 10 && x.start + x.len > 8) : [];
  const sdi = at.find((x) => x.tag === 'SDI');
  const value = sdi && /\b([01]{2})\s*=\s*([^·]+)/.exec(sdi.detail ?? '');
  const note = value ? `SDI ${value[1]}, ${value[2].trim()}` : sdi ? 'SDI, value not recorded' : at.length ? 'Bits 9–10 carry data, no SDI' : undefined;
  return { text: name ?? (f.label?.trim() || f.address?.trim() || undefined), ...(name ? { order: parseInt(name, 8) } : {}), ...(doubt ? { doubt } : {}), ...(value ? { source: value[1] } : {}), ...(note ? { note } : {}) };
}

export const arinc429: CompleteEntry = {
  name: 'ARINC 429',
  screen: 'buses',
  carries: 'frames',
  defaults: {
    prefix: 'A429-', bitRate: 100_000, loadLimitPct: 80, color: '#f2a654', fill: '#3a2f20', rateLabel: 'Speed',
    settings: [
      { label: 'Speed', initial: 'High, 100 kbit/s', reader: speedReader, stored: (bus) => (mislabelled(bus) ? 'This does not match the rate stored for the bus. Type the speed again.' : undefined), help: speedHelp('High speed is 100 kbit/s and low speed is 12.5 kbit/s.') },
      { label: 'Parity', initial: 'Odd', help: recorded('How bit 32 of every word is set, so that a receiver can notice an error.', 'Nothing. It is only recorded. The bit is always counted, and a proposed layout always describes it as odd.') },
      { label: 'Minimum word gap', initial: '4 bit times', reader: gapReader,
        help: {
          text: 'The quiet time between two words, in bit times. The standard asks for at least 4.',
          affects: LOAD,
          changes: 'Load and transmission time. Each word takes 32 bit times and this gap.',
        },
      },
      { label: 'Load limit', initial: '80%', help: limitHelp },
    ],
    alsoKept: [
      { label: 'Transmitter', help: recorded('The one LRU that sends on this link.', 'Nothing. This text is only recorded. The sender that the tool uses comes from Routing and from the ports of the attached LRUs.') },
      { label: 'Receivers', help: recorded('How many LRUs listen, out of the most allowed.', 'Nothing. This text is only recorded and is not counted for you. The attached LRUs are listed below.') },
    ],
  },
  kind: (bus) => (bus.bitRate ? `ARINC 429, ${isLowSpeed(bus.bitRate) ? 'low' : 'high'} speed` : 'ARINC 429'),
  conflict: (bus) => (mislabelled(bus) ? `Speed of ${bus.name} does not match its stored rate` : undefined),
  address: {
    noun: 'label', title: 'Label', placeholder: '206', isName: true,
    problem: (_bus, text) => (parseLabel(text) ? undefined : notLabel(text.trim())),
    of: labelOf,
    change: relabel,
    clash: (a, b) => parseLabel(a) !== undefined && parseLabel(a) === parseLabel(b),
    normal: parseLabel,
  },
  payload: {
    limit: () => known({ bytes: A429_WORD_BYTES, why: 'one ARINC 429 word' }),
    fixed: { bytes: A429_WORD_BYTES, what: 'an ARINC 429 word', text: '32-bit word' },
  },
  wire: (bus) => (gap(bus) === undefined ? unassessed(`Minimum word gap of ${bus.name} cannot be read.`) : known(oneRate(bus, 'Word and gap', wordTime(bus)))),
  load: undefined,
  loadText: {
    row: (frames) => `${frames.length} ${frames.length === 1 ? 'word' : 'words'}, 32 bits each`,
    total: (bus, l) => `${l.framesPerSecond} words/s × ${wordTime(bus)} bit times of ${kbit(bus.bitRate!)} kbit/s`,
    counts: 'word',
  },
  delay: orderNotRecorded('ARINC 429 has no priority. One LRU sends every word on the bus, in the order of its own schedule, which is not recorded here.'),
  assumption: (bus) => `Assumes the minimum gap of ${gap(bus)} bit times between words.`,
  singleTransmitter: true,
  schedule: {
    title: 'Word schedule', unit: 'word', idTitle: 'Label (octal)', ids: 'label', add: 'Add ARINC 429 word', idOf: wordId, senderSetting: 'Transmitter',
    facts: (bus) => {
      const [quiet, parity] = [gap(bus), bus.settings.find(([l]) => l === 'Parity')?.[1].trim()];
      return [
        bus.bitRate ? `${kbit(bus.bitRate)} kbit/s` : 'speed not known', '32 bits/word', quiet === undefined ? 'minimum gap cannot be read' : `${quiet} bit times minimum gap`,
        parity ? `${parity.toLowerCase()} parity` : 'parity not set', bus.loadLimitPct === undefined ? 'no load limit' : `load limit ${bus.loadLimitPct}%`,
      ];
    },
    parts: [
      { name: 'Label', start: 0, len: 8, id: true }, { name: 'Source / destination (SDI)', start: 8, len: 2, stated: 'sdi' }, { name: 'Data', ...A429_DATA, len: A429_DATA.bits, data: true },
      { name: 'Sign / status matrix (SSM)', start: 29, len: 2, stated: 'ssm' }, { name: 'Parity', start: 31, len: 1 },
    ],
  },
  packing: { style: 'words', capacityBits: A429_DATA.bits },
  drawing: {
    layout: (_bytes, more) => wordLayout(parseLabel(more?.address) ?? more?.address ?? '', !!more?.numeric), wholeWords: true,
    convention: (l) => `Bits ${l.origin} to ${l.total - 1 + l.origin} of one word`,
  },
  ports: { namedRates: RATES, rateSetting: (bps) => (isLowSpeed(bps) ? `Low, ${rateText(bps)}` : undefined) },
};
