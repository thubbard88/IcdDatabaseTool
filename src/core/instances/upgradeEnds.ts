import { analogChecks } from '../analogChecks';
import { missingLevels } from '../checks/discretes';
import { same } from '../diff';
import { compareLimits } from '../discreteLevels';
import { withBusTypes } from '../protocols';
import { list } from '../routing';
import { refTo } from '../stored/names';
import { hardwareOf, linkRead, usesHardware } from './hardware';
import { fieldText, placesOf, valuesAt, type Place } from './hardwareUse';
import { asProject } from './sharedEdit';
import type { InstanceDesign, StoredLink } from './types';
import { deviceName } from './values';

/** Who is at the other end of hardware that an upgrade changes, and whether the two still fit (issue 408). */

export interface OtherEnd {
  /** Of the LRU whose value changes. */
  device: string;
  text: string;
  /** Undefined where a value is not stated, or cannot be read. */
  fits?: boolean;
}
interface Turned { place: Place; /** The labels of the values that differ, without those that say who is meant. */ labels: string[] }

/** Discretes and analog ends of these LRUs that have another value after an edit. */
function turned(before: InstanceDesign, after: InstanceDesign, devices: readonly string[]): Turned[] {
  if (!usesHardware(before) && !usesHardware(after)) return [];
  const ids = new Set(devices);
  const [a, b] = [hardwareOf(before), hardwareOf(after)];
  const had = new Map(placesOf(before, ids).map((x) => [x.at, x]));
  return placesOf(after, ids).flatMap((y): Turned[] => {
    const x = had.get(y.at);
    if (!x || y.kind === 'connector' || (!x.use && !y.use)) return [];
    const [was, is] = [valuesAt(a, x), valuesAt(b, y)];
    const part = y.use && b.unit(refTo(y.device))?.part(y.use.of, y.kind);
    const fields = [...new Set([...was.keys(), ...is.keys()])].filter((f) => f !== 'pins' && f !== 'port' && !same(was.get(f) ?? '', is.get(f) ?? ''));
    return fields.length ? [{ place: y, labels: [...new Set(fields.map((f) => (part ? fieldText(part, f) : f)))] }] : [];
  });
}
const linkOf = (d: InstanceDesign, x: Place) => d.discreteLinks.find((l) => `discreteLinks/${l.bus}/${x.side}` === x.at);
const channelOf = (x: Place) => x.at.split('/').slice(1, 3) as [realization: string, channel: string];
/** The other ends, as the records name them. */
function endsOf(d: InstanceDesign, x: Place): string[] {
  if (x.kind === 'discrete') { const l = x.record as StoredLink; return [x.side === 'source' ? l.to : l.from]; }
  const c = d.realizations.find((r) => r.id === channelOf(x)[0])?.channels?.find((y) => y.id === channelOf(x)[1]);
  return !c ? [] : x.side === 'source' ? c.receivers.map((r) => r.device) : [c.source.device];
}

/** The receivers of what each LRU sends by a wire of its own, where a value of it changes. By InstalledDevice.id. */
export function wiredReceivers(before: InstanceDesign, after: InstanceDesign, devices: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const names = new Map(after.devices.map((x) => [refTo(x.id), x.name ?? x.id]));
  for (const { place } of turned(before, after, devices)) if (place.side === 'source') out.set(place.device, [...new Set([...(out.get(place.device) ?? []), ...endsOf(after, place).map((x) => names.get(x) ?? x)])]);
  return out;
}

interface Fit { fits?: boolean; why: string; /** Labels that were held against the other end. */ held: string[] }
/** The levels of a discrete, as Checks holds them against each other. */
function linkFit(d: InstanceDesign, x: Place, name: (ref: string) => string): Fit {
  const stored = linkOf(d, x);
  if (!stored) return { why: '', held: [] };
  const link = linkRead(hardwareOf(d), stored);
  const l = { ...link, from: name(link.from), to: name(link.to) };
  const rows = new Map([...l.source, ...l.receiver]);
  const pairs = compareLimits((label) => rows.get(label) ?? '').filter((c) => c.kind !== 'debounce');
  const held = pairs.flatMap((c) => [c.low, c.high]);
  const words = (c: (typeof pairs)[number]) => (c.kind === 'ground' ? `${l.from} gives ${c.a} when closed, and ${l.to} reads ground below ${c.b}` : `${l.to} reads ground below ${c.a} and open above ${c.b}`);
  const bad = pairs.filter((c) => c.fits === false);
  if (bad.length) return { fits: false, why: `${list(bad.map(words))}.`, held };
  const open = pairs.filter((c) => c.fits === undefined);
  return open.length ? { why: `Not stated: ${missingLevels(l, open).join(', ')}.`, held } : { fits: true, why: `${words(pairs[0])}.`, held };
}
/** Rules about whether the two ends go together. The others judge one end, and are among the findings. */
const TOGETHER = new Set(['analog-quantity', 'analog-saturation', 'analog-accuracy', 'analog-compliance', 'analog-fault']);
/** What Checks says of an analog channel as far as this receiver is concerned. */
function channelFit(d: InstanceDesign, x: Place, receiver: string, of: (d: InstanceDesign, x: Place) => ReturnType<typeof analogChecks>): Fit {
  const id = channelOf(x)[1];
  const { cases, findings } = of(d, x);
  const mine = cases.filter((c) => TOGETHER.has(c.rule) && (c.about === id || c.about.startsWith(`${id}/`)) && (c.about === id || c.about.startsWith(`${id}/source/`) || c.about.split('/').includes(receiver)));
  const open = mine.filter((c) => c.state === 'open').length;
  const bad = mine.filter((c) => c.state === 'fails').map((c) => findings.find((f) => f.id === `${c.rule}:${c.about}`)?.text ?? '');
  if (bad.length) return { fits: false, why: bad.join(' '), held: [] };
  return open || !mine.length ? { why: `${open} of ${mine.length} checks of the two ends cannot be made, as values are not stated.`, held: [] } : { fits: true, why: `All ${mine.length} checks of the two ends hold.`, held: [] };
}

/** For each discrete and analog end that an upgrade changes: the LRU at the other end, and whether it still fits. */
export function otherEnds(before: InstanceDesign, after: InstanceDesign, devices: readonly string[]): OtherEnd[] {
  const changed = turned(before, after, devices);
  if (!changed.length) return [];
  const names = new Map([...before.devices, ...after.devices].map((x) => [refTo(x.id), x.name ?? x.id]));
  const name = (ref: string) => names.get(ref) ?? ref;
  const reports = new Map<InstanceDesign, ReturnType<typeof analogChecks>>();
  const analog = new Set(changed.flatMap(({ place }) => (place.kind === 'analog' ? [channelOf(place)[0]] : [])));
  const report = (d: InstanceDesign) => {
    if (!reports.has(d)) reports.set(d, withBusTypes(d.busTypes, () => analogChecks(asProject({ ...d, discreteLinks: [], realizations: d.realizations.filter((r) => analog.has(r.id)) }))));
    return reports.get(d)!;
  };
  return changed.flatMap(({ place: x, labels }) => endsOf(after, x).map((end): OtherEnd => {
    const receiver = name(x.side === 'source' ? end : refTo(x.device));
    const [was, is] = [before, after].map((d) => (x.kind === 'discrete' ? linkFit(d, x, name) : channelFit(d, x, receiver, report)));
    const told = is.fits === undefined ? `It is not known whether it fits. ${is.why}`
      : is.fits ? `It ${was.fits ? 'still fits' : 'fits'}. ${is.why}`
      // What no longer fits is said with its values below.
      : was.fits === false ? `It did not fit before either. ${is.why}` : 'It no longer fits.';
    const alone = x.kind === 'discrete' ? labels.filter((y) => !is.held.includes(y)) : [];
    const not = alone.length ? ` ${list(alone)} ${alone.length === 1 ? 'is' : 'are'} not compared with the other end.` : '';
    return { device: x.device, text: `${x.title} of ${deviceName(after, x.device)} ${x.side === 'source' ? 'goes to' : 'comes from'} ${name(end)}. ${told}${not}`, ...(is.fits === undefined ? {} : { fits: is.fits }) };
  }));
}
