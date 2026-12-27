import type { InstanceDesign } from '../../src/core/instances/types';
import type { AnalogChannel, DriftTerm, ErrorTerm, StatedSpan } from '../../src/core/model/types';
import type { Engine } from './engine';
import type { Ids } from './ids';
import type { Plan } from './plan';

/** Links on a wire pair of their own: a transducer into one or more converter inputs. Every figure is invented. */

const err = (value: number, unit: ErrorTerm['unit']): ErrorTerm => ({ value, unit, basis: 'datasheet' });
const drift = (value: number): DriftTerm => ({ value, unit: 'ppmFS/°C', basis: 'datasheet' });
const ms = (worst: number): StatedSpan => ({ worst, basis: 'datasheet' });
const tempC = { min: -55, max: 85, statedAt: 25 };

export function analogLinks(d: InstanceDesign, engine: Engine, plan: Plan, ids: Ids, installed: (lru: string) => boolean) {
  for (const a of plan.analog) {
    const from = engine.devices.get(a.from.lru.name)!;
    if (!installed(a.from.lru.name) || d.realizations.some((r) => r.messageId === engine.messages.get(`${a.from.lru.name}.${a.out.key}`))) continue;
    const bus = engine.busId(a.bus);
    const portName = (lru: string) => d.devices.find((x) => x.id === engine.devices.get(lru))!.ports.find((p) => p.id === engine.port(lru, a.bus))!.name;
    const pins = (lru: string) => { const c = pinsOf(d, engine.devices.get(lru)!, bus); return c ? { pins: c } : {}; };
    const id = ids.of('ICD-PHY-');
    const channels = a.out.signals.map((sig, i): AnalogChannel => {
      const signal = d.signals.find((s) => s.name === `[${sig.name}]`)!;
      return {
        id: `${id}-A${i + 1}`, signalId: signal.id, quantity: 'voltage', description: `${sig.desc}, as a voltage with a live zero so that a broken wire can be told from an end stop.`,
        scaling: { engLow: sig.min!, engHigh: sig.max!, elecLow: a.volts[0], elecHigh: a.volts[1] },
        source: {
          device: from, port: portName(a.from.lru.name), kind: 'direct', wiring: 'differential', range: { low: a.volts[0], high: a.volts[1] }, impedanceOhm: { value: 100, basis: 'datasheet' }, unpowered: 'zero',
          responseMs: { nominal: 1, worst: 2, basis: 'assumed', ref: 'Typical for this kind of transducer, to be confirmed' }, ...pins(a.from.lru.name),
          errors: { offset: err(0.004, 'abs'), gain: err(0.15, '%FS'), linearity: err(0.1, '%FS'), noise: err(0.0003, 'abs'), offsetDrift: drift(10), gainDrift: drift(20), tempC },
        },
        receivers: a.to.map((lru) => ({
          device: engine.devices.get(lru)!, port: portName(lru), kind: 'converter' as const, wiring: 'differential' as const, converter: { bits: 14, coding: 'unsigned' as const }, range: { low: 0, high: 5 },
          impedanceOhm: { value: 1e6, basis: 'datasheet' as const }, ...pins(lru),
          errors: { offset: err(2, 'LSB'), gain: err(0.05, '%FS'), linearity: err(1, 'LSB'), dnl: err(0.5, 'LSB'), reference: err(0.03, '%FS'), noise: err(0.7, 'LSB'), offsetDrift: drift(3), gainDrift: drift(5), referenceDrift: drift(5), tempC },
          filter: { response: 'butterworth' as const, order: 1, cutoffHz: { value: 80, basis: 'datasheet' as const } },
          sampleRateHz: 800, trigger: 'free-running' as const, channelsInScan: 4, muxMs: ms(0.01), acquireMs: ms(0.002), convertMs: ms(0.01), transferMs: ms(0.05),
          openInput: 'low' as const, invalidBelow: 0.25, invalidAbove: 4.75, onInvalid: 'hold the last valid value for 100 ms, then declare the sensor failed',
        })),
        cable: { description: 'Shielded twisted pair, shield tied at the receiver', resistanceOhm: { value: 2, basis: 'datasheet' } },
        code: { name: sig.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') },
      };
    });
    d.realizations.push({ id, messageId: engine.messages.get(`${a.from.lru.name}.${a.out.key}`)!, bus, title: `{${bus}} · analog · ${id}`, frames: [], channels });
  }
}

/** The connector pins that carry this link at an LRU. */
function pinsOf(d: InstanceDesign, device: string, bus: string) {
  for (const c of d.connectors.filter((x) => x.dev === device)) {
    const own = Object.entries(c.pins).filter(([, pin]) => pin[1] === bus);
    if (own.length >= 2) return { connector: c.ref, high: own[0][0], low: own[1][0], ...(own[2] ? { shield: own[2][0] } : {}) };
  }
  return undefined;
}
