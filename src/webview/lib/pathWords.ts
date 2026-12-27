import type { Design } from '../../core/model/types';
import { frameAddress } from './frames';

/** The physical path of a name, in words: "CAN-A 0x18F". */

const tables = new WeakMap<Design, Map<string, { bus: string; text: string }>>();
/** Every frame and analog channel of a design, in either form: buses by name or by ID. */
function framesOf(d: Design): Map<string, { bus: string; text: string }> {
  const had = tables.get(d);
  if (had) return had;
  const out = new Map<string, { bus: string; text: string }>();
  const buses = new Map(d.buses.flatMap((b) => [[b.name, b], [b.id, b]] as const));
  for (const r of d.realizations) {
    const bus = buses.get(r.bus);
    const name = bus?.name ?? r.bus;
    for (const f of r.frames) out.set(f.id, { bus: r.bus, text: `${name} ${frameAddress(bus, f) ?? f.label ?? f.id}` });
    for (const c of r.channels ?? []) out.set(c.id, { bus: r.bus, text: `${name} ${c.id}` });
  }
  tables.set(d, out);
  return out;
}

/** What a frame or an analog channel is called, or undefined where the design has none with this ID. */
export const frameName = (d: Design, frameId: string): string | undefined => framesOf(d).get(frameId)?.text;

/** The path that a record says. The port is named only where the LRU is wired to that bus at several. */
export function pathName(d: Design, x: { device?: string; frameId?: string; port?: string; unassigned?: unknown }): string | undefined {
  if (x.unassigned !== undefined) return 'Not assigned';
  if (x.frameId === undefined) return undefined;
  const at = framesOf(d).get(x.frameId);
  if (!at) return x.frameId;
  const ports = d.devices.find((y) => (y.uid ?? y.id) === x.device)?.ports.filter((y) => y.bus === at.bus) ?? [];
  const port = ports.length > 1 ? ports.find((y) => y.id === x.port)?.name : undefined;
  return port ? `${at.text}, port ${port}` : at.text;
}
