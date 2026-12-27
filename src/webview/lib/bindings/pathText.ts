import { namedDesign } from '../../../storage/names';
import type { Project } from '../../../core/model/types';
import { sendsBy } from '../connections';
import { busByName, deviceById } from '../lookup';
import { once } from '../once';
import { endpointsOf, sends } from '../ports';
import { withBusTypes } from '../../../core/protocols';
import { placeOf, type NameRecord, type SignalPath } from './paths';
import { carriersOf } from './resolve/routes';

/** A path in words: the port, the bus and the frame, as the page shows them wherever it names one. */

export interface PathWords {
  /** Where it is received, or every port that it may be sent by. */
  port: string;
  bus: string;
  /** "label 206", "0x18F", or the ID of a frame that has neither. Of an analog link, its channel. */
  frame: string;
  /** All three: "RX1 · A429-TX3 · label 206". */
  text: string;
  rateHz?: number;
  /** "bits 11 to 28 of 32". */
  bits?: string;
  encoding?: string;
}

const realizations = once((p: Project) => new Map(p.realizations.map((r) => [r.id, r])));
const known = once((_: Project) => new Map<string, PathWords>());

export function pathWords(p: Project, path: SignalPath): PathWords {
  const all = known(p);
  let own = all.get(path.key);
  if (!own) all.set(path.key, (own = wordsOf(p, path)));
  return own;
}
export const pathText = (p: Project, path: SignalPath): string => pathWords(p, path).text;

const channelCalled = (id: string): string => `channel ${id.slice(id.lastIndexOf('-') + 1)}`;
const frameCalled = (p: Project, bus: string, id: string, address: string | number | undefined): string =>
  (address === undefined || address === '' ? id : busByName(p, bus)?.protocol === 'ARINC 429' ? `label ${address}` : String(address));

/**
 * Where a name says it is, in the same words, also where that path is not in the design any more: then as much of it as
 * is known. Nothing for a name that says no path and has none.
 */
export function nameWhere(p: Project, x: NameRecord): string | undefined {
  const place = placeOf(p, x);
  if (place.at === 'path') return pathText(p, place.path);
  if (x.frameId === undefined) return x.unassigned ? 'not assigned to a path' : undefined;
  const said = (side: Project) => {
    const lru = side.devices.find((d) => (d.uid ?? d.id) === x.device) ?? deviceById(side, x.device);
    const port = x.port === undefined ? undefined : lru?.ports.find((y) => (y.id ?? y.name) === x.port)?.name;
    const found = withBusTypes(side.busTypes, () => side.realizations.flatMap((r) => carriersOf(side, r).filter((c) => c.id === x.frameId).map((c) => ({ r, c }))))[0];
    return { port, found: found && [port, found.r.bus, found.c.channel ? channelCalled(x.frameId!) : frameCalled(side, found.r.bus, x.frameId!, found.c.frame?.address)].filter(Boolean).join(' · ') };
  };
  const now = said(p);
  if (now.found) return now.found;
  // A frame that is gone is called by what it was at the last commit, with its ID, as that says which one was meant.
  const was = said(committedOf(p)).found;
  if (was) return `${was} (${x.frameId}), as last committed and not in the design now`;
  return [now.port, `frame ${x.frameId}, which is not in the design`].filter(Boolean).join(' · ');
}
const committedOf = once((p: Project): Project => ({ ...p, ...namedDesign(p.committed, undefined, p) }) as Project);

function wordsOf(p: Project, path: SignalPath): PathWords {
  const r = realizations(p).get(path.transmission);
  const device = p.devices.find((d) => (d.uid ?? d.id) === path.device) ?? deviceById(p, path.device);
  const port = path.subscriptionId !== undefined ? path.portName ?? path.port ?? ''
    : !r || !device ? '' : withBusTypes(p.busTypes, () => [...new Set(endpointsOf(p, device).filter((e) => e.bus === r.bus && sends(e) && sendsBy(p, device, e, r)).map((e) => e.name))].join(', '));
  const frame = r && carriersOf(p, r).find((c) => c.id === path.frameId)?.frame;
  const field = frame?.layout?.fields.find((x) => x.signalId === path.signalId);
  const called = path.channel ? channelCalled(path.frameId) : frameCalled(p, path.bus, path.frameId, frame?.address);
  const unit = frame?.layout?.unit;
  const first = field && field.start + frame!.layout!.origin;
  return {
    port, bus: path.bus, frame: called, text: [port, path.bus, called].filter(Boolean).join(' · '),
    ...(frame?.rateHz === undefined ? {} : { rateHz: frame.rateHz }),
    ...(field ? { bits: `${field.len === 1 ? `${unit} ${first}` : `${unit}s ${first} to ${first! + field.len - 1}`} of ${frame!.layout!.total}` } : {}),
    ...(field?.detail ? { encoding: field.detail } : {}),
  };
}
