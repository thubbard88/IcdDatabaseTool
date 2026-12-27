import { pathsByMessage } from '../../src/core/bindings/paths';
import { messagesAt } from '../../src/core/lookup';
import { addBinding, addConfiguration, addTarget } from '../../src/core/bindings/edit';
import type { Numbers } from '../../src/core/newNumbers';
import type { Project, SoftwareMapping } from '../../src/core/model/types';
import type { Ids } from './ids';

/** Names that other software has for a few signals: a hardware-in-the-loop rig, a flight test recorder and one configuration. */

const snake = (text: string) => text.replace(/[[\]]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const RECORDED = /\[(Left Sidestick Pitch|Left Sidestick Roll|Rudder Command|Left Aileron Position|Left Elevator Position|Engine 1 N1 Speed|Engine 2 N1 Speed|Radio Height|ADAHRS Airspeed)\]/;

const messageOf = (p: Project, signalId: string) => messagesAt(p, 'FDR-1').find((m) => m.signalIds.includes(signalId))!.id;

export function integration(start: Project, ids: Ids, mappings: SoftwareMapping[]): Project {
  let p = start;
  const numbers = { take: (prefix: string) => ids.of(prefix) } as unknown as Numbers;
  const change = (made: { project?: Project; refused?: string; id?: string }) => {
    if (made.refused) throw new Error(made.refused);
    p = made.project!;
    return made.id!;
  };
  const hil = change(addTarget(p, { key: 'hil', name: 'HIL rig', kind: 'software', names: 'target', description: 'Hardware in the loop rig of the flight control laboratory' }, numbers));
  const recorder = change(addTarget(p, { key: 'ftr', name: 'Flight test recorder', kind: 'observer', names: 'target', description: 'Recorder carried on test flights' }, numbers));
  const uid = (name: string) => p.devices.find((x) => x.id === name)!.uid!;
  const done = new Set<string>();
  for (const m of mappings) {
    const signal = p.signals.find((s) => s.id === m.signalId)!;
    if (!RECORDED.test(signal.name) || !m.frameId || m.device !== 'FCC-1' || done.has(signal.name)) continue;
    done.add(signal.name);
    const at = { device: uid(m.device), signalId: m.signalId, subscriptionId: m.subscriptionId!, frameId: m.frameId, port: m.port! };
    change(addBinding(p, { ...at, target: hil, path: `Rig.FCC1.In.${snake(signal.name)}` }, numbers));
    change(addBinding(p, { ...at, target: recorder, path: `FTR_${snake(signal.name).toUpperCase()}`, point: 'wire', sample: 'update' }, numbers));
  }
  if (!done.size) throw new Error('No signal got a rig name.');
  // The recorder takes the rudder position off FlexRay, so that unplugging that port is noticed.
  const rudder = p.signals.find((s) => s.name === '[Rudder Position]')!;
  const fdr = uid('FDR-1');
  const path = pathsByMessage(p, 'FDR-1', rudder.id, messageOf(p, rudder.id)).find((x) => x.bus === 'FR-FCS')!;
  change(addBinding(p, { device: fdr, signalId: rudder.id, subscriptionId: path.subscriptionId!, frameId: path.frameId, port: path.port!, target: recorder, path: 'FTR_RUDDER_POSITION_FLEXRAY', point: 'wire', sample: 'update' }, numbers));
  change(addConfiguration(p, { name: 'Iron bird, flight controls', default: 'hardware', lrus: Object.fromEntries(['FCC-1', 'FCC-2', 'PFD-1'].map((n) => [uid(n), 'ICD-TGT-0001'])), observers: [recorder] }, numbers));
  return p;
}
