import type { AnalogChannel, Device, Project } from '../../../../core/model/types';
import { scalingLine } from '../../analog';
import { connectionsOf, sentBy, type Path } from '../../connections';
import { encodingsOf } from '../../simulation/encodings';
import { gapText } from '../../simulation/gaps';
import { busByName, signalById } from '../../lookup';
import { once } from '../../once';
import { pathKey } from '../paths';
import { compare, sortedBy, type Add } from './diagnostics';
import { busId, carriersOf, liveRoute, lruOfName, portsOf } from './routes';
import type { Analog, Delivery, External, Frame, Lru } from './types';
import type { Value } from './values';

/** Step 8: the frames that software sends, what is delivered, and the ports at which real hardware takes part. */

export interface Plan { frames: Frame[]; deliveries: Delivery[]; external: External[] }

/** `variables` has the ID of the variable of each path that has one, by the key of the path. */
export function buildPlan(p: Project, values: Value[], lrus: Map<string, Lru>, variables: Map<string, string>, add: Add): Plan {
  const frames: Frame[] = [];
  const deliveries = new Map<string, Delivery>();
  const external = new Map<string, External>();
  const runs = (lru: string) => lrus.get(lru)!.runs;

  const atPorts = (lru: string, ports: string[], bus: string, direction: External['direction'], frame: string) => {
    for (const port of ports) {
      const key = JSON.stringify([lru, port, bus, direction]);
      const own = external.get(key) ?? { lru, port, bus, direction, frames: [] };
      external.set(key, own);
      if (!own.frames.includes(frame)) own.frames.push(frame);
    }
  };
  // At each end that is on, so that the cell of either says it.
  const noteUnscaled = (channel: AnalogChannel, lru: string) => {
    if (!scalingLine(channel)) add({ code: 'analog-not-encoded', level: 'warning', record: channel.id, lru, signal: channel.signalId, message: `${channel.id} is an analog channel with no scaling, so an adapter cannot convert it. State its two points under Analog I/O.` });
  };

  // The frames that software sends or receives, each with the first LRU that does.
  const inSoftware = new Map<string, { bus: string; lru: string }>();
  const use = (frame: string, bus: string, lru: string) => { if (!inSoftware.has(frame)) inSoftware.set(frame, { bus, lru }); };

  // What each LRU sends, once for each frame, however many receive it.
  const sent = new Map<string, { device: Device; lru: string; messageId: string }>();
  for (const v of values) {
    if (v.subscription !== undefined || runs(v.lru) === 'off') continue;
    for (const m of v.messages) sent.set(JSON.stringify([v.lru, m.id]), { device: v.device, lru: v.lru, messageId: m.id });
  }
  for (const { device, lru, messageId } of sent.values()) {
    for (const r of sentBy(p, messageId, device.id)) {
      const reaching = connectionsOf(p, messageId).routes.filter((x) => runs(lruOfName(p, x.receiver)) !== 'off')
        .flatMap((x) => x.paths.filter((path) => path.realization === r && path.from.some((e) => e.device === device.id)));
      const ports = portsOf(p, reaching.flatMap((x) => x.from), device);
      const bus = busId(p, r.bus);
      for (const c of carriersOf(p, r)) {
        if (runs(lru) === 'hardware') { if (reaching.length) atPorts(lru, ports, bus, 'sends', c.id); continue; }
        if (!reaching.length) {
          add({ code: 'frame-not-received', level: 'note', record: c.id, lru, message: `${device.id} sends ${c.id} on ${r.bus}, where nobody who is on receives it. It is left out.` });
          continue;
        }
        const fields = [...new Set(c.signals)].filter((s) => signalById(p, s)).sort(compare)
          .map((signal) => { const variable = variables.get(pathKey({ device: lru, signalId: signal, frameId: c.id })); return { signal, ...(variable ? { variable } : {}) }; });
        if (c.channel) noteUnscaled(c.channel, lru);
        else use(c.id, r.bus, lru);
        frames.push({ transmission: r.id, frame: c.id, ...analogOf(c.channel), lru, bus, ports, fields });
      }
    }
  }

  // What each subscription brings, by each frame at each port.
  for (const v of values) {
    const subscription = v.subscription;
    if (subscription === undefined || runs(v.lru) === 'off') continue;
    const route = liveRoute(p, v.messages[0].id, v.device.id, (name) => runs(lruOfName(p, name)) !== 'off');
    if (!route || (route.named.length && !route.sources.length)) continue;
    const sources = route.sources.map((name) => lruOfName(p, name));
    const publisher = sources.length === 1 ? sources[0] : undefined;
    const hardware = runs(v.lru) === 'hardware';
    for (const path of route.paths) {
      for (const c of carriersOf(p, path.realization)) {
        if (!c.signals.includes(v.signal.id)) continue;
        for (const port of portsOf(p, path.to, v.device)) {
          const d = delivery(p, deliveries, v, publisher, path, port, c.id, c.channel, hardware, hardware && sources.every((x) => runs(x) !== 'software'));
          const variable = variables.get(pathKey({ device: v.lru, signalId: v.signal.id, subscriptionId: subscription, frameId: c.id, port }));
          if (variable) d.writes.push({ signal: v.signal.id, variable });
          if (hardware) atPorts(v.lru, [port], d.bus, 'receives', c.id);
        }
        if (c.channel) noteUnscaled(c.channel, v.lru);
        if (!hardware && !c.channel) use(c.id, path.realization.bus, v.lru);
      }
    }
  }

  notEncoded(p, inSoftware, add);

  return {
    frames: sortedBy(frames, (f) => f.transmission, (f) => f.frame, (f) => f.lru),
    deliveries: sortedBy(deliveries.values(), (d) => d.subscription, (d) => d.transmission, (d) => d.frame, (d) => d.port).map((d) => ({ ...d, writes: sortedBy(d.writes, (w) => w.signal) })),
    external: sortedBy(external.values(), (e) => e.lru, (e) => e.port, (e) => e.bus, (e) => e.direction).map((e) => ({ ...e, frames: e.frames.sort(compare) })),
  };
}

/** The channel with its two points, where they make a line: the one the analog screens and the generated code use. */
function analogOf(c: AnalogChannel | undefined): Analog {
  if (!c) return {};
  const s = scalingLine(c) ? c.scaling! : undefined;
  return { channel: true, quantity: c.quantity, ...(s ? { scaling: { engLow: s.engLow, engHigh: s.engHigh, elecLow: s.elecLow, elecHigh: s.elecHigh } } : {}) };
}

/** Of each bus, by name. Naming a variable changes no design, so these stay from one name to the next. */
const encodings = once((_: Project) => new Map<string, ReturnType<typeof encodingsOf>>());
/** A frame whose layout the file for simulation does not have, as that file says it: an adapter cannot know which bits to fill. */
function notEncoded(p: Project, frames: Map<string, { bus: string; lru: string }>, add: Add): void {
  const buses = encodings(p);
  for (const [frame, { bus, lru }] of frames) {
    const own = busByName(p, bus);
    if (!own) continue;
    let encoding = buses.get(bus);
    if (!encoding) buses.set(bus, (encoding = encodingsOf(p, own)));
    const found = encoding(frame);
    if ('fields' in found) continue;
    const why = [gapText(found.code), ...found.reasons].join(' ');
    add({ code: 'frame-not-encoded', level: 'warning', record: frame, lru, message: `The file for simulation has no encoding for ${frame} on ${bus}. ${why} Take its layout from the Messages screen.` });
  }
}

function delivery(p: Project, all: Map<string, Delivery>, v: Value, publisher: string | undefined, path: Path, port: string, frame: string, channel: AnalogChannel | undefined, external: boolean, physical: boolean): Delivery {
  const r = path.realization;
  const key = JSON.stringify([v.subscription, r.id, r.bus, frame, port]);
  let own = all.get(key);
  if (!own) {
    all.set(key, (own = {
      subscription: v.subscription!, transmission: r.id, frame, ...analogOf(channel), lru: v.lru,
      ...(publisher ? { publisher } : {}), bus: busId(p, r.bus), port, writes: [], external, physical,
    }));
  }
  return own;
}
