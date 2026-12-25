import type { Project } from '../../model/types';
import { sendsBy } from '../connections';
import { busByName, deviceById } from '../lookup';
import { once } from '../once';
import { endpointsOf, sends } from '../ports';
import { withBusTypes } from '../protocols';
import type { SignalPath } from './paths';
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

function wordsOf(p: Project, path: SignalPath): PathWords {
  const r = realizations(p).get(path.transmission);
  const device = p.devices.find((d) => (d.uid ?? d.id) === path.device) ?? deviceById(p, path.device);
  const port = path.subscriptionId !== undefined ? path.portName ?? path.port ?? ''
    : !r || !device ? '' : withBusTypes(p.busTypes, () => [...new Set(endpointsOf(p, device).filter((e) => e.bus === r.bus && sends(e) && sendsBy(p, device, e, r)).map((e) => e.name))].join(', '));
  const frame = r && carriersOf(p, r).find((c) => c.id === path.frameId)?.frame;
  const field = frame?.layout?.fields.find((x) => x.signalId === path.signalId);
  const called = path.channel ? `channel ${path.frameId.slice(path.frameId.lastIndexOf('-') + 1)}`
    : frame?.address === undefined || frame.address === '' ? path.frameId
      : busByName(p, path.bus)?.protocol === 'ARINC 429' ? `label ${frame.address}` : String(frame.address);
  const unit = frame?.layout?.unit;
  const first = field && field.start + frame!.layout!.origin;
  return {
    port, bus: path.bus, frame: called, text: [port, path.bus, called].filter(Boolean).join(' · '),
    ...(frame?.rateHz === undefined ? {} : { rateHz: frame.rateHz }),
    ...(field ? { bits: `${field.len === 1 ? `${unit} ${first}` : `${unit}s ${first} to ${first! + field.len - 1}`} of ${frame!.layout!.total}` } : {}),
    ...(field?.detail ? { encoding: field.detail } : {}),
  };
}
