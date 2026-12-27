import { designOfStored, keptToShow, withDesign } from '../../src/core/stored/records';
import type { Project } from '../../src/core/model/types';
import { analogLinks } from './analog';
import { backups } from './backups';
import { busRecord, typeRecords } from './buses';
import { discreteLinks } from './discretes';
import { engine } from './engine';
import { faults } from './faults';
import type { Ids } from './ids';
import { integration } from './integration';
import { layout } from './layout';
import { connectors } from './pins';
import { plan, signalsOf } from './plan';
import { commit, designOf, edit, releaseAll } from './release';
import { signalRecord } from './signals';
import { softwareMappings } from './software';
import { avionics } from './systems/avionics';
import { flight, pedalLinks } from './systems/flight';
import { navigation, vanes } from './systems/navigation';
import { powerplant } from './systems/powerplant';
import { utility } from './systems/utility';

const SUBSYSTEMS: Record<string, string> = {
  nav: 'Air data and navigation', apu: 'Auxiliary power', fuel: 'Fuel', fire: 'Fire protection', electrical: 'Electrical power', hydraulics: 'Hydraulics', gear: 'Landing gear and brakes',
  bleed: 'Bleed air', cabin: 'Cabin and environment', ice: 'Ice and rain protection', displays: 'Displays', fms: 'Flight management and autopilot', comms: 'Communications',
  surveillance: 'Surveillance', maintenance: 'Maintenance and recording',
};

/** A message of the start data that new LRUs listen to, so that the old and the new are one aircraft. */
const LISTENS = { message: 'ICD-MSG-0170', bus: 'ETH-AV1', input: 'EICAS crew alerts', lrus: ['CMC-1', 'FDR-1'] };

export function story(start: Project, ids: Ids): Project {
  const all = plan([[navigation, flight, powerplant], [utility, avionics]], [...vanes, ...pedalLinks], LISTENS.lrus.map((lru) => ({ lru, bus: LISTENS.bus })));
  const d = designOf(start);
  d.signals.push(...[...signalsOf(all.units).values()].map((x) => signalRecord(x.sig, ids)));
  for (const u of all.units) {
    if (d.subsystems.some((s) => s.id === u.subsystem)) continue;
    if (!SUBSYSTEMS[u.subsystem]) throw new Error(`The subsystem ${u.subsystem} has no name.`);
    d.subsystems.push({ id: u.subsystem, name: SUBSYSTEMS[u.subsystem] });
  }
  d.buses.push(...all.buses.filter((name) => !d.buses.some((b) => b.name === name)).map((name) => busRecord(name, ids)));
  d.deviceTypes = [...(d.deviceTypes ?? []), ...typeRecords(all, ids)];
  const e = engine(d, all, ids);
  const stored = () => structuredClone(designOfStored(keptToShow(p)));
  const step = (hour: number, message: string) => {
    p = commit(withDesign(p, e.design()), hour, message);
    e.set(stored());
  };
  let p = start;

  e.describe(all.units);
  step(7, 'Add the signals, buses and LRU descriptions of the full aircraft');

  const stage = (n: number) => [...all.lrus.values()].filter((x) => x.stage === n);
  e.installAll(stage(0));
  step(8, 'Install air data and inertial, flight controls and powerplant');

  e.installAll(stage(1));
  for (const lru of LISTENS.lrus) e.listen(lru, LISTENS.message, LISTENS.input, LISTENS.bus);
  layout(e.design(), all, (lru) => e.devices.get(lru)!);
  step(9, 'Install aircraft systems and avionics, and let maintenance and the recorder hear the crew alerts');

  const next = e.design();
  const have = (lru: string) => e.devices.has(lru);
  connectors(next, e, all, have);
  analogLinks(next, e, all, ids, have);
  discreteLinks(next, e, all, ids);
  p = withDesign(p, next);
  const programs = [...all.lrus.values()].filter((x) => x.unit.software).map((x) => x.lru.name);
  const mappings = softwareMappings(p, designOf(p), programs);
  p = edit(p, (x) => {
    const id = (name: string) => x.devices.find((y) => y.name === name)!.id;
    x.mappings.push(...mappings.map((m) => ({ ...m, device: id(m.device) })));
  });
  p = commit(p, 10, 'Add pins, analog and discrete wiring and software variables');
  p = releaseAll(p, '3.0', 11);
  p = integration(p, ids, mappings);
  p = faults(p);
  p = commit(p, 12, 'After release 3.0: start the next round of changes');
  p = backups(p, ids);
  return commit(p, 13, 'Add a backup fuel quantity computer and a backup radio altimeter on CAN-B and ARINC 429, with a test command back over CAN');
}
