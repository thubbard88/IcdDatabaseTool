import { copy, threeAdcs } from './fixtures';

/** FCC-1 to FCC-4 with an interface that has `inputs` inputs for air data. The subscriptions they have go to the first ones. */
export function withInputs(inputs = 2) {
  const s = threeAdcs();
  const d = copy(s.d);
  d.deviceTypes!.push({ id: 'ICD-LRU-0600', name: 'FCC-700', ports: [] });
  d.interfaces.push({ id: 'ICD-IFC-0600', revisions: [{
    id: 'ICD-IFC-0600-R1', label: '2.0', state: 'working', name: 'FCC-700 inputs', typeIds: ['ICD-LRU-0600'], outputs: [],
    inputs: Array.from({ length: inputs }, (_, i) => ({ id: `ICD-IFC-0600-I${i + 1}`, name: `Air data ${i + 1}`, accepts: [s.definition], required: i === 0, ports: [] })),
  }] });
  for (const id of s.fccs) {
    Object.assign(d.devices.find((x) => x.id === id)!, { typeId: 'ICD-LRU-0600', interfaceRevision: 'ICD-IFC-0600-R1' });
    d.subscriptions.filter((x) => x.device === id).forEach((x, i) => { x.input = `ICD-IFC-0600-I${i + 1}`; });
  }
  return { ...s, d };
}
