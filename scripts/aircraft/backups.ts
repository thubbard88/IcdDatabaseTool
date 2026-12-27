import { withDesign } from '../../src/core/stored/records';
import { publishDefinition, transmit, wire } from '../../src/core/instances/installations';
import { subscribe } from '../../src/core/instances/subscriptions';
import type { Edited, InstanceDesign } from '../../src/core/instances/types';
import { pathsByMessage } from '../../src/core/bindings/paths';
import type { Project, SoftwareMapping } from '../../src/core/model/types';
import { busRecord, typeRecords } from './buses';
import { engine } from './engine';
import type { Ids } from './ids';
import { protocolOf } from './names';
import { addPins, connectors } from './pins';
import { plan, signalsOf, type Wire } from './plan';
import { designOf, edit } from './release';
import { signalRecord } from './signals';
import { backup, command, testCommand } from './systems/backup';

/**
 * The backup fuel quantity computer and radio altimeter, and their four receivers among the LRUs of the start data.
 * These have no description, so they get ports, wires and receivers directly, as on the screens.
 */

/** The two messages, by LRU and output. */
const SENT = ['FQC-1.Quantity', 'RA-3.Height'];

/** New ports of a type of the start data: name, direction, and the bus each is wired to at every LRU that gets it. */
const PORTS: { type: string; port: string; direction: 'Bidirectional' | 'Receive'; bus: string }[] = [
  { type: 'ICD-LRU-0002', port: 'CAN2', direction: 'Bidirectional', bus: 'CAN-B' },
  { type: 'ICD-LRU-0002', port: 'A429 RX1', direction: 'Receive', bus: 'A429-RA3' },
  { type: 'ICD-LRU-0002', port: 'A429 RX2', direction: 'Receive', bus: 'A429-FQC' },
  { type: 'ICD-LRU-0003', port: 'CAN2', direction: 'Receive', bus: 'CAN-B' },
  { type: 'ICD-LRU-0003', port: 'A429 RX2', direction: 'Receive', bus: 'A429-FQC' },
  { type: 'ICD-LRU-0003', port: 'A429 RX3', direction: 'Receive', bus: 'A429-RA3' },
  { type: 'ICD-LRU-0004', port: 'CAN3', direction: 'Bidirectional', bus: 'CAN-B' },
  { type: 'ICD-LRU-0004', port: 'A429 RX1', direction: 'Receive', bus: 'A429-FQC' },
  { type: 'ICD-LRU-0004', port: 'A429 RX2', direction: 'Receive', bus: 'A429-RA3' },
];
const RECEIVERS = ['FCC-A', 'FCC-B', 'EICAS', 'DCU'];

/** Names in the software of EICAS and both flight control computers: <lru>_<name>_<path>. */
const NAMES: Record<string, string> = {
  'Backup Fuel Left Tank Quantity': 'fuel_qty_left', 'Backup Fuel Right Tank Quantity': 'fuel_qty_right', 'Backup Fuel Total Quantity': 'fuel_qty_total',
  'Backup Fuel Temperature': 'fuel_temp', 'Backup Fuel Low Level': 'fuel_low_level', 'Backup Radio Height': 'ra_height', 'Backup Radio Height Rate': 'ra_height_rate',
  'Backup Decision Height': 'ra_decision_height', 'Backup Radio Height Valid': 'ra_valid', 'Backup Radio Altimeter Self Test': 'ra_self_test',
};
const PROGRAMS: [lru: string, prefix: string][] = [['EICAS', 'eicas'], ['FCC-A', 'fcc'], ['FCC-B', 'fcc']];

export function backups(start: Project, ids: Ids): Project {
  const all = plan([[backup]], []);
  const d = designOf(start);
  const signals = [...signalsOf([...all.units, command]).values()];
  for (const x of signals) if (d.signals.some((s) => s.name === `[${x.sig.name}]`)) throw new Error(`[${x.sig.name}] is taken.`);
  d.signals.push(...signals.map((x) => signalRecord(x.sig, ids)));
  d.buses.push(...all.buses.map((name) => busRecord(name, ids)));
  d.deviceTypes = [...d.deviceTypes!, ...typeRecords(all, ids)];
  const below = Math.max(...d.devices.map((x) => x.diagram!.y + 88), ...d.buses.flatMap((b) => (b.diagram.kind === 'link' || all.buses.includes(b.name) ? [] : [b.diagram.y + 40])));

  const e = engine(d, all, ids);
  e.describe(all.units);
  e.define(command, command.outs[0]);
  e.installAll([...all.lrus.values()]);

  let next: InstanceDesign = e.design();
  const change = (made: Edited, what: string) => {
    if (made.problems.length) throw new Error(`${what}: ${made.problems.join(' ')}`);
    next = made.design;
  };
  const device = (name: string) => next.devices.find((x) => x.name === name)!;
  for (const x of PORTS) next.deviceTypes!.find((t) => t.id === x.type)!.ports.push({
    id: x.port, protocol: protocolOf(x.bus), direction: x.direction,
    ...(protocolOf(x.bus) === 'CAN' ? { variant: 'Classic CAN 2.0', rates: [500_000] } : { rates: [100_000] }),
  });
  const added = new Map<string, Wire[]>();
  for (const name of RECEIVERS) for (const x of PORTS.filter((y) => y.type === device(name).typeId)) {
    const own = device(name);
    const id = `P${Math.max(...own.ports.map((p) => Number(p.id.slice(1)))) + 1}`;
    own.ports.push({ id, name: x.port, bus: '', portId: x.port });
    change(wire(next, own.id, id, e.busId(x.bus)), `${name} ${x.port}`);
    (added.get(name) ?? added.set(name, []).get(name)!).push({ bus: x.bus, sends: false, port: x.port });
  }

  // The command goes back to RA-3 on the port that it sends on.
  const sender = device('FCC-A');
  const [made] = next.definitions.slice(-1);
  change(publishDefinition(next, sender.id, made.revisions[0].id, ids.newId), 'the test command');
  const sent = next.messages.at(-1)!.id;
  change(transmit(next, sent, { bus: e.busId('CAN-B'), port: sender.ports.find((p) => p.name === 'CAN2')!.id, encodingId: made.revisions[0].encodings[0].id }, ids.newId), 'the test command on CAN-B');
  const realization = next.realizations.at(-1)!;
  realization.title = `{${realization.bus}} · FCC_Backup_RA_Command from FCC-A · ${realization.id}`;
  e.set(next);
  e.listen('RA-3', sent, 'Self test command', 'CAN-B');
  next = e.design();

  for (const lru of RECEIVERS) for (const out of SENT) change(subscribe(next, { messageId: e.messages.get(out)!, device: device(lru).id }), `${lru} ${out}`);

  e.set(next);
  connectors(next, e, all, (lru) => e.devices.has(lru));
  for (const [name, wires] of added) addPins(next, e, all, device(name).id, wires);
  for (const [i, name] of ['FQC-1', 'RA-3'].entries()) device(name).diagram = { x: 160 + i * 256, y: below + 56 };
  all.buses.forEach((name, i) => { next.buses.find((b) => b.name === name)!.diagram = { kind: 'bar', x: 160, y: below + 56 + 144 + i * 56, w: 1224 }; });
  const p = withDesign(start, next);

  const mappings: SoftwareMapping[] = [];
  const messages = SENT.map((x) => e.messages.get(x)!);
  for (const [lru, prefix] of PROGRAMS) for (const message of messages) for (const signalId of p.messages.find((m) => m.id === message)!.signalIds) {
    const signal = p.signals.find((s) => s.id === signalId)!;
    const short = NAMES[signal.name.slice(1, -1)];
    const paths = pathsByMessage(p, lru, signalId, message).filter((x) => x.messageId === message);
    if (paths.length !== 2) throw new Error(`${signal.name} reaches ${lru} on ${paths.length} paths.`);
    for (const path of paths) mappings.push({
      device: lru, signalId, variable: `${prefix}_${short}_${path.bus.startsWith('CAN') ? 'can' : 'a429'}`,
      type: signal.name === '[Backup Fuel Low Level]' ? 'uint8' : signal.type === 'bool' ? 'boolean' : 'float32', ...(signal.unit ? { unit: signal.unit } : {}), requirement: '',
      subscriptionId: path.subscriptionId, frameId: path.frameId, port: path.port,
    });
  }
  const asked = p.signals.find((s) => s.name === `[${testCommand[0].name}]`)!;
  mappings.push({ device: 'FCC-A', signalId: asked.id, variable: 'fcc_ra3_test_command', type: 'boolean', requirement: '' });
  return edit(p, (x) => {
    const id = (name: string) => x.devices.find((y) => y.name === name)!.id;
    x.mappings.push(...mappings.map((m) => ({ ...m, device: id(m.device) })));
  });
}
