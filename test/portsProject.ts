import type { DeviceType, PortType, Project } from '../src/webview/model/types';

const port = (id: string, over: Partial<PortType>): PortType => ({ id, protocol: 'ARINC 429', ...over });
const type = (id: string, ...ports: PortType[]): DeviceType => ({ id, name: id, ports });

/** The project with LRUs whose descriptions say what their ports can do, none of them on a bus. N has no description. */
export function portsProject(p: Project): Project {
  const device = (id: string, typeId?: string) => ({ ...p.devices[0], id, uid: id, ports: [], typeId, interfaceRevision: undefined });
  return {
    ...p,
    deviceTypes: [
      type('TX', port('OUT', { direction: 'Transmit', rates: [100000] })),
      type('RX', port('IN', { direction: 'Receive', rates: [100000] })),
      type('SLOW', port('IN', { direction: 'Receive', rates: [12500] })),
      type('LOWTX', port('OUT', { direction: 'Transmit', rates: [12500] })),
      type('CANT', port('C', { protocol: 'CAN', direction: 'Bidirectional', rates: [500000] })),
    ],
    devices: [...p.devices, device('A', 'TX'), device('B', 'RX'), device('S', 'SLOW'), device('L', 'LOWTX'), device('C', 'CANT'), device('N'), device('A2', 'TX')],
  };
}
