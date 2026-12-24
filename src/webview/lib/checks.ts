import type { Project } from '../model/types';
import { referenceProblems } from '../../storage/validate';
import { busLoad, LOAD_ASSUMPTIONS } from './busLoad';
import { coverage } from './coverage';
import { assess, boundsProblems } from './encoding';
import { addressProblem, codeEntries, frameAddress, frameName, frameSignals, parseAddress } from './frames';
import { overlaps } from './layout';
import { duplicatePinNames, portsWithoutPins } from './pins';
import { busByName, devicesOn, list, messageById, plural, publishersOf, realizationsOn, routingIssues, signalById } from './routing';
import { marginMs, timingPaths, verdict, type TimingPath } from './timing';

/** Every rule, run across the whole project. */

export type ScreenId =
  | 'signals' | 'messages' | 'devices' | 'buses' | 'discretes' | 'connectors' | 'topology'
  | 'routing' | 'timing' | 'software' | 'code' | 'checks' | 'changes' | 'baselines' | 'requirements';

export interface Finding {
  item: string;
  /** Info is worth knowing and needs no action. */
  level: 'Error' | 'Warning' | 'Info';
  text: string;
  /** Screen where it is fixed. */
  where: ScreenId;
  /** Devices it concerns. */
  devices: string[];
}

/** Something a rule could not judge, because data is missing or the case is not modelled. Neither a pass nor a failure. */
export interface Unassessed {
  item: string;
  text: string;
  where: ScreenId;
}

export interface CheckReport {
  findings: Finding[];
  unassessed: Unassessed[];
  /** Names of the rules with nothing to report. */
  passing: string[];
}

const fmt = (ms: number) => ms.toFixed(1);

export function runChecks(p: Project): CheckReport {
  const findings: Finding[] = [];
  const passing: string[] = [];
  const unassessed: Unassessed[] = [];
  const rule = (name: string, found: Finding[] | boolean) => {
    if (Array.isArray(found)) findings.push(...found);
    if (found === true || (Array.isArray(found) && found.length === 0)) passing.push(name);
  };

  // Everything below assumes records refer to records that exist, so say first where they do not.
  rule('Every reference points to a record that exists', referenceProblems(p).filter((x) => !(x.where === 'signals' && x.text.startsWith('More than one'))).map((x): Finding => ({
    item: x.item, level: 'Error', text: x.text, where: x.where, devices: [],
  })));

  // Names and IDs
  const active = p.signals.filter((s) => !s.retiredBy);
  const dupe = (xs: string[]) => xs.filter((x, i) => xs.indexOf(x) !== i);
  rule('Signal names and IDs are unique', [...dupe(active.map((s) => s.name)), ...dupe(p.signals.map((s) => s.id))].map((x): Finding => ({
    item: x, level: 'Error', text: 'Used by more than one signal.', where: 'signals', devices: [],
  })));

  // Routing
  const routing = routingIssues(p);
  findings.push(...routing.map((i): Finding => ({ item: i.name, level: i.level, text: i.detail, where: 'routing', devices: i.devices })));
  if (p.messages.every((m) => publishersOf(p, m).length === 1)) passing.push('Every message has exactly one publisher');

  // Frames and layouts
  const frames = p.realizations.flatMap((r) => r.frames.map((f) => {
    const bus = busByName(p, r.bus);
    const name = frameName(bus, f);
    return { r, f, bus, item: `${r.id} on ${r.bus}`, name, at: name ? `${name[0].toUpperCase() + name.slice(1)}: ` : '' };
  }));
  rule('No fields overlap in any frame or word', frames.flatMap(({ f, item, at }) =>
    (f.layout ? overlaps(f.layout) : []).map(([a, b]): Finding => ({ item, level: 'Error', text: `${at}${a.name} and ${b.name} overlap.`, where: 'messages', devices: [] }))));
  rule('Every frame and field fits its payload', frames.flatMap(({ f, bus, item, at }) =>
    (bus ? boundsProblems(bus, f) : []).map((text): Finding => ({ item, level: 'Error', text: at + text, where: 'messages', devices: [] }))));

  let judged = 0;
  const tooSmall: Finding[] = [];
  for (const { r, f, item, at } of frames) {
    const { layout } = f;
    if (!layout) {
      if (!r.example) unassessed.push({ item, text: `${at}No bit layout yet, so its fields are not checked.`, where: 'messages' });
      continue;
    }
    for (const field of layout.fields) {
      const entries = codeEntries(field);
      const pairs = entries.length ? entries.map((c) => ({ c, id: c.signalId ?? field.signalId })) : [{ c: undefined, id: field.signalId }];
      for (const { c, id } of pairs) {
        const s = id ? signalById(p, id) : undefined;
        if (!s) continue;
        const got = assess(s, layout, field, c);
        if (got.status === 'unassessed') unassessed.push({ item: `${s.name} on ${r.bus}`, text: `${at}Range and resolution not checked: ${list(got.reasons)}.`, where: 'messages' });
        else judged += 1;
        if (got.status === 'fails') tooSmall.push({ item: `${s.name} on ${r.bus}`, level: 'Error', text: `${at}The field does not hold it: ${got.reasons.join('; ')}.`, where: 'messages', devices: [] });
      }
    }
  }
  if (tooSmall.length) findings.push(...tooSmall);
  else if (judged) passing.push('Every field assessed holds its signal’s full range and resolution');

  findings.push(...p.realizations.filter((r) => r.unassignedLayout).map((r): Finding => ({
    item: `${r.id} on ${r.bus}`, level: 'Warning', text: 'A layout from an earlier version matches none of its frames, so it is not used. Auto-assign the message again.', where: 'messages', devices: [],
  })));

  // Addresses
  const addressed = frames.filter((x) => !x.r.example);
  rule('Every frame ID set is valid and used once', p.buses.flatMap((b): Finding[] => {
    const here = addressed.filter((x) => x.r.bus === b.name && frameAddress(b, x.f));
    const values = here.map((x) => parseAddress(frameAddress(b, x.f)));
    return here.flatMap((x, i): Finding[] => {
      const bad = addressProblem(b, frameAddress(b, x.f));
      if (bad) return [{ item: x.item, level: 'Error', text: x.at + bad, where: 'messages', devices: [] }];
      const first = values.indexOf(values[i]);
      return first < i ? [{ item: x.item, level: 'Error', text: `${x.at}${frameAddress(b, x.f)} is already used by ${here[first].r.id} on this bus.`, where: 'messages', devices: [] }] : [];
    });
  }));
  for (const b of p.buses.filter((x) => x.bitRate)) {
    const none = addressed.filter((x) => x.r.bus === b.name && !frameAddress(b, x.f));
    if (none.length) unassessed.push({ item: b.name, text: `${plural(none.length, 'frame')} of ${list([...new Set(none.map((x) => messageById(p, x.r.messageId)?.name ?? x.r.id))])} ${none.length === 1 ? 'has' : 'have'} no frame ID, so its use and priority are not checked.`, where: 'messages' });
  }

  // Rates, whether or not the signal has a latency limit
  const slow: Finding[] = [];
  const onChange = new Set<string>();
  let compared = 0;
  for (const r of p.realizations.filter((x) => !x.example)) {
    const mine = addressed.filter((x) => x.r === r);
    const seen = new Set<string>();
    let unclear = false;
    const fast: string[] = [];
    for (const { f, item, at, name } of mine) {
      const carried = frameSignals(p, r, f);
      if (carried.ambiguous) {
        unclear = true;
        findings.push({ item, level: 'Warning', text: `${at || `${f.id}: `}Does not say which signals it carries, so their rates cannot be checked.`, where: 'messages', devices: [] });
      }
      for (const id of carried.signalIds) {
        seen.add(id);
        const s = signalById(p, id);
        if (!s) continue;
        if (s.onChange) { onChange.add(s.name); continue; }
        if (!s.rateHz) continue;
        compared += 1;
        if (f.rateHz < s.rateHz) slow.push({ item: `${s.name} on ${r.bus}`, level: 'Error', text: `Sent at ${f.rateHz} Hz in ${name || r.id}, slower than the ${s.rateHz} Hz it needs.`, where: 'messages', devices: [] });
        else if (f.rateHz > s.rateHz) fast.push(`${s.name}${name ? ` in ${name}` : ''} at ${f.rateHz} Hz, needs ${s.rateHz} Hz`);
      }
    }
    if (fast.length) findings.push({ item: `${r.id} on ${r.bus}`, level: 'Info', text: `Sent faster than required: ${fast.join('; ')}.`, where: 'messages', devices: [] });
    const lost = unclear ? [] : (messageById(p, r.messageId)?.signalIds ?? []).filter((id) => !seen.has(id));
    if (lost.length && mine.length) findings.push({ item: `${r.id} on ${r.bus}`, level: 'Warning', text: `No frame carries ${list(lost.map((id) => signalById(p, id)?.name ?? id))}.`, where: 'messages', devices: [] });
  }
  if (slow.length) findings.push(...slow);
  else if (compared) passing.push('Every periodic signal is sent at least as fast as it needs');
  if (onChange.size) unassessed.push({ item: 'Signals sent on change', text: `${list([...onChange])} ${onChange.size === 1 ? 'has' : 'have'} no fixed rate to compare with.`, where: 'signals' });

  // Timing
  const groups = new Map<string, TimingPath[]>();
  for (const path of timingPaths(p)) groups.set(path.realization.id, [...(groups.get(path.realization.id) ?? []), path]);
  let timed = 0;
  let proven = true;
  for (const paths of groups.values()) {
    const { message, bus } = paths[0];
    const item = `${message.name} on ${bus.name}`;
    const of = (...vs: string[]) => paths.filter((x) => vs.includes(verdict(x, true)));
    const devicesOf = (xs: TimingPath[]) => [...new Set(xs.flatMap((x) => x.receivers))];
    timed += paths.length;
    const stuck = of('overload');
    if (stuck.length) findings.push({ item, level: 'Error', where: 'timing', text: `No limit can be put on the delay. ${stuck[0].bound.status === 'overload' ? stuck[0].bound.reason : ''}`.trim(), devices: devicesOf(stuck) });
    const late = of('late', 'estimated-late');
    if (late.length) {
      const worst = Math.max(...late.map((x) => -marginMs(x, true)));
      const limits = [...new Set(late.map((x) => x.limitMs))];
      findings.push({
        item, level: 'Error', where: 'timing',
        text: `${plural(late.length, 'signal')} can arrive ${fmt(worst)} ms past ${limits.length === 1 ? `their ${limits[0]} ms limit` : 'their limits'}${late.some((x) => x.bound.status !== 'bounded') ? ', by estimate' : ''}.`,
        devices: devicesOf(late),
      });
    }
    const guess = of('estimated');
    if (guess.length) unassessed.push({ item, where: 'timing', text: `${plural(guess.length, 'signal')} ${guess.length === 1 ? 'is' : 'are'} within the limit by estimate, not proven: every other frame is taken to go first once. ${guess[0].bound.status === 'unknown' ? guess[0].bound.reason : ''}`.trim() });
    if (stuck.length || late.length || guess.length) proven = false;
  }
  if (timed && proven) passing.push('Every signal with a latency limit is proven to arrive in time');

  // Buses
  const loaded = p.buses.filter((b) => b.bitRate);
  for (const b of loaded) {
    const unsized = realizationsOn(p, b.name).filter((r) => b.protocol !== 'ARINC 429' && r.frames.some((f) => !f.payloadBytes));
    if (unsized.length) unassessed.push({ item: b.name, text: `${list(unsized.map((r) => r.id))} ${unsized.length === 1 ? 'has' : 'have'} a frame with no payload size, so the load is understated.`, where: 'messages' });
  }
  rule('Every bus is under its load limit', loaded.flatMap((b): Finding[] => {
    const load = busLoad(p, b);
    return load.over ? [{ item: b.name, level: 'Error', text: `Load is ${load.text}, over the ${b.loadLimitPct}% limit.`, where: 'buses', devices: devicesOn(p, b.name).map((d) => d.id) }] : [];
  }));
  for (const b of loaded) {
    const attached = devicesOn(p, b.name);
    if (attached.length < 2) findings.push({ item: b.name, level: 'Warning', text: 'Only one device is attached. A link needs at least two.', where: 'buses', devices: attached.map((d) => d.id) });
  }

  // Connectors
  rule('No pin is used twice', duplicatePinNames(p).map((x): Finding => ({ item: x, level: 'Error', text: 'Signal name is on more than one pin.', where: 'connectors', devices: [] })));
  const open = p.devices.map((d) => ({ d: d.id, n: portsWithoutPins(p, d.id).length })).filter((x) => x.n > 0);
  if (open.length) {
    findings.push({
      item: open.map((x) => x.d).join(', '), level: 'Warning', where: 'connectors', devices: open.map((x) => x.d),
      text: `${plural(open.reduce((n, x) => n + x.n, 0), 'port')} have no connector pins yet.`,
    });
  }

  // Software mapping: flagged once a device has started mapping.
  for (const d of p.devices) {
    const c = coverage(p, d.id);
    if (c.mapped > 0 && c.mapped < c.total) {
      findings.push({ item: d.id, level: 'Warning', text: `${c.total - c.mapped} of ${c.total} signals are not mapped to software.`, where: 'software', devices: [d.id] });
    }
  }

  const order = { Error: 0, Warning: 1, Info: 2 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return { findings, passing, unassessed };
}

/** What the load and timing figures take for granted on the project's buses. */
export function assumptions(p: Project): string[] {
  return [...new Set(p.buses.filter((b) => b.bitRate).map((b) => b.protocol))].flatMap((k) => (LOAD_ASSUMPTIONS[k] ? [`${k}: ${LOAD_ASSUMPTIONS[k]}`] : []));
}

type Findings = Pick<CheckReport, 'findings'>;
export const errorCount = (r: Findings) => r.findings.filter((f) => f.level === 'Error').length;
export const warningCount = (r: Findings) => r.findings.filter((f) => f.level === 'Warning').length;
