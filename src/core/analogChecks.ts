import type { AnalogEnd, AnalogReceiverEnd, AnalogSourceEnd, Basis, Project } from './model/types';
import { analogItems, attenuation, codesOf, compliance, conversionOf, converterProblem, endKind, loading, noiseFreeStep, readings, scalingLine, termSize, unitOf, validSpan, type AnalogItem } from './analog';
import { errorBudget } from './analogBudget';
import { analogPaths, timedPaths, type AnalogDelay } from './analogDelay';
import { channelsOf } from './analogPolicy';
import type { Finding, FindingTarget, Unassessed } from './checks/types';
import { contactIds } from './connectorFace';
import { connectorLibrary, findType } from './connectorTypes';
import { analogEndFaults, bandwidthFaults, isPositive, limitFaults } from './inputFaults';
import { messagesWith } from './lookup';
import { realizationText } from './sources';
import { carriesChannels } from './protocols';
import { busByName, list, messageById, plural, publishersOf, signalById, subscribersOf } from './routing';

/** The rules for analog links. Each case is a pass, a finding, or not assessed for want of a figure. */

export interface AnalogReport {
  findings: Finding[];
  unassessed: Unassessed[];
  passing: string[];
  /** Every case the rules for channels looked at. `open` when a figure it needs is missing. */
  cases: { rule: Rule; about: string; state: 'holds' | 'fails' | 'open' }[];
  /** What is missing where a case is open. */
  gaps: { rule: Rule; channel: string; text: string }[];
}

/** Enough digits to tell two figures apart, and no more. */
export const digits = (n: number) => String(Number(n.toPrecision(4))).replace('-', '−');

const RULES = {
  'specified-delay': 'Every analog source is updated often enough for the specified delay of its signal',
  'analog-shape': 'Every analog link has one channel for each signal and no frames',
  'analog-type': 'Every signal on an analog link is a number',
  'analog-ends': 'Every analog channel joins the publisher to receivers on its link',
  'analog-quantity': 'The ends of every analog channel are wired the same way',
  'analog-scaling': 'Every analog scaling covers its signal’s range',
  'analog-saturation': 'Every analog signal fits the range of each end',
  'analog-resolution': 'Every analog converter resolves its signal finely enough',
  'analog-noise': 'Noise does not hide the resolution of any analog input or output',
  'analog-dnl': 'No analog converter can miss codes',
  'analog-accuracy': 'Every analog channel is within its accuracy at the worst case',
  'analog-compliance': 'Every current output can drive its loop',
  'analog-rate': 'Every analog signal is converted at least as fast as it needs',
  'analog-nyquist': 'Every A/D input samples faster than twice its signal’s bandwidth',
  'analog-filter': 'Every anti-alias filter suits its sample rate and signal',
  'analog-schedule': 'Every analog converter can keep its schedule',
  'analog-settling': 'Every D/A output settles within its update period',
  'analog-fault': 'No fault on an analog link reads as a valid value',
  'analog-pins': 'Every analog end has its connector pins',
} as const;
type Rule = keyof typeof RULES;
/** The kinds of the findings here: one for each rule, and those that links have in common with buses. */
export const ANALOG_KINDS: readonly string[] = [...Object.keys(RULES), 'not-carried', 'latency'];

/** The figure as a number, or undefined when the text is not one above zero. */
export const requiredResolution = (text: string | undefined) => { const n = Number(text); return text?.trim() && n > 0 ? n : undefined; };

/** Names of the stated figures with a given basis, by where they are in the channel. */
export function figuresWith(node: unknown, basis: Basis, path: string[] = []): string[] {
  if (Array.isArray(node)) return node.flatMap((x: { device?: string }, i) => figuresWith(x, basis, [...path, x?.device ?? String(i)]));
  if (typeof node !== 'object' || node === null) return [];
  if ((node as { basis?: unknown }).basis === basis) return [path.join('.')];
  return Object.entries(node).flatMap(([k, x]) => figuresWith(x, basis, [...path, k]));
}

export function analogChecks(p: Project, paths = analogPaths(p)): AnalogReport {
  const findings: Finding[] = [];
  const unassessed: Unassessed[] = [];
  const tally = new Map<Rule, { pass: number; other: number }>();
  const cases: AnalogReport['cases'] = [];
  const gaps: AnalogReport['gaps'] = [];
  const count = (rule: Rule, ok: boolean) => { const t = tally.get(rule) ?? { pass: 0, other: 0 }; t[ok ? 'pass' : 'other'] += 1; tally.set(rule, t); };
  const add = (rule: string, about: string, f: Omit<Finding, 'id' | 'rule' | 'evidence' | 'where'> & { evidence?: string }) =>
    void findings.push({ ...f, id: `${rule}:${about}`, rule, where: 'analog', evidence: f.evidence ?? [f.text, f.actual, f.expected].filter(Boolean).join(' | ') });
  /** One case of a rule: undefined when it holds, null when a figure it needs is missing. */
  const judge = (rule: Rule, about: string, found: Parameters<typeof add>[2] | undefined | null) => {
    count(rule, found === undefined);
    cases.push({ rule, about, state: found === undefined ? 'holds' : found ? 'fails' : 'open' });
    if (found) add(rule, about, found);
  };

  // The shape of each realization, before anything reads its channels.
  for (const r of p.realizations.filter((x) => !x.example)) {
    const bus = busByName(p, r.bus);
    const channels = channelsOf(p, r);
    if (!bus || (!carriesChannels(bus) && !channels.length)) continue;
    const message = messageById(p, r.messageId);
    const item = realizationText(p, r);
    const target: FindingTarget = { label: item, action: 'Open', screen: 'messages', param: r.messageId, target: { realization: r.id } };
    const shape = (about: string, text: string) => judge('analog-shape', `${r.id}/${about}`, { item, record: r.id, level: 'Error', text, devices: [], targets: [target] });
    if (!carriesChannels(bus)) { shape('channels', `It has analog channels, but ${bus.name} is ${bus.protocol}.`); continue; }
    if (r.frames.length) shape('frames', `It has ${plural(r.frames.length, 'frame')}, but an analog link carries no frames.`);
    const seen = new Set<string>();
    for (const c of channels) {
      const name = signalById(p, c.signalId)?.name ?? c.signalId;
      if (message && !message.signalIds.includes(c.signalId)) shape(c.id, `${c.id} carries ${name}, which is not in ${message.name}.`);
      else if (seen.has(c.signalId)) shape(c.id, `${c.id} is a second channel for ${name}.`);
      else count('analog-shape', true);
      seen.add(c.signalId);
    }
    const lost = (message?.signalIds ?? []).filter((id) => !seen.has(id));
    if (lost.length) add('not-carried', r.id, { item, record: r.id, level: 'Warning', text: `No analog channel carries ${list(lost.map((id) => signalById(p, id)?.name ?? id))}.`, evidence: [...lost].sort().join(', '), devices: [], targets: [{ label: r.bus, action: 'Open', screen: 'analog', param: r.bus }] });
  }

  for (const x of analogItems(p)) channelChecks(p, x, judge, (text, rule) => {
    unassessed.push({ item: `${x.signal?.name ?? x.channel.signalId} on ${x.bus.name}`, text, where: 'analog', param: x.channel.id });
    if (rule) gaps.push({ rule, channel: x.channel.id, text });
  });

  // Delay, worded as for paths on a bus.
  const timed = timedPaths(paths);
  for (const path of timed) {
    const item = `${path.signal.name} on ${path.bus.name}`;
    const note = (text: string) => unassessed.push({ item, text, where: 'analog', param: path.channel.id });
    const { source } = path.channel;
    const paceField = source.kind === 'converter' ? 'updateRateHz' : 'responseMs';
    const pace = source.kind === 'converter' ? source.updateRateHz : source.responseMs;
    // A number that cannot be right gives no pass. It is a finding of its own.
    const bad = [...analogEndFaults(source).filter((x) => x.field.startsWith(paceField)), ...limitFaults(path.signal).filter((x) => x.field === 'latencyMs')].length > 0;
    if (path.signal.latencyMs !== undefined) {
      judge('specified-delay', path.channel.id, pace === undefined || bad ? null : path.slow ? { item, level: 'Error', text: path.slow, devices: [source.device], targets: [toChannel(p, path)] } : undefined);
      if (pace === undefined) note(`The ${source.kind === 'converter' ? 'update rate' : 'response'} of ${source.device} is not stated, so it is not checked against the specified delay of ${path.signal.latencyMs} ms.`);
    }
    const late = path.results.filter((r) => r.late && r.status !== 'overloaded');
    if (late.length) {
      const over = Math.max(...late.map((r) => -r.knownMarginMs!));
      const open = late.some((r) => r.missing.length);
      add('latency', path.channel.id, {
        item, level: 'Error', devices: late.map((r) => r.receiver), targets: late.map((r) => toChannel(p, path, r.receiver)),
        actual: `${over.toFixed(1)} ms over${open ? ' or more' : ''}`, expected: `${path.limitMs} ms`,
        evidence: late.map((r) => `${r.receiver} ${digits(r.knownMs!.worst)} ms of ${r.limitMs} ms ${r.status}`).join(' | '),
        text: `1 signal${late.length < path.results.length ? ` to ${list(late.map((r) => r.receiver))}` : ''} can arrive ${over.toFixed(1)} ms past its ${path.limitMs} ms end-to-end limit${late.some((r) => r.byEstimate) ? ', by estimate' : ''}.${open ? ' Some figures are not stated and can only add to this.' : ''}`,
      });
    }
    if (!path.results.length && path.limitMs !== undefined) note('It reaches no receiver on this link, so there is no delay to judge.');
    const guess = path.limitMs === undefined ? [] : path.results.filter((r) => r.status === 'estimated' && !r.late);
    if (guess.length) note(`${guess.length < path.results.length ? `To ${list(guess.map((r) => r.receiver))}, within` : 'Within'} its end-to-end limit by estimate, not proven: ${list([...new Set(guess.flatMap((r) => r.estimates))])}.`);
    const open = path.results.filter((r: AnalogDelay) => r.status === 'incomplete');
    if (open.length) note(`Its delay is incomplete: ${list([...new Set(open.flatMap((r) => r.missing))])}.`);
  }

  return { findings, unassessed, passing: [...tally].filter(([, t]) => t.pass > 0 && t.other === 0).map(([rule]) => RULES[rule]), cases, gaps };
}

const toChannel = (p: Project, x: Pick<AnalogItem, 'channel' | 'realization' | 'bus'>, receiver?: string): FindingTarget => ({
  label: `${signalById(p, x.channel.signalId)?.name ?? x.channel.signalId}${receiver ? ` to ${receiver}` : ''}`, action: 'Open', screen: 'analog', param: x.bus.name,
  target: { realization: x.realization.id, channel: x.channel.id, ...(receiver ? { receiver } : {}) },
});

type Judge = (rule: Rule, about: string, found: (Omit<Finding, 'id' | 'rule' | 'evidence' | 'where'> & { evidence?: string }) | undefined | null) => void;

function channelChecks(p: Project, x: AnalogItem, judge: Judge, skip: (text: string, rule?: Rule) => void) {
  const { channel: c, signal, message, bus } = x;
  // A signal that does not exist is already reported as a reference.
  if (!signal) return;
  const unit = signal.unit ? ` ${signal.unit}` : '';
  const elec = unitOf(c);
  const item = `${signal.name} on ${bus.name}`;
  const at = (receiver?: string) => [toChannel(p, x, receiver)];
  const ends: { side: 'source' | 'receiver'; e: AnalogEnd; kind: string }[] = [{ side: 'source', e: c.source, kind: endKind('source', c.source) }, ...c.receivers.map((e) => ({ side: 'receiver' as const, e, kind: endKind('receiver', e) }))];
  const devices = [...new Set(ends.map(({ e }) => e.device))];
  const base = (level: Finding['level'], text: string, more: Partial<Finding> = {}, receiver?: string) => ({ item, level, text, devices: receiver ? [receiver] : devices, targets: at(receiver), ...more });
  const about = (side: string, e: AnalogEnd) => `${c.id}/${side}/${e.device}`;

  const numeric = signal.type === 'float' || signal.type === 'uint';
  judge('analog-type', c.id, numeric ? undefined : base('Error', `The signal is ${signal.type}. An analog channel carries a number: float or uint.`));

  // Who is at each end
  const wrong: string[] = [];
  if (message) {
    const [pubs, subs] = [publishersOf(p, message), subscribersOf(p, message)];
    if (!pubs.includes(c.source.device)) wrong.push(`${c.source.device} is the source but does not publish ${message.name}.`);
    for (const r of c.receivers) if (!subs.includes(r.device)) wrong.push(`${r.device} has a receiver end here, but is not a receiver of ${message.name}.`);
    const left = subs.filter((d) => !c.receivers.some((r) => r.device === d) && p.devices.find((y) => y.id === d)!.ports.some((y) => y.bus === bus.name));
    if (left.length) skip(`${list(left)} ${left.length === 1 ? 'is' : 'are'} on the link and ${left.length === 1 ? 'is a receiver' : 'are receivers'} of ${message.name}, but the channel has no receiver end there.`);
  }
  if (!c.receivers.length) wrong.push('It has no receiver.');
  for (const { e } of ends) {
    const ports = p.devices.find((d) => d.id === e.device)?.ports.filter((y) => y.bus === bus.name);
    if (ports && !ports.length) wrong.push(`${e.device} has no port on ${bus.name}.`);
    else if (ports && e.port && !ports.some((y) => y.name === e.port)) wrong.push(`${e.device} ${e.port} is not a port on ${bus.name}.`);
  }
  const twice = c.receivers.find((r, i) => c.receivers.findIndex((y) => y.device === r.device) < i);
  if (twice) wrong.push(`${twice.device} is a receiver twice.`);
  judge('analog-ends', c.id, wrong.length ? base('Error', wrong.join(' ')) : undefined);

  const wirings = [...new Set(ends.map(({ e }) => e.wiring))];
  judge('analog-quantity', c.id, wirings.length > 1 ? base('Warning', `Its ends are wired differently: ${ends.map(({ e }) => `${e.device} ${e.wiring}`).join(', ')}.`) : undefined);

  // Scaling and range
  const line = scalingLine(c);
  const span = validSpan(c, signal);
  const faults: string[] = [];
  if (c.scaling && !line) faults.push('The two scaling points coincide, so there is no line between them.');
  if (c.scaling && line && signal.min !== undefined && signal.max !== undefined) {
    const [lo, hi] = [Math.min(c.scaling.engLow, c.scaling.engHigh), Math.max(c.scaling.engLow, c.scaling.engHigh)];
    const slack = (hi - lo) * 1e-9;
    if (signal.min < lo - slack || signal.max > hi + slack) faults.push(`The signal runs from ${digits(signal.min)} to ${digits(signal.max)}${unit}, beyond the scaling points at ${digits(lo)} and ${digits(hi)}${unit}.`);
  }
  for (const { e } of ends) if (e.kind === 'converter' && e.converter && e.range && converterProblem(e)) faults.push(`${e.device}: ${converterProblem(e)}.`);
  judge('analog-scaling', c.id, faults.length ? base('Error', faults.join(' ')) : span ? undefined : null);
  if (!c.scaling) skip('Its scaling is not stated, so its range, resolution and accuracy are not checked.', 'analog-scaling');
  else if (line && !span) skip('The signal has no numeric range, so its electrical span is not known.', 'analog-scaling');

  const required = requiredResolution(signal.resolution);
  if (!required) skip('The signal has no required resolution, so the size of a code is not checked.', 'analog-resolution');
  for (const { side, e, kind } of ends) {
    const where = side === 'receiver' ? e.device : undefined;
    const id = about(side, e);
    const { range } = e;
    if (!range) skip(`The range of ${e.device} is not stated, so saturation there is not checked.`, 'analog-saturation');
    const slack = range ? Math.abs(range.high - range.low) * 1e-9 : 0;
    judge('analog-saturation', id, !range || !span ? null : span.low < range.low - slack || span.high > range.high + slack
      ? base('Error', `The signal needs ${digits(span.low)} to ${digits(span.high)} ${elec}, outside the ${kind} range of ${e.device}.`, { actual: `${digits(span.low)} to ${digits(span.high)} ${elec}`, expected: `within ${digits(range.low)} to ${digits(range.high)} ${elec}` }, where) : undefined);
    if (e.kind !== 'converter') continue;

    if (!e.converter) skip(`The bits and coding of ${e.device} are not stated.`, 'analog-resolution');
    const step = conversionOf(c, e)?.step;
    judge('analog-resolution', id, step === undefined || !required ? null : step > required * (1 + 1e-9)
      ? base('Error', `One code of ${e.device} is ${digits(step)}${unit}, coarser than the resolution the signal needs.`, { actual: `${digits(step)}${unit}`, expected: `${digits(required)}${unit} or finer` }, where) : undefined);
    const noise = noiseFreeStep(c, e)?.eng;
    if (!e.errors?.noise) skip(`The noise of ${e.device} is not stated, so its noise-free step is not known.`, 'analog-noise');
    judge('analog-noise', id, noise === undefined || !required ? null : noise > required * (1 + 1e-9)
      ? base('Warning', `The smallest change one sample shows above noise at ${e.device} is ${digits(noise)}${unit}, coarser than the resolution the signal needs.`, { actual: `${digits(noise)}${unit}`, expected: `${digits(required)}${unit} or finer` }, where) : undefined);
    const lsb = codesOf(e)?.lsb;
    const dnl = e.errors?.dnl && termSize(e, e.errors.dnl);
    if (!e.errors?.dnl) skip(`The differential non-linearity of ${e.device} is not stated, so missing codes are not checked.`, 'analog-dnl');
    judge('analog-dnl', id, typeof dnl !== 'number' || !lsb ? null : dnl / lsb >= 1 - 1e-9
      ? base('Warning', `Differential non-linearity of ${e.device} is ${digits(dnl / lsb)} LSB. At 1 LSB or more, codes can be missing.`, { actual: `${digits(dnl / lsb)} LSB`, expected: 'below 1 LSB' }, where) : undefined);
  }

  // Error budget
  if (signal.accuracy === undefined) skip('The signal has no accuracy, so its error budget is not judged.', 'analog-accuracy');
  for (const r of c.receivers) {
    const b = errorBudget(c, r, signal);
    if (!b.complete) skip(`The error budget to ${r.device} is incomplete: ${list(b.missing)} not stated.`, 'analog-accuracy');
    if (b.result === 'estimate') skip(`The error at ${r.device} is within the accuracy by estimate, not proven: ${list(b.estimates)}.`, 'analog-accuracy');
    const total = (t: { eng?: number }) => (t.eng === undefined ? 'not known' : `${digits(t.eng)}${unit}`);
    const more = { actual: `${total(b.worst)} worst case, ${total(b.rss)} RSS${b.complete ? '' : ', known part'}`, expected: `±${digits(b.limit ?? 0)}${unit}` };
    judge('analog-accuracy', `${c.id}/${r.device}`, ['no-limit', 'incomplete', 'estimate'].includes(b.result) ? null
      : b.result === 'fails' ? base('Error', `The error at ${r.device} is over the accuracy of the signal, even as a root sum of squares.`, more, r.device)
      : b.result === 'over' ? base('Warning', `The worst-case error at ${r.device} is over the accuracy of the signal. The root sum of squares${b.complete ? '' : ' of the terms stated'} is within it.`, more, r.device) : undefined);
  }
  const drive = compliance(c);
  if (drive) {
    if (drive.missing.length) skip(`Whether ${c.source.device} can drive the loop is not checked: ${list(drive.missing)} not stated.`);
    judge('analog-compliance', c.id, drive.ok === undefined ? null : drive.ok ? undefined
      : base('Error', `${c.source.device} has to drive ${digits(drive.neededV!)} V round the loop and can drive ${digits(drive.hasV!)} V.`, { actual: `${digits(drive.hasV!)} V`, expected: `${digits(drive.neededV!)} V or more` }));
  } else if (loading(c).missing.length && signal.accuracy === undefined) skip(`Loading is not known: ${list(loading(c).missing)} not stated.`);

  rates(x, judge, skip, base);

  // Faults
  for (const r of c.receivers) {
    const rows = readings(c, r, signal);
    const bad = rows.filter((y) => y.state === 'unsafe');
    const open = rows.filter((y) => y.state === 'unassessed');
    if (open.length) skip(`At ${r.device}, ${open.map((y) => `${y.condition.replace(/^Wire/, 'wire')}: ${y.verdict.replace(/^Not known: /, '')}`).join('; ')}.`);
    judge('analog-fault', `${c.id}/${r.device}`, bad.length ? base('Warning', `At ${r.device}, ${bad.map((y) => `${y.condition.replace(/^Wire/, 'wire')}: ${y.verdict.replace(/^No, /, '')}`).join('; ')}.`,
      { evidence: bad.map((y) => `${y.key} ${y.elec === undefined ? 'any' : digits(y.elec)} ${y.code ?? ''} ${y.verdict}`).join(' | ') }, r.device) : open.length ? null : undefined);
  }

  for (const { side, e } of ends) judge('analog-pins', about(side, e), pinFault(p, e, bus.name, base, side === 'receiver' ? e.device : undefined));

  const guessed = figuresWith(c, 'assumed');
  if (guessed.length) skip(`${plural(guessed.length, 'figure')} ${guessed.length === 1 ? 'is' : 'are'} assumed, not from a datasheet or a measurement.`);
}

type Base = (level: Finding['level'], text: string, more?: Partial<Finding>, receiver?: string) => Omit<Finding, 'id' | 'rule' | 'evidence' | 'where'> & { evidence?: string };

/** Update and sample rates, filters and schedules. */
function rates({ channel: c, signal: s }: AnalogItem, judge: Judge, skip: (text: string, rule?: Rule) => void, base: Base) {
  const signal = s!;
  const B = bandwidthFaults(signal).length ? undefined : signal.bandwidthHz;
  const converters = [
    ...(c.source.kind === 'converter' ? [{ side: 'source', e: c.source as AnalogEnd, hz: c.source.updateRateHz, what: 'updates' }] : []),
    ...c.receivers.filter((r) => r.kind === 'converter').map((r) => ({ side: 'receiver', e: r as AnalogEnd, hz: r.sampleRateHz, what: 'samples' })),
  ];
  for (const { side, e, hz, what } of converters) {
    const where = side === 'receiver' ? e.device : undefined;
    if (!isPositive(hz)) skip(`How often ${e.device} ${what} it is not stated.`);
    else if (signal.rateHz === undefined && !signal.onChange) skip('The signal has no update rate to compare with.');
    judge('analog-rate', `${c.id}/${side}/${e.device}`, !isPositive(hz) || !isPositive(signal.rateHz) || signal.onChange ? null
      : hz < signal.rateHz ? base('Error', `${e.device} ${what} at ${hz} Hz, slower than the ${signal.rateHz} Hz it needs.`, { actual: `${hz} Hz`, expected: `${signal.rateHz} Hz or faster` }, where) : undefined);
  }
  if (B === undefined && c.receivers.some((r) => r.kind === 'converter')) skip('The signal has no bandwidth, so aliasing is not checked.');

  // A schedule with a figure that cannot be used is not judged: a negative time would make room in it.
  const invalid = (e: AnalogEnd, ...fields: string[]) => analogEndFaults(e).some((x) => fields.includes(x.field.split('.')[0]));
  const worst = (e: AnalogEnd, ...xs: (AnalogSourceEnd['convertMs'])[]) => (!invalid(e, 'transferMs', 'convertMs', 'settleMs', 'muxMs', 'acquireMs', 'channelsInScan') && xs.every((x) => !!x) ? xs.reduce((n, x) => n + x!.worst, 0) : undefined);
  const src = c.source;
  if (src.kind === 'converter') {
    const Tu = isPositive(src.updateRateHz) ? 1000 / src.updateRateHz : undefined;
    const need = worst(src, src.transferMs, src.convertMs);
    const settled = worst(src, src.transferMs, src.convertMs, src.settleMs);
    judge('analog-schedule', `${c.id}/source/${src.device}`, Tu === undefined || need === undefined ? null : need > Tu * (1 + 1e-9)
      ? base('Error', `${src.device} needs ${digits(need)} ms to send and convert each value but updates every ${digits(Tu)} ms, so no limit can be put on the delay.`, { actual: `${digits(need)} ms`, expected: `${digits(Tu)} ms or less` }) : undefined);
    judge('analog-settling', c.id, Tu === undefined || settled === undefined ? null : settled > Tu * (1 + 1e-9)
      ? base('Warning', `${src.device} takes ${digits(settled)} ms to send, convert and settle, longer than its update period.`, { actual: `${digits(settled)} ms`, expected: `${digits(Tu)} ms or less` }) : undefined);
  }

  for (const r of c.receivers.filter((y): y is AnalogReceiverEnd => y.kind === 'converter')) {
    const id = `${c.id}/${r.device}`;
    const fs = isPositive(r.sampleRateHz) ? r.sampleRateHz : undefined;
    const Ts = fs && 1000 / fs;
    judge('analog-nyquist', id, !fs || B === undefined ? null : fs <= 2 * B
      ? base('Error', `${r.device} samples at ${fs} Hz, which is not above twice the ${digits(B)} Hz bandwidth of the signal.`, { actual: `${fs} Hz`, expected: `above ${digits(2 * B)} Hz` }, r.device) : undefined);

    const one = worst(r, r.channelsInScan === 1 ? { worst: 0, basis: 'datasheet' } : r.muxMs, r.acquireMs, r.convertMs);
    const need = one !== undefined && r.channelsInScan ? one * r.channelsInScan : undefined;
    judge('analog-schedule', `${c.id}/receiver/${r.device}`, Ts === undefined || need === undefined ? null : need > Ts * (1 + 1e-9)
      ? base('Error', `${r.device} needs ${digits(need)} ms to scan ${plural(r.channelsInScan!, 'channel')} but samples every ${digits(Ts)} ms, so no limit can be put on the delay.`, { actual: `${digits(need)} ms`, expected: `${digits(Ts)} ms or less` }, r.device) : undefined);
    if (need === undefined || Ts === undefined) skip(`Whether ${r.device} can keep its scan is not checked, because its timing is not fully stated.`);

    const f = r.filter;
    const alias = fs && B !== undefined ? attenuation(f, fs - B) : undefined;
    const want = f?.requiredRejectionDb;
    if (!f) skip(`The anti-alias filter of ${r.device} is not stated.`);
    else if (f.response === 'other') skip(`The anti-alias filter of ${r.device} has a response the tool does not model, so its attenuation is not checked.`);
    else if (typeof alias === 'string') skip(`The attenuation at ${r.device} is not known: ${alias}.`);
    if (want) {
      judge('analog-filter', `${id}/rejection`, typeof alias !== 'number' ? null : alias < want.value - 1e-9
        ? base('Error', `The anti-alias filter of ${r.device} attenuates ${digits(fs! - B!)} Hz, which folds into the band, by less than the project requires.`, { actual: `${digits(alias)} dB`, expected: `${digits(want.value)} dB or more` }, r.device) : undefined);
    }
    const cut = f?.cutoffHz?.value;
    const why = f?.response === 'none' ? 'It has no anti-alias filter.'
      : cut !== undefined && fs && cut > fs / 2 ? `Its cutoff of ${digits(cut)} Hz is above half the ${fs} Hz sample rate.`
      : cut !== undefined && B !== undefined && cut < B ? `Its cutoff of ${digits(cut)} Hz is below the ${digits(B)} Hz bandwidth of the signal.` : undefined;
    judge('analog-filter', `${id}/setting`, why ? base('Warning', `${r.device}: ${why}`, {}, r.device) : cut === undefined || !fs || B === undefined ? null : undefined);
  }
}

function pinFault(p: Project, e: AnalogEnd, bus: string, base: Base, receiver: string | undefined): ReturnType<Base> | undefined {
  const warn = (text: string) => base('Warning', text, {}, receiver);
  const { pins } = e;
  if (!pins) return warn(`${e.device} has no connector pins stated.`);
  const c = p.connectors.find((x) => x.dev === e.device && x.ref === pins.connector);
  if (!c) return warn(`${e.device} has no connector ${pins.connector}.`);
  const type = findType(connectorLibrary(p), c.type);
  const labels = type && new Set(contactIds(type));
  const out: string[] = [];
  for (const pin of [pins.high, pins.low, pins.shield].filter((x): x is string => !!x)) {
    const row = c.pins[pin];
    if (!row && labels && !labels.has(pin)) out.push(`${e.device} ${pins.connector} has no pin ${pin}.`);
    else if (!row?.[1]) out.push(`${e.device} ${pins.connector}-${pin} is not assigned to ${bus} on Connections.`);
    // A shield pin may be shared, so it need not name the link.
    else if (row[1] !== bus && pin !== pins.shield) out.push(`${e.device} ${pins.connector}-${pin} carries ${row[1]}.`);
  }
  if (e.wiring === 'differential' && !pins.low) out.push(`${e.device} is differential but has no low pin.`);
  return out.length ? warn(out.join(' ')) : undefined;
}

/** LRUs that receive a signal on an analog link and publish it again. Each hop is timed on its own. */
export function analogChains(p: Project): Finding[] {
  const items = analogItems(p);
  return p.devices.flatMap((d) => items.filter((x) => x.message && x.signal && x.channel.receivers.some((r) => r.device === d.id)).flatMap((x): Finding[] => {
    const next = messagesWith(p, x.signal!.id).filter((m) => publishersOf(p, m).includes(d.id));
    if (!next.length) return [];
    const text = `${d.id} receives it on ${x.bus.name} and publishes it again in ${list(next.map((m) => m.name))}. Each hop is timed on its own against the end-to-end limit; the tool does not add them.`;
    return [{ id: `analog-chain:${x.channel.id}/${d.id}`, rule: 'analog-chain', item: x.signal!.name, level: 'Info', text, evidence: next.map((m) => m.id).sort().join(', '), where: 'analog', devices: [d.id], targets: [toChannel(p, x, d.id)] }];
  }));
}
