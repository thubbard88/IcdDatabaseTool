import { editRecords } from '../src/core/editRecords';
import type { Project } from '../src/core/model/types';
import { withBlocks } from './blocks/fixture';
import { puffin } from './puffin';

/** The sample aircraft Puffin with something of every kind that a spreadsheet does not hold. */
export async function everything(): Promise<Project> {
  const got = editRecords(await puffin(), (d) => {
    const next = structuredClone(d);
    const adu = next.devices.find((x) => x.name === 'ADU-L')!;
    const pfd = next.devices.find((x) => x.name === 'PFD-1')!;
    // A bus type, a connector type and a sampling method of the project's own, each in use.
    next.busTypes = [{ name: 'Own bus', base: 'CAN', settings: [], color: '#6cb0ff', fill: '#1f2126' }];
    next.buses.push({ id: 'ICD-BUS-900002', name: 'OWN-1', code: 'OWN-1', protocol: 'Own bus', kind: 'Own bus', settings: [], color: '#6cb0ff', fill: '#1f2126', diagram: { kind: 'bar', x: 0, y: 0, w: 400 } });
    adu.ports.push({ id: 'P9', name: 'OWN', bus: 'ICD-BUS-900002' });
    const sent = next.realizations.find((x) => next.messages.some((m) => m.id === x.messageId && m.publisher === adu.id))!;
    next.realizations.push({ ...structuredClone(sent), id: 'ICD-PHY-900002', bus: 'ICD-BUS-900002', port: 'P9', frames: sent.frames.map((f, i) => ({ ...f, id: `ICD-PHY-900002-F${i + 1}` })) });
    next.deviceTypes![0].ports.push({ id: 'OWN1', protocol: 'Own bus' });
    next.connectorTypes = [{ id: 'own-4', label: 'Own 4', family: 'Custom', standard: '', shape: 'rect', rows: [4], labels: 'numbers' }];
    next.connectors = [{ dev: adu.id, ref: 'J1', type: 'own-4', gender: 'pin', pins: { '1': ['PWR', '', '', '', ''] } }];
    next.samplingMethods = [{ id: 'own-mean', label: 'Own mean', summary: 'Mean of two', delay: { nominal: 0.5, worst: 1 }, error: { order: 1, nominal: 0.5, worst: 1 }, custom: true }];
    pfd.sampling = { method: 'own-mean', rateHz: 50 };
    adu.code = 'AIRDATA-L';
    // Drawing, and names of requirement IDs.
    next.subsystems[0].collapsed = true;
    // A layout that belongs to no frame.
    const on = next.realizations.find((x) => x.frames.some((f) => f.layout) || x.encodingId !== undefined)!;
    on.unassignedLayout = { unit: 'bit', total: 8, perRow: 8, major: 0, reversed: false, origin: 0, colLeft: '', colRight: '', tickNote: '', fields: [] };
    // What a unit needs by its description, its strapped ID, and why released hardware changed.
    const ifc = next.interfaces.find((x) => x.revisions.some((r) => r.state === 'working' && r.inputs.length))!.revisions.find((r) => r.state === 'working' && r.inputs.length)!;
    const signalId = next.definitions.find((x) => x.revisions.some((r) => r.id === ifc.inputs[0].accepts[0]))!.revisions[0].signalIds[0];
    Object.assign(ifc.inputs[0], { minRateHz: 5, timeoutMs: 200, resolution: [{ signalId, value: 1 }], configurable: ['address'] });
    pfd.strapped = [{ input: ifc.inputs[0].id, address: '0203' }];
    next.deviceTypes![0].portChanges = [{ text: 'A port was added', reason: 'New harness' }];
    // Where records came from.
    next.signals[0].libraryIds = ['example-1/ICD-SIG-0001'];
    next.deviceTypes![0].libraryIds = ['example-1/ICD-LRU-0001'];
    next.definitions[0].revisions[0].origin = { id: 'example-1/ICD-DEF-0001-R1', label: '1.0', supplier: 'Example Avionics', hash: 'abc' };
    // A flight software variable of a discrete.
    const link = next.discreteLinks[0];
    next.mappings.push({ device: next.devices.find((x) => x.id === link.from)!.id, signalId: '', type: '', requirement: '', discreteId: link.discretes[0].id, variable: 'gear_down' });
    // How many independent sources a display needs.
    next.sourceNeeds = [{ id: 'ICD-SRC-0001-0001', signalId: next.signals[0].id, receiver: pfd.id, nominal: 2, minimum: 1 }];
    return { design: next, problems: [], notes: [] };
  });
  const p = got.project;
  const [signal] = p.signals;
  return {
    // Software as blocks, with their types, places and settings.
    ...withBlocks(p),
    library: { namespace: 'example-123456', supplier: 'Example Avionics' },
    approvals: ['Systems approval'],
    approvalRecords: [{ role: 'Systems approval', name: 'A. Reviewer', date: '2026-01-02', revision: 'r2', checksum: 'abc' }],
    missingApprovals: 'block',
    dispositions: [{ finding: 'x:y', item: signal.name, text: 'A warning', evidence: 'e', reason: 'Accepted for test', reviewer: 'A. Reviewer', date: '2026-01-02' }],
    commitDraft: 'Not committed yet',
    symbolLists: [{ id: p.signalBindings![0].target, file: 'names.txt', read: '2026-01-02T00:00:00Z', symbols: [{ name: 'a.b' }] }],
  };
}
