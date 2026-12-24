import type { CodeField, Project } from '../model/types';
import { busLoad } from './busLoad';
import { coverage } from './coverage';
import { overlaps } from './layout';
import { duplicatePinNames, portsWithoutPins } from './pins';
import { devicesOn, plural, publishersOf, routingIssues, signalById } from './routing';
import { marginMs, timingPaths } from './timing';

/** Every rule, run across the whole project. */

export type ScreenId =
  | 'signals' | 'messages' | 'devices' | 'buses' | 'discretes' | 'connectors' | 'topology'
  | 'routing' | 'timing' | 'software' | 'code' | 'checks' | 'changes' | 'baselines' | 'requirements';

export interface Finding {
  item: string;
  level: 'Error' | 'Warning';
  text: string;
  /** Screen where it is fixed. */
  where: ScreenId;
  /** Devices it concerns. */
  devices: string[];
}

export interface CheckReport {
  findings: Finding[];
  /** Names of the rules with nothing to report. */
  passing: string[];
}

const fmt = (ms: number) => ms.toFixed(1);

export function runChecks(p: Project): CheckReport {
  const findings: Finding[] = [];
  const passing: string[] = [];
  const rule = (name: string, found: Finding[] | boolean) => {
    if (Array.isArray(found)) findings.push(...found);
    if (found === true || (Array.isArray(found) && found.length === 0)) passing.push(name);
  };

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

  // Layouts
  rule('No fields overlap in any frame or word', p.realizations.flatMap((r) =>
    r.layout ? overlaps(r.layout).map(([a, b]): Finding => ({ item: r.id, level: 'Error', text: `${a.name} and ${b.name} overlap.`, where: 'messages', devices: [] })) : []));

  rule('Every field holds its signal’s full range and resolution', p.realizations.flatMap((r) => {
    const layout = r.layout;
    if (!layout || layout.unit !== 'bit') return [];
    return layout.fields.flatMap((f): Finding[] => {
      const s = f.signalId ? signalById(p, f.signalId) : undefined;
      const code: CodeField | undefined = Array.isArray(f.code) ? f.code[0] : f.code;
      if (!s || s.min === undefined || s.max === undefined || !code) return [];
      const counts = (s.max - s.min) / (code.scale ?? 1);
      return counts > 2 ** f.len - 1
        ? [{ item: `${s.name} on ${r.bus}`, level: 'Error', text: `${f.len} bits cannot hold the range at this scale.`, where: 'messages', devices: [] }]
        : [];
    });
  }));

  // Timing
  const byRealization = new Map<string, ReturnType<typeof timingPaths>>();
  for (const path of timingPaths(p)) {
    if (marginMs(path, true) >= 0) continue;
    byRealization.set(path.realization.id, [...(byRealization.get(path.realization.id) ?? []), path]);
  }
  for (const late of byRealization.values()) {
    const worst = Math.max(...late.map((x) => -marginMs(x, true)));
    const limits = [...new Set(late.map((x) => x.limitMs))];
    findings.push({
      item: `${late[0].message.name} on ${late[0].bus.name}`, level: 'Error', where: 'timing',
      text: `${plural(late.length, 'signal')} can arrive ${fmt(worst)} ms past ${limits.length === 1 ? `their ${limits[0]} ms limit` : 'their limits'}.`,
      devices: [...new Set(late.flatMap((x) => x.receivers))],
    });
  }

  // Buses
  const loaded = p.buses.filter((b) => b.bitRate);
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

  const order = { Error: 0, Warning: 1 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return { findings, passing };
}

export const errorCount = (r: CheckReport) => r.findings.filter((f) => f.level === 'Error').length;
export const warningCount = (r: CheckReport) => r.findings.filter((f) => f.level === 'Warning').length;
