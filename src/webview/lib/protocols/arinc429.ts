import type { Frame, Layout, LayoutField } from '../../model/types';
import { parseBitRate } from '../busEdit';
import { parseAddress, parseLabel } from '../frames';
import { rateText } from '../ports';
import { kbit, setting } from './read';
import { known, type CompleteEntry, type FrameId } from './types';

const WORD_BYTES = 4;
/** 32 bits and the smallest gap of 4 bit times. */
const WORD_TIME_BITS = 36;
/** Bits 11 to 29 of a discrete word. A number has a sign and 18 data bits in the same place: see bnr.ts. */
const DATA_BITS = 19;

const octal = (n: number) => n.toString(8).padStart(3, '0');
const notLabel = (text: string) => `${text} is not a label. Labels are octal, from 0 to 377, such as 206.`;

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
  const ask = 'Type the right label, in octal, in ID on the bus.';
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

const COLORS = { label: '#8fd6e8', sdi: '#e8d46a', ssm: '#f28b8b', parity: '#7dd3a8' };

/** The parts of a word that are not data, in bit order. */
export const wordFields = (label: string, ssm: string): LayoutField[] => [
  { tag: 'LBL', name: 'Label', start: 0, len: 8, color: COLORS.label, detail: `bits 1–8 · octal ${label}` },
  { tag: 'SDI', name: 'Source / destination', start: 8, len: 2, color: COLORS.sdi, detail: 'bits 9–10 · 00 = all receivers', code: { name: 'sdi', value: 'u8', raw: 'u8' } },
  { tag: 'SSM', name: 'Sign / status matrix', start: 29, len: 2, color: COLORS.ssm, detail: `bits 30–31 · ${ssm}`, code: { name: 'ssm', value: 'u8', raw: 'u8' } },
  { tag: 'PAR', name: 'Parity', start: 31, len: 1, color: COLORS.parity, detail: 'bit 32 · odd' },
];

const wordLayout = (address?: string): Layout => ({
  unit: 'bit', total: 32, perRow: 32, major: 8, reversed: true, origin: 1, colLeft: 'bit 32', colRight: 'bit 1',
  tickNote: 'One 32-bit word, thin lines between bits, heavy lines every 8.', fields: wordFields(parseLabel(address) ?? 'not set', 'status of the word'),
});

const low = (bps: number) => bps < 50_000;

export const arinc429: CompleteEntry = {
  name: 'ARINC 429',
  screen: 'buses',
  defaults: {
    prefix: 'A429-', bitRate: 100_000, loadLimitPct: 80, color: '#f2a654', fill: '#3a2f20', rateLabel: 'Speed',
    settings: [
      { label: 'Speed', initial: 'High, 100 kbit/s', problem: (t) => (parseBitRate(t) === undefined ? 'Enter a speed, for example 250 kbit/s.' : undefined) },
      { label: 'Parity', initial: 'Odd' },
      { label: 'Minimum word gap', initial: '4 bit times' },
      { label: 'Load limit', initial: '80%' },
    ],
  },
  kind: (bus) => `ARINC 429, ${/low/i.test(setting(bus, 'Speed')) || (bus.bitRate !== undefined && low(bus.bitRate)) ? 'low' : 'high'} speed`,
  unreadable: () => undefined,
  address: {
    noun: 'label', title: 'Label', placeholder: '206',
    problem: (_bus, text) => (parseLabel(text) ? undefined : notLabel(text.trim())),
    of: labelOf,
    clash: (a, b) => parseLabel(a) !== undefined && parseLabel(a) === parseLabel(b),
    code: (text) => { const l = parseLabel(text); return l === undefined ? undefined : parseInt(l, 8); },
  },
  payload: {
    limit: () => known({ bytes: WORD_BYTES, why: 'one ARINC 429 word' }),
    fixed: { bytes: WORD_BYTES, what: 'an ARINC 429 word' },
    text: () => '32-bit word',
  },
  wire: (bus) => known({ bits: WORD_TIME_BITS, ms: bus.bitRate && (WORD_TIME_BITS / bus.bitRate) * 1000, parts: [{ what: 'Word and gap', bits: WORD_TIME_BITS, bitRate: bus.bitRate }] }),
  load: undefined,
  loadText: {
    row: (frames) => `${frames.length} ${frames.length === 1 ? 'label' : 'labels'}, 32 bits each`,
    total: (bus, l) => `${l.framesPerSecond} words/s × ${WORD_TIME_BITS} bit times of ${kbit(bus.bitRate ?? 0)} kbit/s`,
    counts: 'label',
  },
  delay: { kind: 'unknown', reason: (bus) => `The order in which ${bus.name} sends its frames is not recorded.` },
  assumption: () => known('Assumes the minimum gap of 4 bit times between words.'),
  singleTransmitter: true,
  packing: () => known({ style: 'words', capacityBits: DATA_BITS, payloadFor: (n) => (n <= WORD_BYTES ? WORD_BYTES : undefined) }),
  drawing: { layout: (_bytes, address) => wordLayout(address), convention: (l) => `Bits ${l.origin} to ${l.total - 1 + l.origin} of one word` },
  ports: { namedRates: { high: 100_000, low: 12_500 }, rateSetting: (bps) => (low(bps) ? `Low, ${rateText(bps)}` : undefined) },
};
