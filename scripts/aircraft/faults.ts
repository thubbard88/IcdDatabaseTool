import type { InstanceDesign } from '../../src/core/instances/types';
import type { Project } from '../../src/core/model/types';
import { pinName } from './names';
import { edit } from './release';

/** Problems left in on purpose, one of each kind, for the Checks screen to find. README.md of the data folder lists them. */

const found = <T>(x: T | undefined, what: string): T => { if (x === undefined) throw new Error(`No ${what}.`); return x; };

export function faults(p: Project): Project {
  return edit(p, (d: InstanceDesign) => {
    const device = (name: string) => found(d.devices.find((x) => x.name === name), name);
    const bus = (name: string) => found(d.buses.find((x) => x.name === name), name);
    const signal = (name: string) => found(d.signals.find((x) => x.name === `[${name}]`), name);
    const frameOf = (id: string) => found(d.definitions.flatMap((x) => x.revisions).flatMap((x) => x.encodings).flatMap((x) => x.frames).find((x) => x.id === id), id);
    const sends = (lru: string, busName: string, definition: string) => {
      const messages = d.messages.filter((m) => m.publisher === device(lru).id && d.definitions.some((x) => x.revisions.some((r) => r.id === m.definition && r.name === definition)));
      return found(d.realizations.find((r) => r.bus === bus(busName).id && messages.some((m) => m.id === r.messageId)), `${definition} of ${lru} on ${busName}`);
    };

    // 1. A signal that is late: it is asked for sooner than its message is sent.
    signal('Flap Surface Position').latencyMs = 10;

    // 2. A need without a source: the first officer's display is no longer given a radio altimeter.
    const height = sends('RA-1', 'A429-RA1', 'RA_Height').messageId;
    const lost = found(d.subscriptions.find((x) => x.messageId === height && x.device === device('PFD-2').id), 'radio height of PFD-2');
    d.subscriptions = d.subscriptions.filter((x) => x !== lost);
    d.mappings = d.mappings.filter((m) => m.subscriptionId !== lost.id);

    // 3. A bus over its load limit: a tighter limit on the FlexRay bus, to keep room for growth.
    const flexray = bus('FR-FCS');
    flexray.loadLimitPct = 25;
    flexray.settings = flexray.settings.map(([k, v]) => [k, k === 'Load limit' ? '25%' : v]);

    // 4. An encoding that is too coarse for the signal.
    signal('Cabin Altitude').resolution = '1';

    // 5. Two frames with one identifier on one bus.
    const quantity = sends('FQMS-1', 'CAN-FUEL', 'FQMS_Quantity');
    const pumps = sends('FPC-1', 'CAN-FUEL', 'FPC_Pumps');
    pumps.frames[0].address = quantity.frames[0].address ?? frameOf(quantity.frames[0].of!).address;

    // 6. A signal name on two pins of one connector.
    const connector = found(d.connectors.find((c) => c.dev === device('LGCU-1').id), 'connector of LGCU-1');
    const [first, second] = Object.values(connector.pins);
    second[0] = first[0];

    // A path that is lost while the other one still brings the message: the recorder's FlexRay port is unplugged.
    found(device('FDR-1').ports.find((x) => x.bus === bus('FR-FCS').id), 'FlexRay port of FDR-1').bus = '';

    // A port without pins.
    const open = device('CMS-1');
    d.connectors = d.connectors.filter((c) => c.dev !== open.id);

    // A software variable that is missing.
    const one = found(d.mappings.find((m) => m.device === device('PFD-2').id && m.variable === `out.${pinName('Display Barometric Setting').toLowerCase().replace(/^_|_$/g, '')}`), 'variable of PFD-2');
    d.mappings = d.mappings.filter((m) => m !== one);
  });
}
