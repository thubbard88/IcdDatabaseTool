import type { Signal } from '../model/types';
import { busLoad, loadFault, loadOpen, loadPartial } from '../busLoad';
import { provenInTime } from '../deliveries';
import { NO_SPECIFIED_DELAY, rateEnough, rateForDelay, slowText, tooSlow, type ReceiverDelay } from '../endToEndDelay';
import { ownWords, timedOut } from '../expected/limits';
import { frameName } from '../frames';
import { carriesFrames } from '../framing';
import { isPositive } from '../inputFaults';
import { messagesWith } from '../lookup';
import { devicesOn, list, messageById, plural, realizationsOn, signalById } from '../routing';
import { realizationText } from '../sources';
import type { TimingPath } from '../timing';
import type { SentFrame } from './analysis';
import { finding, readBy, rule, toFrame } from './rule';
import type { Finding, FindingTarget, Unassessed } from './types';

/** How often frames are sent, how long signals take to arrive, and how full the buses are. The rates are judged whether or not a delay can be worked out. */

const periodOf = (rateHz: number) => Number((1000 / rateHz).toPrecision(5));

export const inputTimeout = rule({
  id: 'input-timeout', needs: ['sent'],
  check: ({ p, sent }) => ({ findings: sent.flatMap(({ r, frames }) => frames.flatMap(({ f, item, at }) => timedOut(p, r, f.rateHz).map((x) => finding('input-timeout', `${f.id}/${x.receiver}/${x.input.id}`, {
    item, record: r.id, level: 'Error', text: `${at}Sent every ${periodOf(f.rateHz)} ms, and ${x.receiver} times out after ${x.timeoutMs} ms at ${x.input.name}.`,
    actual: `${f.rateHz} Hz`, expected: `${rateForDelay(x.timeoutMs)} or faster`, where: 'messages', devices: [x.receiver], targets: [toFrame(p, r, f)],
  })))) }),
});

/** Whether the frames of a message say which signals they carry, and carry all of them. */
export const carried = rule({
  id: 'carried', gives: ['membership', 'not-carried'], needs: ['sent'],
  check: ({ p, sent }) => ({ findings: sent.flatMap(({ r, frames }): Finding[] => {
    const unclear = frames.filter((x) => x.carries.ambiguous);
    if (unclear.length) return unclear.map(({ f, item, at }) => finding('membership', f.id, { item, record: r.id, level: 'Warning', text: `${at || `${f.id}: `}Does not say which signals it carries, so their rates cannot be checked.`, where: 'messages', devices: [], targets: [toFrame(p, r, f)] }));
    if (!frames.length) return [];
    const seen = new Set(frames.flatMap((x) => x.carries.signalIds));
    const lost = (messageById(p, r.messageId)?.signalIds ?? []).filter((id) => !seen.has(id));
    return lost.length ? [finding('not-carried', r.id, { item: realizationText(p, r), record: r.id, level: 'Warning', text: `No frame carries ${list(lost.map((id) => signalById(p, id)?.name ?? id))}.`, evidence: [...lost].sort().join(', '), where: 'messages', devices: [], targets: [{ label: realizationText(p, r), action: 'Open', screen: 'messages', param: r.messageId, target: { realization: r.id } }] })] : [];
  }) }),
});

/** The signals of a frame that are sent at a rate of their own, with the rate that is needed. */
const periodic = (x: SentFrame) => x.needed.filter(({ signal: s }) => !s.onChange && isPositive(s.rateHz));

export const rate = rule({
  id: 'rate', says: 'Every periodic signal is sent at least as fast as it needs', needs: ['sent', 'required'],
  check: ({ p, sent, required }) => {
    const findings: Finding[] = [];
    let compared = 0;
    const onChange = new Set<string>();
    /** Sent in a frame, and nobody has said how often it is needed. */
    const unrequired = new Map<string, Signal>();
    for (const { r, frames } of sent) for (const x of frames) {
      const { f, name } = x;
      for (const { signal: s } of x.needed) if (s.onChange) onChange.add(s.name); else if (s.rateHz === undefined) unrequired.set(s.id, s);
      for (const { signal: s, rateBy } of periodic(x)) {
        compared += 1;
        if (f.rateHz >= s.rateHz!) continue;
        const text = `Sent at ${f.rateHz} Hz in ${name || realizationText(p, r)}, slower than the ${rateBy.length ? `${s.rateHz} Hz ${ownWords(rateBy)}` : `required ${s.rateHz} Hz`}.`;
        findings.push(finding('rate', `${f.id}/${s.id}`, { item: `${s.name} on ${r.bus}`, level: 'Error', text: rateBy.length ? text : text + readBy(p, r), evidence: `${text} | ${f.rateHz} Hz | ${s.rateHz} Hz or faster`, actual: `${f.rateHz} Hz`, expected: `${s.rateHz} Hz or faster`, where: 'messages', devices: [], targets: [toFrame(p, r, f, undefined, s.id)] }));
      }
    }
    // A signal that nothing carries is not sent fast enough either. The finding is that of the frame, link or route.
    const missed = [...required.unsent, ...required.signals.filter((x) => x.state === 'not carried')].some(({ signal: s }) => !s.onChange && isPositive(s.rateHz));
    return {
      findings, holds: !findings.length && compared > 0 && !missed && !unrequired.size,
      unassessed: [
        ...[...unrequired.values()].map((s): Unassessed => ({ item: s.name, where: 'signals', param: s.id, gap: `${s.id} required rate`, covers: [s.name], text: 'No required rate is stated, so the rate it is sent at is not compared with anything.' })),
        ...(onChange.size ? [{ item: 'Signals sent on change', text: `${list([...onChange])} ${onChange.size === 1 ? 'has' : 'have'} no fixed rate to compare with.`, where: 'signals' as const, gap: 'on change', covers: [...onChange] }] : []),
      ],
    };
  },
});

export const specifiedDelay = rule({
  id: 'specified-delay', says: 'Every frame is sent often enough for the specified delay of its signals', needs: ['sent'],
  check: ({ p, sent }) => {
    const findings: Finding[] = [];
    let held = 0;
    let doubtful = false;
    for (const { r, frames } of sent) for (const { f, name, needed } of frames) for (const { signal: s } of needed) {
      if (s.latencyMs === undefined) continue;
      // A signal sent on change is still sent only when its frame is.
      if (!(isPositive(s.latencyMs) && isPositive(f.rateHz))) { doubtful = true; continue; }
      held += 1;
      if (tooSlow(s.latencyMs, f.rateHz)) findings.push(finding('specified-delay', `${f.id}/${s.id}`, { item: `${s.name} on ${r.bus}`, level: 'Error', text: `${name ? `In ${name}. ` : ''}${slowText(s.latencyMs, f.rateHz)}`, actual: `${f.rateHz} Hz, every ${periodOf(f.rateHz)} ms`, expected: `${rateForDelay(s.latencyMs)} or faster, every ${s.latencyMs} ms`, where: 'messages', devices: [], targets: [toFrame(p, r, f, undefined, s.id)] }));
    }
    return { findings, holds: !findings.length && held > 0 && !doubtful };
  },
});

export const rateFaster = rule({
  id: 'rate-faster', needs: ['sent'],
  check: ({ p, sent }) => ({ findings: sent.flatMap(({ r, frames }): Finding[] => {
    const fast = frames.flatMap((x) => periodic(x).flatMap(({ signal: s }) => {
      const enough = rateEnough(s, s.rateHz!);
      const at = `${s.name}${x.name ? ` in ${x.name}` : ''} at ${x.f.rateHz} Hz`;
      return x.f.rateHz >= s.rateHz! && x.f.rateHz > enough ? [{ is: `${at}, ${enough} Hz required`, was: `${at}, needs ${enough} Hz`, why: enough === s.rateHz ? '' : ` for its delay of ${s.latencyMs} ms` }] : [];
    }));
    return fast.length ? [finding('rate-faster', r.id, { item: realizationText(p, r), record: r.id, level: 'Info', text: `Sent faster than required: ${fast.map((x) => x.is + x.why).join('; ')}.`, evidence: `Sent faster than required: ${fast.map((x) => x.was).join('; ')}.`, where: 'messages', devices: [], targets: frames.map((x) => toFrame(p, r, x.f)) })] : [];
  }) }),
});

const fmt = (ms: number) => ms.toFixed(1);
const byGuess = (r: ReceiverDelay) => r.status === 'estimated' && !r.late;
/** " to RX-2" where what is said holds for some receivers of these paths and not for others. */
const onlyTo = (paths: TimingPath[], holds: (r: ReceiverDelay) => boolean) => {
  const results = paths.flatMap((x) => x.results);
  return results.every(holds) ? '' : ` to ${list([...new Set(results.filter(holds).map((r) => r.receiver))])}`;
};

/** Of the paths on buses. Analog links are in the rule `analog`. */
export const latency = rule({
  id: 'latency', gives: ['delay-unlimited', 'latency'], needs: ['required'],
  check: ({ p, required }) => {
    const findings: Finding[] = [];
    const unassessed: Unassessed[] = [];
    const groups = new Map<string, TimingPath[]>();
    for (const path of required.paths) { const same = groups.get(path.realization.id); if (same) same.push(path); else groups.set(path.realization.id, [path]); }
    const waiting = new Map<string, ReceiverDelay[]>();
    for (const paths of groups.values()) {
      const { message, bus } = paths[0];
      const item = realizationText(p, { messageId: message.id, bus: bus.name });
      const lateAt = (x: TimingPath) => x.results.filter((r) => r.late);
      const devicesOf = (xs: TimingPath[]) => [...new Set(xs.flatMap(lateAt).map((r) => r.receiver))];
      // One target for each signal and receiver that is late, so a reviewer goes straight to the case that fails.
      const compare = (xs: TimingPath[]): FindingTarget[] => xs.flatMap((x) => (x.results.length ? lateAt(x).map((r) => r.receiver) : [undefined]).map((receiver) => ({
        label: [`${x.signal.name}${receiver ? ` to ${receiver}` : ''}`, frameName(bus, x.frame)].filter(Boolean).join(' in '), action: 'Compare rates' as const, screen: 'timing' as const, param: x.signal.id,
        target: { realization: x.realization.id, frame: x.frame.id, signal: x.signal.id, ...(receiver ? { receiver } : {}) },
      })));
      const about = paths[0].realization.id;
      const limited = paths.filter((x) => x.limitMs !== undefined);
      const stuck = paths.filter((x) => x.status === 'overloaded');
      if (stuck.length) findings.push(finding('delay-unlimited', about, { item, level: 'Error', where: 'timing', text: `No limit can be put on the delay. ${stuck[0].bound.status === 'overload' ? stuck[0].bound.reason : ''}`.trim(), devices: devicesOf(stuck), targets: compare(stuck) }));
      // A known part that is over the limit is late whatever is still missing, since the rest can only add.
      const late = paths.filter((x) => x.late && x.status !== 'overloaded');
      if (late.length) {
        const worst = Math.max(...late.map((x) => -x.knownMarginMs!));
        const limits = [...new Set(late.map((x) => x.limitMs!))];
        const unset = [...new Set(late.flatMap(lateAt).filter((r) => r.missing.length).map((r) => r.receiver))];
        findings.push(finding('latency', about, {
          item, level: 'Error', where: 'timing', targets: compare(late),
          actual: `${fmt(worst)} ms over${unset.length ? ' or more' : ''}`, expected: limits.map((x) => `${x} ms`).join(', '),
          text: `${plural(late.length, 'signal')}${onlyTo(late, (r) => r.late)} can arrive ${fmt(worst)} ms past ${limits.length === 1 ? `${late.length === 1 ? 'its' : 'their'} ${limits[0]} ms end-to-end limit` : 'their end-to-end limits'}${late.some((x) => x.byEstimate) ? ', by estimate' : ''}.${unset.length ? ` The sampling of ${list(unset)} is not fully configured and can only add to this.` : ''}`,
          devices: devicesOf(late),
        }));
      }
      const guess = limited.filter((x) => x.results.some(byGuess));
      if (guess.length) unassessed.push({ item, where: 'timing', gap: `${about} estimate`, covers: guess.map((x) => x.signal.name), text: `${plural(guess.length, 'signal')}${onlyTo(guess, byGuess)} ${guess.length === 1 ? 'is' : 'are'} within the end-to-end limit by estimate only: every other frame is taken to go first once. ${guess[0].bound.status === 'unknown' ? guess[0].bound.reason : ''}`.trim() });
      const nowhere = limited.filter((x) => !x.results.length && !x.late);
      if (nowhere.length) unassessed.push({ item, where: 'routing', param: message.id, gap: `${about} no receiver`, covers: nowhere.map((x) => x.signal.name), text: `${plural(nowhere.length, 'signal')} with an end-to-end limit ${nowhere.length === 1 ? 'reaches' : 'reach'} no receiver on this bus, so there is no end-to-end delay to judge.` });
      for (const r of paths.flatMap((x) => x.results)) if (r.sampling.missing.length) { const same = waiting.get(r.receiver); if (same) same.push(r); else waiting.set(r.receiver, [r]); }
    }
    // One entry for each LRU to fill in, however many signals wait for it.
    for (const [device, results] of waiting) {
      unassessed.push({ item: device, where: 'devices', param: device, gap: `${device} ${results[0].sampling.missing.join(' ')}`, covers: results.map((r) => r.path.signal.name), text: `${list(results[0].sampling.missing)}. The delay of ${list([...new Set(results.map((r) => r.path.signal.name))])} to it is incomplete.` });
    }
    return { findings, unassessed };
  },
});

/** Only what is missing before there is a delay to judge. */
export const delayInputs = rule({
  id: 'delay-inputs', gives: [], needs: ['required'],
  check: ({ p, required: { untimed } }) => {
    const reasons = new Map<string, typeof untimed>();
    for (const x of untimed) { const same = reasons.get(x.reason); if (same) same.push(x); else reasons.set(x.reason, [x]); }
    return { unassessed: [
      ...p.signals.filter((x) => !x.retiredBy && x.endToEndMs !== undefined && x.latencyMs === undefined && messagesWith(p, x.id).length).map((s): Unassessed => (
        { item: s.name, where: 'signals', param: s.id, gap: `${s.id} specified delay`, covers: [s.name], text: `${NO_SPECIFIED_DELAY}. It has an end-to-end limit of ${s.endToEndMs} ms, and its delay is incomplete without it.` })),
      ...[...reasons].map(([reason, mine]): Unassessed => {
        const open = [...new Set(mine.map((x) => x.realization))];
        const ids = open.map((r) => r.id).join(', ');
        const names = mine.map((x) => x.signal.name);
        return { item: [...new Set(open.map((r) => realizationText(p, r)))].join(', '), record: ids, about: ids, where: 'messages', gap: reason, covers: names, text: `${reason}, so the delay of ${list([...new Set(names)])} is not checked.` };
      }),
    ] };
  },
});

/** Only says when it holds, for buses and analog links together. Where it does not, `latency` and `analog` say why. */
export const inTime = rule({
  id: 'in-time', gives: [], says: 'Every signal with an end-to-end limit arrives in time, and not by estimate only', needs: ['required'],
  // Late is also a path on a bus where no subscriber is reached.
  check: ({ p, required }) => ({ holds: !required.paths.some((x) => x.limitMs !== undefined && x.late) && provenInTime(p, required) }),
});

export const load = rule({
  id: 'bus-load', says: 'Every bus is under its load limit',
  check: ({ p }) => {
    const findings: Finding[] = [];
    const unassessed: Unassessed[] = [];
    // A bus that carries frames but cannot be judged is said to be so, and keeps the rule from passing.
    let unjudged = false;
    for (const b of p.buses.filter(carriesFrames)) {
      const load = busLoad(p, b);
      if (load.over) findings.push(finding('bus-load', b.name, { item: b.name, level: 'Error', text: loadFault(b, load)!, actual: load.text, expected: `${load.ceilingPct}% or less`, where: 'buses', devices: devicesOn(p, b.name).map((d) => d.id), targets: [{ label: b.name, action: 'Open', screen: 'buses', param: b.name }] }));
      if (!realizationsOn(p, b.name).some((r) => r.frames.length)) continue;
      // Even when the part that is known is already over the limit.
      const partial = loadPartial(load);
      if (partial) unassessed.push({ item: b.name, text: partial, where: 'messages' });
      const why = loadOpen(b, load);
      if (why) unassessed.push({ item: b.name, text: why, where: 'buses', param: b.name, gap: why.replace(load.text, '') });
      if (why || partial) unjudged = true;
    }
    return { findings, unassessed, holds: !findings.length && !unjudged };
  },
});
