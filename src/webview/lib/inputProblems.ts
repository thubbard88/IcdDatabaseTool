import type { Project } from '../../core/model/types';
import type { ScreenId } from './checks';
import { analogEndFaults, bandwidthFaults, bitRateFaults, delayFaults, errorFaults, faultSentence, frameFaults, framingFaults, inputLimitFaults, limitFaults, loadLimitFaults, maxRateFaults, payloadLimitFaults, samplingFaults, type InputFault } from './inputFaults';
import { frameName } from './frames';
import { stereotypeOf } from '../../core/protocols/custom';
import type { Target } from './router';
import { busByName } from './routing';
import { realizationText } from './sources';

/** A number in the project that nothing may be worked out from, with the place where it is put right. */
export interface InputProblem {
  /** The record and the field, for the identity of the finding. */
  about: string;
  item: string;
  /** ID of the realization that `item` names. */
  record?: string;
  text: string;
  where: ScreenId;
  param?: string;
  target?: Target;
  devices: string[];
}

/** Every number the forms would refuse and that would spoil a delay, a load or an error. */
export function inputProblems(p: Project): InputProblem[] {
  const out: InputProblem[] = [];
  const add = (id: string, faults: InputFault[], at: Omit<InputProblem, 'about' | 'text' | 'devices'> & { devices?: string[] }) => {
    for (const x of faults) out.push({ devices: [], ...at, about: `${id}/${x.field}`, text: faultSentence(x) });
  };
  for (const r of p.realizations) {
    const bus = busByName(p, r.bus);
    for (const f of r.frames) {
      const name = bus && frameName(bus, f);
      // The rate and the payload size have rules of their own.
      add(f.id, frameFaults(f, name ? `${name} (${f.id})` : f.id).filter((x) => x.field === 'jitterMs' || x.field === 'priority'), { item: realizationText(p, r), record: r.id, where: 'messages', param: r.messageId, target: { realization: r.id, frame: f.id } });
    }
    for (const c of r.channels ?? []) {
      for (const [side, e] of [['source', c.source] as const, ...c.receivers.map((x) => ['receiver', x] as const)]) {
        add(`${c.id}/${side}/${e.device}`, analogEndFaults(e), { item: `${p.signals.find((s) => s.id === c.signalId)?.name ?? c.id} on ${r.bus}`, where: 'analog', param: r.bus, target: { realization: r.id, channel: c.id }, devices: [e.device] });
      }
    }
  }
  for (const m of p.samplingMethods ?? []) add(m.id, [...delayFaults(m), ...errorFaults(m)], { item: `Sampling method ${m.label}`, where: 'timing', target: { tab: 'sampling' }, devices: p.devices.filter((d) => d.sampling?.method === m.id).map((d) => d.id) });
  for (const d of p.devices) add(d.id, samplingFaults(d), { item: d.id, where: 'devices', param: d.id, devices: [d.id] });
  // A retired signal cannot be changed any more.
  for (const s of p.signals.filter((x) => !x.retiredBy)) add(s.id, [...limitFaults(s), ...bandwidthFaults(s), ...maxRateFaults(s)], { item: s.name, where: 'signals', param: s.id });
  for (const b of p.buses) add(b.name, [...bitRateFaults(b), ...loadLimitFaults(b)], { item: b.name, where: 'buses', param: b.name });
  for (const r of p.records?.interfaces.flatMap((x) => x.revisions) ?? []) for (const i of r.inputs) add(i.id, inputLimitFaults(i), { item: `${r.name} ${r.label}`, where: 'descriptions', target: { type: r.typeIds[0], tab: 'needs' } });
  // A type that follows a protocol takes its framing from there.
  for (const t of (p.busTypes ?? []).filter((x) => stereotypeOf(x.base))) add(`type ${t.name}`, [...framingFaults(t), ...payloadLimitFaults(t)], { item: `Bus type ${t.name}`, where: 'buses' });
  return out;
}
