import type { Draft } from '../src/webview/lib/addSignalFrames';
import { withProposals } from '../src/webview/lib/addSignalFrames';
import { newDraft } from '../src/webview/lib/addSignalReview';
import { addBus } from '../src/webview/lib/busEdit';
import { installType, saveType, wirePort } from '../src/webview/lib/interfaces';
import { portOf } from '../src/webview/lib/addSignalSetup';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { sampleProject } from '../src/webview/model/sample';
import type { DeviceType, PortType, Project } from '../src/webview/model/types';

/**
 * The acceptance case of issue #27: ADC-1 sends Probe Heater Current to FCC-A
 * and FCC-B over CAN-B, which carries nothing else.
 */

export const can = (id: string, change: Partial<PortType> = {}): PortType => ({ id, protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: [250_000, 500_000], ...change });
export const ADC: DeviceType = { id: 'ICD-LRU-0001', name: 'Air data computer', revision: 'A', ports: [can('CAN1'), can('CAN2'), { id: 'A429 TX3', protocol: 'ARINC 429', direction: 'Transmit', rates: [100_000] }] };
export const FCC: DeviceType = { id: 'ICD-LRU-0002', name: 'Flight Control Computer', partNumber: 'FCC-200', revision: 'B', ports: [can('CAN1'), can('CAN2')] };

export const wired = (p: Project, device: string, port: string, bus: string): Project => wirePort(p, portOf(p, device, port)!, bus);

/** Everything exists. `without` leaves a CAN2 port unwired. */
export function hardware({ without = [] as string[], adc = ADC, fcc = FCC } = {}): Project {
  let p = saveType(saveType(sampleProject(), adc), fcc);
  p = addBus(p, 'CAN-B', 'CAN');
  p = installType(p, 'ADC-1', adc.id);
  for (const d of ['FCC-A', 'FCC-B']) p = setDeviceSampling(installType(p, d, fcc.id), d, { method: 'zoh', rateHz: 100 });
  for (const d of ['ADC-1', 'FCC-A', 'FCC-B']) if (!without.includes(d)) p = wired(p, d, 'CAN2', 'CAN-B');
  return p;
}

export const SPEC = {
  name: 'Probe Heater Current', description: 'Current drawn by the pitot probe heater.', type: 'float' as const, unit: 'A', min: '0', max: '25', resolution: '0.1',
  bandwidthHz: '2', update: 'periodic' as const, rateHz: '20', latencyMs: '80', endToEndMs: '100', staleMs: '150', valueOnLoss: 'Mark invalid', owner: 'Air Data', requirements: 'AD-REQ-018',
};

/** Steps 1 and 2 as the fixture has them. */
export function logical(p: Project): Draft {
  const d = newDraft(p);
  return { ...d, signal: { ...d.signal, ...SPEC }, message: { ...d.message, mode: 'new', name: 'Probe_Health', subsystem: 'air', publisher: 'ADC-1', receivers: ['FCC-A', 'FCC-B'] } };
}

export const FIELD = { address: '0x190', rateHz: '20', payloadBytes: '1', raw: 'u8' as const, start: '0', width: '8', scale: '0.1', offset: '0', invalid: '255', reserved: '251-254' };

/** All steps filled in. */
export function complete(p: Project, d: Draft = logical(p)): Draft {
  const next = withProposals(p, d);
  return { ...next, assignments: { ...next.assignments, 'CAN-B': { ...next.assignments['CAN-B'], ...FIELD } } };
}
