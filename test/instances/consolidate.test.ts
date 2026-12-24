import { describe, expect, it } from 'vitest';
import { busLoad } from '../../src/webview/lib/busLoad';
import { generateHeader } from '../../src/webview/lib/codegen';
import { delayRows } from '../../src/webview/lib/delayView';
import { requiredDeliveries } from '../../src/webview/lib/deliveries';
import { canonical } from '../../src/webview/lib/sha256';
import { compareForConsolidation, consolidate, KEEP_ENCODING, separate, type Comparison } from '../../src/webview/lib/instances/consolidate';
import { instanceFindings } from '../../src/webview/lib/instances/findings';
import { toInstances, toMessages } from '../../src/webview/lib/instances/form';
import { dropInterface, makeHardware, makeInterface, setHardware } from '../../src/webview/lib/instances/fromExisting';
import { pinInterface, setValue } from '../../src/webview/lib/instances/installations';
import { reachOf } from '../../src/webview/lib/instances/preview';
import { editDefinition, release } from '../../src/webview/lib/instances/revisions';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { checksum } from '../../src/model/keys';
import type { Design, Project } from '../../src/webview/model/types';
import { copy, dice, done, giver, randomOld, sampleDesign, view, withHardware, type Dice } from './fixtures';

const [ADC1, ADC2, ADC3] = ['ICD-DEV-0001', 'ICD-DEV-0102', 'ICD-DEV-0103'];
const STATUS = ['ICD-MSG-0142', 'ICD-MSG-1422', 'ICD-MSG-1423'];
const RATES = ['ICD-MSG-0143', 'ICD-MSG-1432', 'ICD-MSG-1433'];

/**
 * The sample as somebody has it who copied ADC-1 twice in the version of today. ADC-2 is on the same CAN bus with an ID
 * of its own, so its messages have names of their own. ADC-3 is on a bus of its own, with the same ID and the same names.
 */
function threeCopies(): Design {
  const d = copy(sampleDesign());
  const bus = (id: string, as: string, name: string) => ({ ...copy(d.buses.find((b) => b.id === id)!), id: as, name, code: name });
  d.buses.push(bus('ICD-BUS-0002', 'ICD-BUS-0022', 'A429-TX4'), bus('ICD-BUS-0002', 'ICD-BUS-0023', 'A429-TX5'), bus('ICD-BUS-0001', 'ICD-BUS-0013', 'CAN-C'));
  const adc = d.devices.find((x) => x.id === ADC1)!;
  for (const [n, id, can, a429] of [[2, ADC2, 'ICD-BUS-0001', 'ICD-BUS-0022'], [3, ADC3, 'ICD-BUS-0013', 'ICD-BUS-0023']] as const) {
    d.devices.push({ ...copy(adc), id, name: `ADC-${n}`, code: `ADC-${n}`, ports: [{ ...adc.ports[0], bus: can }, { ...adc.ports[1], bus: a429 }] });
    for (const old of [STATUS[0], RATES[0]]) {
      const m = { ...copy(d.messages.find((x) => x.id === old)!), id: old === STATUS[0] ? STATUS[n - 1] : RATES[n - 1] };
      if (n === 2) m.name += '_2';
      d.messages.push(m);
      d.roles[m.id] = Object.fromEntries(Object.entries(d.roles[old]).map(([x, role]) => [x === ADC1 ? id : x, role]));
    }
    for (const [from, to, messageId] of [['ICD-PHY-0301', can, STATUS[n - 1]], ['ICD-PHY-0302', a429, STATUS[n - 1]], ['ICD-PHY-0303', can, RATES[n - 1]]]) {
      const r = copy(d.realizations.find((x) => x.id === from)!);
      const as = `${from}${n}`;
      const frames = r.frames.map((f) => ({ ...f, id: f.id.replace(from, as), ...(n === 2 && f.address === '0x18F' ? { address: '0x190' } : {}) }));
      d.realizations.push({ ...r, id: as, messageId, bus: to, title: '', frames });
    }
  }
  for (const id of ['ICD-DEV-0004', 'ICD-DEV-0005']) d.devices.find((x) => x.id === id)!.ports.push({ name: 'CAN9', bus: 'ICD-BUS-0013' });
  return d;
}

/** What today's calculations say, with NAME for every name that is listed as changed, whichever of the two it has. */
function results(d: InstanceDesign, names: Comparison['names']) {
  const p = view(d);
  const { signals, paths } = requiredDeliveries(p);
  const listed = [...new Set(names.flatMap((n) => [n.before, n.after]))].sort((a, b) => b.length - a.length);
  // In a header a name is also there in capitals, and in the words to search for in small letters. The last two are how rows lead back to the objects they are made of.
  const plain = (x: unknown) => listed.reduce((t, n) => t.replaceAll(n, 'NAME').replaceAll(n.toUpperCase(), 'NAME').replaceAll(n.toLowerCase(), 'NAME'), canonical(JSON.parse(JSON.stringify(x, (k, v: unknown) => (k === 'results' || k === 'path' ? undefined : v)))));
  const made = p.buses.map((b) => generateHeader(p, b.name, 'c', 'values'));
  return {
    loads: p.buses.map((b) => plain(busLoad(p, b))),
    deliveries: signals.map((x) => plain([x.message.id, x.signal.id, x.receiver, x.publishers, x.state, x.routes.length])),
    delays: delayRows(p, paths.flatMap((x) => x.results)).map(plain),
    headers: made.map((h) => plain([h.ready, h.context, h.definitions])),
  };
}

describe('three copies of ADC-1 in a project of today, step by step', () => {
  const newId = giver();
  const start = toInstances(threeCopies());
  const interfaceOf = (d: InstanceDesign) => d.interfaces[0].revisions[0].id;

  // 1. The hardware, from the first, and then for the others.
  let typed = done(makeHardware(start, ADC1, 'ADC-500', newId));
  const type = typed.devices.find((x) => x.id === ADC1)!.typeId!;
  for (const id of [ADC2, ADC3]) typed = done(setHardware(typed, id, type));
  // 2. The interface, from the first. The CAN ID may be another one in each installation.
  const made = done(makeInterface(typed, ADC1, { name: 'Air data', label: '1', configurable: { [STATUS[0]]: ['address'] } }, newId));
  // 3. One definition for each message.
  const status = { into: STATUS[0], messages: STATUS };
  const rates = { into: RATES[0], messages: RATES };
  const names = [...compareForConsolidation(made, status).names, ...compareForConsolidation(made, rates).names];
  const once = done(consolidate(made, status, newId));
  const shared = done(consolidate(once, rates, newId));
  // 4. The interface for the others.
  let pinned = shared;
  for (const id of [ADC2, ADC3]) pinned = done(pinInterface(pinned, id, interfaceOf(pinned), newId));

  it('gives the same loads, deliveries, delays and headers at every step', () => {
    const was = results(start, names);
    expect(was.delays.length).toBeGreaterThan(30);
    expect(was.loads.join()).toContain('ADC-2');
    expect(was.headers.join()).toContain('0x190');
    expect(was.deliveries.length).toBeGreaterThan(40);
    expect(results(typed, names)).toEqual(was);
    expect(results(made, names)).toEqual(was);
    expect(results(shared, names)).toEqual(was);
    expect(results(pinned, names)).toEqual(was);
  });

  it('ends with two shared definitions, and every ID as it was', () => {
    expect(pinned.definitions).toHaveLength(start.definitions.length - 4);
    expect(reachOf(pinned, pinned.messages.find((m) => m.id === STATUS[0])!.definition).installations).toEqual([ADC1, ADC2, ADC3]);
    const ids = (d: InstanceDesign) => [d.messages.map((m) => [m.id, m.publisher]), d.realizations.map((r) => [r.id, r.bus, r.frames.map((f) => f.id)]), d.subscriptions];
    expect(ids(pinned)).toEqual(ids(start));
    expect(pinned.messages.filter((m) => m.publisher === ADC2).map((m) => m.output)).toEqual(made.messages.filter((m) => m.publisher === ADC1).map((m) => m.output));
    expect(instanceFindings(pinned).filter((f) => f.level === 'Error')).toEqual([]);
  });

  it('sets only the CAN ID on ADC-2, and nothing on ADC-3', () => {
    const own = pinned.realizations.filter((r) => /030[123][23]$/.test(r.id)).flatMap((r) => r.frames).filter((f) => Object.keys(f).length > 2);
    expect(own).toEqual([{ id: 'ICD-PHY-03012-F1', of: expect.any(String), address: '0x190' }]);
    expect(compareForConsolidation(made, status).differences.map((x) => [x.message, x.what, x.outcome])).toEqual([[STATUS[1], 'name', 'renamed'], [STATUS[1], 'address', 'set here']]);
  });

  it('lists every name that changes, and changes none of ADC-3', () => {
    expect(names.map((n) => [n.before, n.after])).toEqual([
      ['AirData_Status_2', 'AirData_Status'], ['AirData_Status_2', 'AirData_Status_ADC_2'], ['Label_206', 'Label_206_ADC_2'], ['AirData_Rates_2', 'AirData_Rates'],
    ]);
  });

  it('lets one edit reach all three from then on', () => {
    const definition = pinned.messages.find((m) => m.id === RATES[0])!.definition;
    const d = done(editDefinition(pinned, definition, (c) => { c.encodings[0].frames[0].rateHz = 40; return c; }, newId));
    expect(toMessages(d).realizations.filter((r) => RATES.includes(r.messageId)).map((r) => r.frames[0].rateHz)).toEqual([40, 40, 40]);
  });

  it('gives one a definition of its own again, without a change of what is sent', () => {
    expect(separate(pinned, STATUS[1], newId).problems).toEqual([expect.stringContaining('Take the interface off first')]);
    const loose = done(dropInterface(pinned, ADC2));
    expect(checksum(toMessages(loose))).toBe(checksum(toMessages(pinned)));
    expect(instanceFindings(loose).filter((f) => f.level === 'Error')).toEqual([]);
    const d = done(separate(loose, STATUS[1], newId));
    expect(checksum(toMessages(d))).toBe(checksum(toMessages(pinned)));
    expect(d.definitions).toHaveLength(pinned.definitions.length + 1);
    expect(d.messages.filter((m) => m.id !== STATUS[1])).toEqual(loose.messages.filter((m) => m.id !== STATUS[1]));
    expect(separate(d, STATUS[1], newId).problems).toEqual([expect.stringContaining('of its own already')]);
  });
});

describe('what stands in the way', () => {
  const newId = giver();
  const start = toInstances(threeCopies());
  const status = { into: STATUS[0], messages: STATUS };
  const revisionOf = (d: InstanceDesign, id: string) => d.definitions.flatMap((x) => x.revisions).find((r) => r.id === d.messages.find((m) => m.id === id)!.definition)!;
  const why = (change: (d: InstanceDesign) => void, x = status) => { const d = copy(start); change(d); const got = consolidate(d, x, newId); expect(got.design).toBe(d); return got.problems; };

  it('is a CAN ID of its own while no interface permits it, and it says what to do', () => {
    expect(why(() => {})).toEqual(['ICD-PHY-03012-F1 has its own address. ADC-2 has no LRU type, so no interface can permit it. Choose its hardware first.']);
    expect(why((d) => { d.devices.find((x) => x.id === ADC2)!.typeId = 'ICD-LRU-0001'; })).toEqual([expect.stringContaining('Make one, or permit it there.')]);
    expect(consolidate(start, { into: STATUS[0], messages: [STATUS[2]] }, newId).problems).toEqual([]);
  });
  it.each<[string, (r: ReturnType<typeof revisionOf>) => void, string]>([
    ['signals', (r) => { r.signalIds.pop(); }, 'signals'],
    ['requirements', (r) => { r.requirements = []; }, 'requirements'],
    ['the description', (r) => { r.description = 'Other'; }, 'description'],
    ['a rate', (r) => { r.encodings[0].frames[0].rateHz = 20; }, 'rateHz'],
    ['a layout', (r) => { r.encodings[0].frames[0].layout!.fields[0].start += 1; }, 'layout'],
    ['the number of frames', (r) => { r.encodings[1].frames.pop(); }, 'encoding'],
  ])('is a difference in %s', (_name, change, what) => {
    const d = copy(start);
    change(revisionOf(d, STATUS[2]));
    // The frames of a transmission go with those of its encoding.
    for (const r of d.realizations) r.frames = r.frames.filter((f) => !f.of || d.definitions.some((x) => x.revisions[0].encodings.some((e) => e.frames.some((y) => y.id === f.of))));
    const got = compareForConsolidation(d, { into: STATUS[0], messages: [STATUS[2]] });
    expect(got.differences.map((x) => [x.what, x.outcome])).toEqual([[what, 'in the way']]);
    expect(got.problems).toHaveLength(1);
  });
  it('is a value that one has and the other has not', () => {
    const d = withHardware(start);
    revisionOf(d, STATUS[0]).encodings[0].frames[0].priority = 3;
    const typed = done(makeInterface(d, ADC1, { name: 'Air data', label: '1', configurable: { [STATUS[0]]: ['address'] } }, newId));
    expect(consolidate(typed, { into: STATUS[0], messages: [STATUS[2]] }, newId).problems).toEqual([expect.stringContaining('has no priority')]);
  });
  it('is no publisher, one LRU with two of the messages, or an interface that says otherwise', () => {
    expect(why((d) => { delete d.messages.find((m) => m.id === STATUS[1])!.publisher; }, { into: STATUS[0], messages: [STATUS[1]] })).toEqual([expect.stringContaining('has no publisher')]);
    expect(why(() => {}, { into: STATUS[0], messages: [RATES[0]] })).toEqual([expect.stringContaining('publishes two')]);
    const d = done(makeInterface(withHardware(start), ADC2, { name: 'Air data', label: '1' }, newId));
    expect(consolidate(d, status, newId).problems).toEqual([expect.stringContaining('says which definition')]);
  });
  it('is not one name for two analog messages on one link, since the second gets a code', () => {
    const old = copy(sampleDesign());
    const m = old.messages.find((x) => x.id === 'ICD-MSG-0164')!;
    const link = old.realizations.find((x) => x.messageId === m.id)!;
    old.messages.push({ ...copy(m), id: 'ICD-MSG-1640', name: `${m.name}_B` });
    old.roles['ICD-MSG-1640'] = { 'ICD-DEV-0005': 'P' };
    old.realizations.push({ ...copy(link), id: 'ICD-PHY-1640', messageId: 'ICD-MSG-1640', channels: copy(link.channels!).map((c) => ({ ...c, id: 'ICD-PHY-1640-A1' })) });
    const x = { into: m.id, messages: ['ICD-MSG-1640'] };
    const two = done(consolidate(toInstances(old), x, newId));
    const code = two.messages.at(-1)!.code!;
    expect(compareForConsolidation(toInstances(old), x).names).toContainEqual({ record: 'ICD-PHY-1640', before: `${m.name}_B`, after: `${m.name}_${code}` });
    const h = generateHeader({ ...view(two), records: two } as Project, 'ANA-TRIM', 'c', 'values');
    expect(h.definitions.map((y) => y.notes)).toEqual(generateHeader(view(toInstances(sampleDesign())), 'ANA-TRIM', 'c', 'values').definitions.flatMap((y) => [y.notes, y.notes]));
    old.realizations.at(-1)!.bus = 'ICD-BUS-0006';
    expect(consolidate(toInstances(old), x, newId).problems).toEqual([]);
  });
  it('is not a layout of its own that is kept as another encoding, unless the revision is released', () => {
    const d = copy(start);
    revisionOf(d, STATUS[2]).encodings[0].frames[0].layout!.fields[0].start += 1;
    const keep = { into: STATUS[0], messages: [STATUS[2]], encodings: { 'ICD-PHY-03013': KEEP_ENCODING } };
    const now = done(consolidate(d, keep, newId));
    expect(revisionOf(now, STATUS[0]).encodings).toHaveLength(5);
    expect(checksum(toMessages(now))).toBe(checksum(toMessages(d)));
    const fixed = done(release(d, revisionOf(d, STATUS[0]).id, 'A', '2026-12-24'));
    expect(consolidate(fixed, keep, newId).problems).toEqual([expect.stringContaining('is released')]);
  });
  it('is a choice between two encodings that fit, until it is made', () => {
    const d = copy(start);
    const again = copy(d.realizations.find((r) => r.id === 'ICD-PHY-0301')!);
    const r = revisionOf(d, STATUS[0]);
    const e = { ...copy(r.encodings[0]), id: 'ICD-DEF-0142-E0399' };
    e.frames[0].id = `${e.id}-F1`;
    r.encodings.push(e);
    d.realizations.push({ ...again, id: 'ICD-PHY-0399', encodingId: e.id, frames: [{ id: 'ICD-PHY-0399-F1', of: `${e.id}-F1` }] });
    const x = { into: STATUS[0], messages: [STATUS[2]] };
    expect(consolidate(d, x, newId).problems).toEqual([expect.stringContaining('Choose which')]);
    expect(done(consolidate(d, { ...x, encodings: { 'ICD-PHY-03013': e.id } }, newId)).realizations.find((y) => y.id === 'ICD-PHY-03013')!.encodingId).toBe(e.id);
  });
});

describe('hardware and interfaces from what is there', () => {
  const newId = giver();
  const start = toInstances(threeCopies());
  it('asks for the protocol of a port that is not wired, and for ports that have another name', () => {
    const d = copy(start);
    const [first, , third] = [ADC1, ADC2, ADC3].map((id) => d.devices.find((x) => x.id === id)!);
    first.ports.push({ id: 'P3', name: 'SPARE', bus: '' });
    third.ports[0].name = 'CAN-1';
    expect(makeHardware(d, ADC1, 'ADC-500', newId).problems).toEqual(['SPARE is not wired. State its protocol.']);
    const typed = done(makeHardware(d, ADC1, 'ADC-500', newId, { P3: 'CAN' }));
    const type = typed.devices.find((x) => x.id === ADC1)!.typeId!;
    expect(setHardware(typed, ADC3, type).problems).toEqual(['Say which port of ADC-500 CAN-1 is.']);
    expect(done(setHardware(typed, ADC3, type, { P1: 'CAN1' })).devices.find((x) => x.id === ADC3)!.ports.map((x) => x.portId)).toEqual(['CAN1', 'A429 TX3']);
    expect(setHardware(typed, ADC3, type, { P1: 'A429 TX3' }).problems.length).toBeGreaterThan(0);
    expect(setHardware(typed, ADC1, type).problems).toHaveLength(1);
  });
  it('gives a receiver one input for each source, and says so in the names', () => {
    const typed = done(makeHardware(start, 'ICD-DEV-0005', 'FCC', newId, {}));
    const d = done(makeInterface(typed, 'ICD-DEV-0005', { name: 'FCC', label: '1', optional: [typed.subscriptions.find((s) => s.device === 'ICD-DEV-0005')!.id] }, newId));
    const { inputs } = d.interfaces[0].revisions[0];
    expect(inputs.map((i) => i.name)).toEqual(expect.arrayContaining(['AirData_Status 1', 'AirData_Status 2', 'AirData_Status_2']));
    expect(inputs.filter((i) => !i.required)).toHaveLength(1);
    expect(instanceFindings(d).filter((f) => f.level === 'Error' && f.rule === 'input')).toEqual([]);
    expect(checksum(toMessages(d))).toBe(checksum(toMessages(typed)));
  });
  it('reports receivers whose interface names the definition that is given up', () => {
    let d = done(makeHardware(start, 'ICD-DEV-0005', 'FCC', newId));
    d = done(makeInterface(d, 'ICD-DEV-0005', { name: 'FCC', label: '1' }, newId));
    const got = consolidate(d, { into: STATUS[0], messages: [STATUS[2]] }, newId);
    expect(got.problems).toEqual([]);
    expect(got.notes).toEqual([expect.objectContaining({ kind: 'source not accepted', device: 'ICD-DEV-0005' })]);
    // The interface still names it, so it stays.
    expect(got.design.definitions).toHaveLength(d.definitions.length);
  });
});

/** Adds a copy of a random message for another LRU, with some things changed: what a person does who has no shared definitions. */
function addCopy(d: Design, r: Dice, n: number): [string, string] | undefined {
  const from = r.pick(d.messages);
  const [publisher] = Object.entries(d.roles[from.id] ?? {}).filter(([, role]) => role === 'P').map(([id]) => id);
  const others = d.devices.filter((x) => x.id !== publisher && !d.roles[from.id]?.[x.id]);
  if (!publisher || !others.length || d.messages.filter((m) => m.id === from.id).length > 1) return undefined;
  const id = `ICD-MSG-7${100 + n}`;
  d.messages.push({ ...copy(from), id, ...(r.chance(0.5) ? { name: `${from.name}_B` } : {}), ...(r.chance(0.1) ? { description: 'Other' } : {}) });
  d.roles[id] = { ...Object.fromEntries(Object.entries(d.roles[from.id]).filter(([, role]) => role === 'S')), [r.pick(others).id]: 'P' };
  d.realizations.push(...copy(d.realizations.filter((x) => x.messageId === from.id)).map((x, i) => ({
    ...x, id: `ICD-PHY-7${100 + n}${i}`, messageId: id,
    ...(x.channels ? { channels: x.channels.map((c, k) => ({ ...c, id: `ICD-PHY-7${100 + n}${i}-A${k + 1}` })) } : {}),
    frames: x.frames.map((f, k) => ({ ...f, id: `ICD-PHY-7${100 + n}${i}-F${k + 1}`, ...(r.chance(0.3) ? { address: `0x${(700 + n + k).toString(16)}` } : {}), ...(r.chance(0.2) ? { rateHz: 7 } : {}), ...(r.chance(0.1) ? { payloadBytes: 6 } : {}), ...(r.chance(0.1) ? { priority: 2 } : {}) })),
  })));
  return [from.id, id];
}

it('300 random projects say the same before and after, or are left as they are', () => {
  let [did, refused, alone, headers] = [0, 0, 0, 0];
  for (let seed = 1; seed <= 300; seed++) {
    const r = dice(seed * 104729);
    const old = r.chance(0.5) ? randomOld(r) : copy(sampleDesign());
    const pair = addCopy(old, r, seed % 90);
    if (!pair) continue;
    const newId = giver(20000);
    let d = withHardware(toInstances(old));
    const publisher = d.messages.find((m) => m.id === pair[0])?.publisher;
    if (publisher && r.chance(0.8)) {
      const got = makeInterface(d, publisher, { name: 'I', label: '1', configurable: { [pair[0]]: r.chance(0.8) ? ['address', 'rate', 'layout'] : ['address'] } }, newId);
      if (!got.problems.length) d = got.design;
    }
    const x = { into: pair[0], messages: pair };
    const was = checksum(d);
    const seen = compareForConsolidation(d, x);
    const got = consolidate(d, x, newId);
    expect(checksum(d), `seed ${seed}`).toBe(was);
    expect(got.problems.length === 0, `seed ${seed}`).toBe(seen.problems.length === 0);
    if (got.problems.length) {
      refused++;
      expect(got.design).toBe(d);
      expect(got.problems, `seed ${seed}`).not.toContain('This would change more than names, so it is not done.');
      continue;
    }
    did++;
    const now = got.design;
    if (did <= 40) {
      const [was, is] = [results(d, seen.names), results(now, seen.names)];
      // Two frames of one name on one bus left one of them out of the header. With a name of its own it is in.
      const clear = (_: string, i: number) => !was.headers[i].includes('already');
      expect({ ...is, headers: is.headers.filter(clear) }, `seed ${seed}`).toEqual({ ...was, headers: was.headers.filter(clear) });
      headers += was.headers.filter(clear).length;
    }
    expect(now.messages.find((m) => m.id === pair[1])!.definition).toBe(now.messages.find((m) => m.id === pair[0])!.definition);
    expect(instanceFindings(now).filter((f) => f.rule === 'value')).toEqual(instanceFindings(d).filter((f) => f.rule === 'value'));
    const own = done(separate(now, pair[1], newId));
    alone++;
    expect(checksum(toMessages(own)), `seed ${seed}`).toBe(checksum(toMessages(now)));
  }
  expect(did).toBeGreaterThan(50);
  expect(refused).toBeGreaterThan(50);
  expect(alone).toBe(did);
  expect(headers).toBeGreaterThan(150);
}, 120_000);

it('a value set after the interface permits it can be taken back once they share a definition', () => {
  const newId = giver();
  let d = withHardware(toInstances(threeCopies()));
  d = done(makeInterface(d, ADC1, { name: 'Air data', label: '1', configurable: { [STATUS[0]]: ['address'] } }, newId));
  d = done(consolidate(d, { into: STATUS[0], messages: [STATUS[1]] }, newId));
  const back = done(setValue(d, 'ICD-PHY-03012-F1', 'address', undefined));
  expect(toMessages(back).realizations.find((r) => r.id === 'ICD-PHY-03012')!.frames[0].address).toBe('0x18F');
});
