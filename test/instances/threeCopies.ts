import { busLoad } from '../../src/webview/lib/busLoad';
import { generateHeader } from '../../src/webview/lib/codegen';
import { delayRows } from '../../src/webview/lib/delayView';
import { requiredDeliveries } from '../../src/webview/lib/deliveries';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { canonical } from '../../src/webview/lib/sha256';
import type { Design } from '../../src/webview/model/types';
import { copy, sampleDesign, view } from './fixtures';

export const [ADC1, ADC2, ADC3] = ['ICD-DEV-0001', 'ICD-DEV-0102', 'ICD-DEV-0103'];
export const STATUS = ['ICD-MSG-0142', 'ICD-MSG-1422', 'ICD-MSG-1423'];
export const RATES = ['ICD-MSG-0143', 'ICD-MSG-1432', 'ICD-MSG-1433'];

/**
 * The sample as somebody has it who copied ADC-1 twice in the version of today. ADC-2 is on the same CAN bus with an ID
 * of its own, so its messages have names of their own. ADC-3 is on a bus of its own, with the same ID and the same names.
 */
export function threeCopies(): Design {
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
export function results(d: InstanceDesign, names: { before: string; after: string }[]) {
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
