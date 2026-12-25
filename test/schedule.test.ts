import { describe, expect, it } from 'vitest';
import { addedWord, addWord, wordProblems } from '../src/webview/lib/addWord';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader } from '../src/webview/lib/codegen';
import { acceptWarning } from '../src/webview/lib/dispositions';
import { busLoad } from '../src/webview/lib/busLoad';
import { attachDevice } from '../src/webview/lib/busEdit';
import { arinc429 } from '../src/webview/lib/protocols/arinc429';
import { registerProtocol, scheduleRule, valueOf } from '../src/webview/lib/protocols';
import { scheduleOf } from '../src/webview/lib/schedule';
import { sampleProject } from '../src/webview/model/sample';
import type { Bus, Frame, Project } from '../src/webview/model/types';

const AIR = 'ICD-MSG-0142';
const TX = 'A429-TX3';
const bus = (p: Project): Bus => p.buses.find((b) => b.name === TX)!;
const list = (p: Project) => scheduleOf(p, bus(p))!;
const onTx = (p: Project, change: (frames: Frame[]) => Frame[]): Project => ({ ...p, realizations: p.realizations.map((r) => (r.id === 'ICD-PHY-0302' ? { ...r, frames: change(r.frames) } : r)) });
const setting = (p: Project, label: string, text: string): Project => ({ ...p, buses: p.buses.map((b) => (b.name === TX ? { ...b, settings: b.settings.map(([l, v]): [string, string] => [l, l === label ? text : v]) } : b)) });
const labelled = (p: Project, ...labels: string[]) => onTx(p, (fs) => labels.map((label, i) => ({ ...fs[i % fs.length], id: `ICD-PHY-0302-F${i + 1}`, label, address: undefined, layout: undefined, signalIds: fs[i % fs.length].signalIds })));
const publishes = (p: Project, ...by: string[]): Project => ({ ...p, roles: { ...p.roles, [AIR]: { EICAS: 'S', ...Object.fromEntries(by.map((d) => [d, 'P' as const])) } } });

describe('the words of an ARINC 429 bus', () => {
  it('are one row each, by the octal value of the label, with rate and load', () => {
    const p = sampleProject();
    const s = list(p);
    expect(s.rows.map((r) => [r.id.text, r.signals.map((id) => p.signals.find((x) => x.id === id)!.name), r.rateHz, r.pct!.toFixed(2)])).toEqual([
      ['203', ['[Baro Altitude]'], 50, '1.80'], ['205', ['[Mach]'], 25, '0.90'], ['206', ['[Calibrated Airspeed]'], 50, '1.80'], ['213', ['[Static Air Temp]'], 5, '0.18'],
    ]);
    expect([s.senders, s.receivers, s.problems, s.ids, s.doubtful]).toEqual([['ADC-1'], ['EICAS'], [], 4, 0]);
    expect(s.rows[2].id.note).toBe('SDI 01, ADC-1');
    expect(busLoad(p, bus(p)).pct).toBeCloseTo(4.68, 10);
    expect(s.perSecond).toBe(130);
  });

  it('keep leading zeros, and a label that is not one is flagged and not read as decimal', () => {
    const s = list(labelled(sampleProject(), '0206', '007', '208', '400', '10'));
    expect(s.rows.map((r) => r.id.text)).toEqual(['007', '010', '206', '208', '400']);
    expect(s.rows.map((r) => !!r.id.doubt)).toEqual([false, false, false, true, true]);
    expect(s.rows[3].id.doubt).toBe('208 is not a label. Labels are octal, from 0 to 377, such as 206.');
    expect([s.ids, s.doubtful]).toEqual([3, 2]);
  });

  it('stay apart when they have one label, and a source in bits 9 and 10 tells them apart', () => {
    const p = sampleProject();
    const twin = (detail = 'bits 9–10') => list(onTx(p, (fs) => [fs[0], { ...fs[0], id: 'X-F9', layout: { ...fs[0].layout!, fields: fs[0].layout!.fields.map((x) => (x.tag === 'SDI' ? { ...x, detail } : x)) } }]));
    const other = twin('bits 9–10 · 10 = ADC-2');
    expect(other.rows.map((r) => [r.id.text, r.id.note, r.twins])).toEqual([['206', 'SDI 01, ADC-1', 0], ['206', 'SDI 10, ADC-2', 0]]);
    expect(other.ids).toBe(1);
    expect(twin('bits 9–10 · 01 = ADC-1').rows.map((r) => r.twins)).toEqual([1, 1]);
    expect(twin().rows.map((r) => r.id.note)).toContain('SDI, value not recorded');
    const data = list(onTx(p, (fs) => [{ ...fs[0], layout: { ...fs[0].layout!, fields: fs[0].layout!.fields.filter((x) => x.tag !== 'SDI').map((x) => (x.tag === 'CAS' ? { ...x, start: 8, len: 20 } : x)) } }]));
    expect(data.rows[0].id.note).toBe('Bits 9–10 carry data, no SDI');
  });

  it('are two words to Checks when their SDI differs, and else it says what is missing (#277)', () => {
    const p = sampleProject();
    type Word = (f: Frame) => Frame;
    const sdi = (detail: string): Word => (f) => ({ ...f, layout: { ...f.layout!, fields: f.layout!.fields.map((x) => (x.tag === 'SDI' ? { ...x, detail } : x)) } });
    const asData: Word = (f) => ({ ...f, layout: { ...f.layout!, fields: f.layout!.fields.filter((x) => x.tag !== 'SDI').map((x) => (x.tag === 'CAS' ? { ...x, start: 8, len: 20 } : x)) } });
    const said = (second: Word, first: Word = (f) => f) => {
      const q = onTx(p, (fs) => [first(fs[0]), second({ ...fs[0], id: 'X-F9' })]);
      return runChecks(q).findings.filter((f) => f.rule === 'address-reused').map((f) => [f.id, f.text.replace(/^.*?is already used by [^,.]+ on [^,.]+/, '')]);
    };
    const id = 'address-reused:X-F9';
    expect(said(sdi('bits 9–10 · 10 = ADC-2'))).toEqual([]);
    expect(said(sdi('bits 9–10 · 01 = ADC-1'))).toEqual([[id, ', with the same SDI 01.']]);
    expect(said(sdi('bits 9–10'))).toEqual([[id, '. The two words cannot be told apart, as this word records no SDI value.']]);
    expect(said(asData)).toEqual([[id, '. The two words cannot be told apart, as this word uses bits 9 and 10 for data.']]);
    expect(said(sdi('bits 9–10'), asData)).toEqual([[id, '. The two words cannot be told apart, as this word records no SDI value and the other word uses bits 9 and 10 for data.']]);
    // What a finding rests on is what it was, and the schedule counts twins as Checks does.
    const q = onTx(p, (fs) => [fs[0], sdi('bits 9–10')({ ...fs[0], id: 'X-F9' })]);
    expect(runChecks(q).findings.find((f) => f.id === id)!.evidence).toMatch(/^Label 206: \S+ is already used by [^,]+\.$/);
    expect(list(q).rows.map((r) => r.twins)).toEqual([1, 1]);
  });

  it('are only perhaps twins when one records SDI 00, which is a warning that can be accepted (#277)', () => {
    const p = sampleProject();
    const sdi = (f: Frame, value: string, id = f.id): Frame => ({ ...f, id, layout: { ...f.layout!, fields: f.layout!.fields.map((x) => (x.tag === 'SDI' ? { ...x, detail: `bits 9–10 · ${value} = x` } : x)) } });
    const q = onTx(p, (fs) => [sdi(fs[0], '00'), sdi(fs[0], '01', 'X-F9')]);
    const of = (x: Project, id = 'X-F9') => runChecks(x).findings.find((f) => f.id === `address-reused:${id}`)!;
    expect(of(q).level).toBe('Warning');
    expect(of(q).text).toContain(', with SDI 00 beside 01. 00 can mean all receivers, so a receiver of 01 may take both. Accept this if 00 is a source of its own here.');
    expect(of(acceptWarning(q, of(q), 'A source of its own', 'Ann', '2026-12-24T12:00:00Z')).id).toBe('address-reused:X-F9');
    expect(list(q).rows.map((r) => r.twins)).toEqual([1, 1]);
    const h = generateHeader(q, TX, 'c', 'values');
    expect(h.definitions.find((d) => d.frameId === 'X-F9')!.notes.join(' ')).toContain('with SDI 00 beside 01. 00 can mean all receivers');
    // One that clashes for certain is told before one that only may, whichever comes first.
    const three = onTx(p, (fs) => [sdi(fs[0], '00'), sdi(fs[0], '01', 'X-F8'), sdi(fs[0], '01', 'X-F9')]);
    expect([of(three).level, of(three).text.includes('with the same SDI 01.')]).toEqual(['Error', true]);
  });

  it('add up before anything is rounded: 360 words/s are 12.96 %', () => {
    const p = onTx(sampleProject(), (fs) => [100, 100, 100, 50, 10].map((rateHz, i) => ({ ...fs[i % 4], id: `F${i}`, label: String(300 + i), address: `0${300 + i}`, rateHz })));
    const load = busLoad(p, bus(p));
    expect([list(p).perSecond, load.pct.toFixed(2)]).toEqual([360, '12.96']);
    const thirds = onTx(sampleProject(), (fs) => Array.from({ length: 30 }, (_, i) => ({ ...fs[1], id: `F${i}`, label: (0o100 + i).toString(8), address: undefined, rateHz: 0.4 })));
    // Each is 0.0144 %, shown as 0.01 %; the sum is not 0.30 %.
    expect(busLoad(thirds, bus(thirds)).pct.toFixed(2)).toBe('0.43');
    expect(list(thirds).rows.reduce((n, r) => n + r.pct!, 0)).toBeCloseTo(busLoad(thirds, bus(thirds)).pct, 10);
  });

  it('follow the gap, and one without a rate is left open and not counted as nothing', () => {
    const wide = setting(sampleProject(), 'Minimum word gap', '8 bit times');
    expect(list(wide).rows[0].pct).toBeCloseTo(2, 10);
    expect(busLoad(wide, bus(wide)).pct).toBeCloseTo(5.2, 10);
    const none = onTx(sampleProject(), (fs) => fs.map((f, i) => (i ? f : { ...f, rateHz: 0 })));
    expect(list(none).rows[2]).toMatchObject({ gap: 'no valid rate' });
    expect([list(none).rows[2].pct, list(none).rows[2].rateHz]).toEqual([undefined, undefined]);
    expect(busLoad(none, bus(none)).understated).toContain('no valid rate');
    const unread = setting(sampleProject(), 'Minimum word gap', 'some');
    expect(list(unread).rows.every((r) => r.pct === undefined && !!r.gap)).toBe(true);
    expect(valueOf(scheduleRule('ARINC 429'))!.facts(bus(unread))).toContain('minimum gap cannot be read');
  });

  it('count once, whoever receives them and however many signals they carry', () => {
    const p = sampleProject();
    const more = onTx(publishes({ ...p, roles: { ...p.roles, [AIR]: { ...p.roles[AIR] } } }, 'ADC-1'), (fs) => fs.map((f) => ({ ...f, signalIds: ['ICD-SIG-0611', 'ICD-SIG-0612'] })));
    const q: Project = { ...more, roles: { ...more.roles, [AIR]: { ...more.roles[AIR], DCU: 'S' } } };
    const heard = attachDevice(q, TX, 'DCU', 'RX9', 'Receiver');
    expect(list(heard).receivers).toEqual(['EICAS', 'DCU'].filter((d) => list(heard).receivers.includes(d)));
    expect(busLoad(heard, bus(heard)).pct).toBeCloseTo(4.68, 10);
  });
});

describe('who transmits the words', () => {
  it('leaves out a publisher that sends the message only on another bus', () => {
    const s = list(publishes(sampleProject(), 'ADC-1', 'DCU'));
    expect([s.senders, s.problems]).toEqual([['ADC-1'], []]);
    expect(s.rows.every((r) => r.senders.join() === 'ADC-1')).toBe(true);
  });

  it('names both of two transmitters on one channel, and verifies no load', () => {
    const p = sampleProject();
    const tx: Project = publishes({ ...p, devices: p.devices.map((d) => (d.id === 'DCU' ? { ...d, ports: [...d.ports, { name: 'A429 TX1', bus: TX, role: 'Transmitter' }] } : d)) }, 'ADC-1', 'DCU');
    const s = list(tx);
    expect(s.problems.map((x) => [x.level, x.devices.slice().sort()])).toContainEqual(['error', ['ADC-1', 'DCU']]);
    expect(s.problems[0].text).toMatch(/ADC-1.* and .*DCU.* both transmit on A429-TX3, which takes one transmitter\.|DCU.* and .*ADC-1.* both transmit on A429-TX3, which takes one transmitter\./);
    expect([s.senders.slice().sort(), s.receivers]).toEqual([['ADC-1', 'DCU'], ['EICAS']]);
    expect(s.rows.every((r) => r.senders.length === 2)).toBe(true);
    expect(busLoad(tx, bus(tx)).rows[0].publisher).toMatch(/^Conflict: (ADC-1 and DCU|DCU and ADC-1) transmit here$/);
    // Each word once: which of the two sends it is not known.
    expect(s.rows.reduce((n, r) => n + r.pct!, 0)).toBeCloseTo(4.68, 10);
  });

  it('says when nobody is known, when nobody can send a message here, and when the setting says another', () => {
    const p = sampleProject();
    const text = (q: Project) => list(q).problems.map((x) => x.text).join(' ');
    const off: Project = { ...p, devices: p.devices.map((d) => (d.id === 'ADC-1' ? { ...d, ports: d.ports.filter((x) => x.bus !== TX) } : d)) };
    expect(text(off)).toContain('No transmitter of A429-TX3 is known.');
    expect(text(publishes(p, 'DCU'))).toBe('Nobody sends AirData_Status here: DCU publishes it and cannot transmit on A429-TX3.');
    expect(text(publishes(p))).toContain('Nobody publishes AirData_Status');
    expect(text(setting(p, 'Transmitter', 'ADC-2'))).toBe('The setting Transmitter says ADC-2, but the ports and messages say ADC-1.');
    expect(text(setting(p, 'Transmitter', 'ADC-10'))).not.toBe('');
    expect(text(setting(p, 'Transmitter', 'adc-1 (left)'))).toBe('');
    expect(text(setting(p, 'Transmitter', ''))).toBe('');
  });
});

describe('a bus whose protocol lists no words', () => {
  it('has no schedule, also with a plugin that says nothing about it', () => {
    const p = sampleProject();
    for (const b of p.buses.filter((x) => x.name !== TX)) expect(scheduleOf(p, b), b.name).toBeUndefined();
    const { schedule: _left, ...silent } = arinc429;
    const back = registerProtocol(silent);
    try {
      expect(scheduleRule('ARINC 429').status).toBe('unassessed');
      expect(scheduleOf(p, bus(p))).toBeUndefined();
      expect(busLoad(p, bus(p)).pct).toBeCloseTo(4.68, 10);
    } finally { back(); }
  });
});

describe('one more word', () => {
  const word = { messageId: AIR, label: '0210', rateHz: 25, signalIds: ['ICD-SIG-0611'] };
  it('gets a new ID, its label, its bits and what it carries, and changes no other word', () => {
    const p = sampleProject();
    const next = addWord(p, TX, word);
    const [was, now] = [p, next].map((q) => q.realizations.find((r) => r.id === 'ICD-PHY-0302')!.frames);
    expect(now.slice(0, 4)).toEqual(was);
    expect(now[4]).toMatchObject({ id: 'ICD-PHY-0302-F5', label: '210', address: '0210', rateHz: 25, signalIds: ['ICD-SIG-0611'] });
    expect(now[4].layout!.fields.find((x) => x.tag === 'LBL')!.detail).toContain('octal 210');
    expect(now[4].layout!.fields.some((x) => x.signalId === 'ICD-SIG-0611')).toBe(true);
    expect(addedWord(next, TX, AIR)).toEqual({ realization: 'ICD-PHY-0302', frame: 'ICD-PHY-0302-F5' });
    expect(busLoad(next, bus(next)).pct).toBeCloseTo(5.58, 10);
  });
  it('leaves an only word with what it carried without saying so', () => {
    const p = onTx(sampleProject(), (fs) => [{ ...fs[1], signalIds: undefined }]);
    const all = p.messages.find((m) => m.id === AIR)!.signalIds;
    expect(list(addWord(p, TX, word)).rows.map((r) => r.signals)).toEqual([all, ['ICD-SIG-0611']]);
  });
  it('puts a message on the bus that was not there', () => {
    const p = sampleProject();
    const other = p.messages.find((m) => m.id !== AIR && m.signalIds.length)!;
    const next = addWord(p, TX, { ...word, messageId: other.id, signalIds: other.signalIds.slice(0, 1) });
    expect(next.realizations).toHaveLength(p.realizations.length + 1);
    expect(list(next).rows.map((r) => r.message.id)).toContain(other.id);
  });
  it('is refused with a label that is none or taken, without a rate or signals, and with two numbers', () => {
    const p = sampleProject();
    const wrong = (x: object) => wordProblems(p, bus(p), { messageId: AIR, label: '210', rate: '25', signalIds: ['ICD-SIG-0611'], ...x });
    expect(wrong({})).toEqual({});
    expect(wrong({ label: '208' }).label).toContain('208 is not a label');
    expect(wrong({ label: '400' }).label).toContain('400 is not a label');
    expect(wrong({ label: '' }).label).toBeTruthy();
    expect(wrong({ label: '0206' }).label).toBe('Label 206 is taken by AirData_Status.');
    expect(wrong({ rate: '0' }).rate).toBeTruthy();
    expect(wrong({ signalIds: [] }).signals).toBeTruthy();
    expect(wrong({ signalIds: ['ICD-SIG-0611', 'ICD-SIG-0612'] }).signals).toContain('they need 2');
    expect(wrong({ messageId: '' }).message).toBeTruthy();
  });
});

describe('redundant LRUs that share one message', () => {
  it('each send on the bus they are on, and only there', () => {
    const p = sampleProject();
    const adc = p.devices.find((d) => d.id === 'ADC-1')!;
    const m = p.messages.find((x) => x.id === AIR)!;
    const r = p.realizations.find((x) => x.id === 'ICD-PHY-0302')!;
    // A second ADC with a message of its own, on a bus of its own, as the instances of one definition are (#164).
    const q: Project = {
      ...p, buses: [...p.buses, { ...bus(p), id: 'ICD-BUS-0099', name: 'A429-TX4', settings: bus(p).settings.map(([l, v]): [string, string] => [l, l === 'Transmitter' ? 'ADC-2' : v]) }],
      devices: [...p.devices.map((d) => (d.id === 'EICAS' ? { ...d, ports: [...d.ports, { name: 'A429 RX2', bus: 'A429-TX4', role: 'Receiver' as const }] } : d)), { ...adc, id: 'ADC-2', uid: 'ICD-DEV-0099', ports: [{ name: 'A429 TX3', bus: 'A429-TX4', role: 'Transmitter' }] }],
      messages: [...p.messages, { ...m, id: 'ICD-MSG-0990' }], roles: { ...p.roles, 'ICD-MSG-0990': { 'ADC-2': 'P', EICAS: 'S' } },
      realizations: [...p.realizations, { ...r, id: 'ICD-PHY-0990', messageId: 'ICD-MSG-0990', bus: 'A429-TX4', frames: r.frames.map((f, i) => ({ ...f, id: `ICD-PHY-0990-F${i + 1}` })) }],
    };
    const [one, two] = [TX, 'A429-TX4'].map((name) => scheduleOf(q, q.buses.find((b) => b.name === name)!)!);
    expect([one.senders, two.senders]).toEqual([['ADC-1'], ['ADC-2']]);
    expect([one.receivers, two.receivers, one.problems, two.problems]).toEqual([['EICAS'], ['EICAS'], [], []]);
    expect([one.rows.length, two.rows.length, one.perSecond, two.perSecond]).toEqual([4, 4, 130, 130]);
  });
});
