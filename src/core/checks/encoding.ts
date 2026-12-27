import { asBus, encodingProtocols } from '../eligibility';
import type { InstanceDesign } from '../instances/types';
import type { Bus, Frame, Project } from '../model/types';
import { orderGaps } from '../byteOrder';
import { assess, assessFrame, boundsProblems, coarseStep, rangeShort } from '../encoding';
import { neededOn, ownWords } from '../expected/limits';
import { addressTwins, beside00, codeEntries, frameAddress, frameName, frameProblem, labelDoubt, parseAddress, wordOn } from '../frames';
import { carriesFrames, limitUnread } from '../framing';
import { overlaps } from '../layout';
import { addressProblem, addressWords, delayRule, payloadLimit, valueOf, type ScheduleId } from '../protocols';
import { list, messageById, plural } from '../routing';
import { realizationText } from '../sources';
import type { FrameAt } from './analysis';
import { finding, readBy, rule, toFrame } from './rule';
import type { Finding, Unassessed } from './types';

/** Whether frames, their IDs and their layouts hold what they are said to. */

export const overlap = rule({
  id: 'overlap', says: 'No fields overlap in any frame or word', needs: ['frames'],
  check: ({ p, frames }) => ({ findings: frames.flatMap(({ r, f, item, at }) =>
    (f.layout ? overlaps(f.layout) : []).map(([a, b]) => finding('overlap', `${f.id}/${a.tag}/${b.tag}`, { item, record: r.id, level: 'Error', text: `${at}${a.name} and ${b.name} overlap.`, where: 'messages', devices: [], targets: [a, b].map((x) => ({ ...toFrame(p, r, f, x.tag, x.signalId), label: x.name })) }))) }),
});

export const payload = rule({
  id: 'payload', says: 'Every frame and field fits its payload', needs: ['frames'],
  check: ({ p, frames }) => {
    const findings = frames.flatMap(({ r, f, bus, item, at }) =>
      (bus ? boundsProblems(bus, f) : []).map((text) => finding('payload', `${f.id}/${text}`, { item, record: r.id, level: 'Error', text: at + text, where: 'messages', devices: [], targets: [toFrame(p, r, f)] })));
    const used = new Set(frames.map((x) => x.r.bus));
    return {
      findings,
      // With no limit to hold the frames of a bus to, nothing shows that they fit.
      holds: !findings.length && !frames.some((x) => x.bus && payloadLimit(x.bus).status === 'unassessed'),
      unassessed: p.buses.filter((b) => used.has(b.name)).flatMap((b): Unassessed[] => {
        const limit = payloadLimit(b);
        // Settings that cannot be read are reported with the load.
        return limit.status === 'unassessed' && !limitUnread(b).length ? [{ item: b.name, text: `${limit.reason.replace(/\.$/, '')}, so the payload of its frames is not checked.`, where: 'buses', param: b.name }] : [];
      }),
    };
  },
});

export const encoding = rule({
  id: 'encoding', says: 'Every field assessed holds its signal’s full range and resolution', needs: ['frames', 'design'],
  check: ({ p, frames, design }) => {
    const findings: Finding[] = [];
    const unassessed: Unassessed[] = [];
    let judged = 0;
    for (const { r, f, bus, item, at } of frames) {
      const { layout } = f;
      if (!layout) {
        if (!r.example) unassessed.push({ item, record: r.id, about: `${r.id} on ${r.bus}`, text: `${at}No bit layout yet, so its fields are not checked.`, where: 'messages' });
        continue;
      }
      if (!r.example) unassessed.push(...orderGaps(bus, layout).map((text) => ({ item, record: r.id, about: `${r.id} on ${r.bus}`, text: at + text, where: 'messages' as const, param: r.messageId })));
      const needs = neededOn(p, r);
      for (const { field, signal: s, got } of assessFrame(p, f, (x) => needs(x).signal)) {
        const coarse = coarseStep(got);
        const by = needs(s).stepBy;
        const unfit = `${at}The field does not hold it: ${got.reasons.join('; ')}.${by.length && got.reasons.some((x) => x.startsWith('it needs steps')) ? ` The step is one ${ownWords(by)}.` : ''}`;
        if (got.status === 'unassessed') unassessed.push({ item: `${s.name} on ${r.bus}`, text: `${at}Range and resolution not checked: ${list(got.reasons)}.`, where: 'messages' });
        else judged += 1;
        // A step that is only too coarse is a fact of what the unit sends, and matters to those who receive it.
        if (got.status === 'fails') findings.push(finding('encoding', `${f.id}/${field.tag}/${s.id}`, { item: `${s.name} on ${r.bus}`, level: 'Error', text: coarse ? `${messageById(p, r.messageId)?.name ?? item} carries ${s.name} in steps of ${coarse.step}; required is ${coarse.required}${by.length ? `, a step ${ownWords(by)}.` : `.${readBy(p, r)}`}` : unfit, evidence: unfit, where: 'messages', devices: [], targets: [toFrame(p, r, f, field.tag, s.id)] }));
      }
    }
    if (design) findings.push(...shortOffBus(p, design));
    return { findings, unassessed, holds: !findings.length && judged > 0 };
  },
});

/**
 * The newest revision of each description, for the messages that are on no bus: a draft that no LRU uses yet, above all. Only the
 * range is judged here. A scale that does not hold it can come from a supplier's workbook, and has to be seen before an LRU gets it.
 */
function shortOffBus(p: Project, d: InstanceDesign): Finding[] {
  const sent = new Set(d.realizations.map((r) => r.messageId));
  const onBus = new Set(d.messages.filter((m) => sent.has(m.id)).map((m) => m.definition));
  const revisions = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  const signals = new Map(p.signals.filter((s) => !s.retiredBy).map((s) => [s.id, s]));
  const out = new Map<string, Finding>();
  for (const owner of d.interfaces) {
    const own = owner.revisions.at(-1);
    for (const o of own?.outputs ?? []) {
      const m = revisions.get(o.definition);
      if (!m || onBus.has(m.id)) continue;
      for (const e of m.encodings) {
        if (!o.encodings.includes(e.id)) continue;
        const bus = asBus(encodingProtocols(p, m, e)[0] ?? '');
        for (const f of e.frames as Frame[]) for (const field of f.layout?.fields ?? []) {
          const entries = codeEntries(field);
          for (const c of entries) {
            const s = signals.get(c.signalId ?? field.signalId ?? '');
            if (!s || !rangeShort(s, f.layout!, field, c)) continue;
            // The range alone: what else is wrong with it is told once it is on a bus.
            const { resolution: _resolution, ...range } = s;
            const why = assess(range, f.layout!, field, c).reasons.filter((x) => x.startsWith('it needs ')).join('; ');
            const word = frameName(bus, f);
            const item = `${s.name} in ${own!.name} ${own!.label}`;
            const id = `${m.id}/${f.id}/${field.tag}/${s.id}`;
            out.set(id, finding('encoding', id, {
              item, level: 'Error', text: `${m.name} ${m.label}${word ? `, ${word}` : ''}: The field does not hold it: ${why}. No bus carries this message yet.`, where: 'descriptions', devices: [],
              targets: [{ label: item, action: 'Open', screen: 'descriptions', target: { interface: owner.id, revision: own!.id, tab: 'revisions' } }],
            }));
          }
        }
      }
    }
  }
  return [...out.values()];
}

export const unassignedLayout = rule({
  id: 'unassigned-layout',
  check: ({ p }) => ({ findings: p.realizations.filter((r) => r.unassignedLayout).map((r) => finding('unassigned-layout', r.id, {
    item: realizationText(p, r), record: r.id, level: 'Warning', text: 'A layout from an earlier version matches none of its frames, so it is not used. Auto-assign the message again.', where: 'messages', devices: [],
    targets: [{ label: realizationText(p, r), action: 'Open', screen: 'messages', param: r.messageId, target: { realization: r.id } }],
  })) }),
});

/** An ID that decides who goes first, beside a priority that says something else. */
export const priority = rule({
  id: 'priority', needs: ['frames'],
  check: ({ p, frames }) => ({ findings: frames.flatMap(({ r, f, bus, item, at }): Finding[] => {
    if (r.example) return [];
    const id = bus && valueOf(delayRule(bus.protocol))?.kind === 'priority' ? parseAddress(frameAddress(bus, f)) : undefined;
    return id !== undefined && f.priority !== undefined && f.priority !== id ? [finding('priority', f.id, { item, record: r.id, level: 'Warning', text: `${at}Priority ${f.priority} is stored beside ID ${frameAddress(bus, f)}. The bus goes by the ID, so the priority is not used. Clear it, or correct the ID.`, where: 'messages', devices: [], targets: [toFrame(p, r, f)] })] : [];
  }) }),
});

/** How the finding about two words with one label ends: by their source where both record it, and else by what is missing to tell them apart. */
function whyTwins(a: ScheduleId | undefined, b: ScheduleId | undefined): string {
  if (!a || !b) return '.';
  if (a.source !== undefined && b.source !== undefined) return `, with the same SDI ${a.source}.`;
  const lacks = (x: ScheduleId) => (x.note?.includes('carry data') ? 'uses bits 9 and 10 for data' : 'records no SDI value');
  const missing = [a, b].flatMap((x, i) => (x.source === undefined ? [`${i ? 'the other word' : 'this word'} ${lacks(x)}`] : []));
  return `. The two words cannot be told apart, as ${missing.join(' and ')}.`;
}

export const address = rule({
  id: 'address', gives: ['address', 'address-reused'], says: 'Every frame ID set is valid and used once', needs: ['frames'],
  check: ({ p, frames }) => {
    const on = new Map<string, FrameAt[]>();
    for (const x of frames) if (!x.r.example) { const same = on.get(x.r.bus); if (same) same.push(x); else on.set(x.r.bus, [x]); }
    const known = (b: Bus, x: FrameAt) => frameAddress(b, x.f) || labelDoubt(b, x.f);
    const unread = p.buses.flatMap((b): Unassessed[] => { const a = addressProblem(b, '0'); return a.status === 'unassessed' && on.has(b.name) ? [{ item: b.name, text: `${a.reason.replace(/\.$/, '')}, so the IDs of its frames are not checked.`, where: 'buses', param: b.name }] : []; });
    const findings = p.buses.flatMap((b): Finding[] => {
      const here = (on.get(b.name) ?? []).filter((x) => known(b, x));
      return here.flatMap((x, i): Finding[] => {
        const bad = frameProblem(b, x.f);
        if (bad) return [finding('address', x.f.id, { item: x.item, record: x.r.id, level: 'Error', text: x.at + bad, where: 'messages', devices: [], targets: [toFrame(p, x.r, x.f)] })];
        // One that clashes for certain is told before one that only may.
        const twins = addressTwins(b, here.slice(0, i), x.f);
        const word = wordOn(b, x.f);
        const first = twins.find((y) => !beside00(word, wordOn(b, y.f))) ?? twins[0];
        if (!first) return [];
        const used = `${x.at}${frameAddress(b, x.f)} is already used by ${realizationText(p, first.r)}`;
        // Evidence stays what it was before the source of a word was told apart, so that nothing decided about it is opened again.
        const other = beside00(word, wordOn(b, first.f));
        const text = other === undefined ? used + whyTwins(word, wordOn(b, first.f))
          : `${used}, with SDI 00 beside ${other}. 00 can mean all receivers, so a receiver of ${other} may take both. Accept this if 00 is a source of its own here.`;
        // A warning is accepted for what it says, so that another pair of sources opens it again.
        return [finding('address-reused', x.f.id, { item: x.item, record: x.r.id, level: other === undefined ? 'Error' : 'Warning', text, evidence: other === undefined ? `${used}.` : text, where: 'messages', devices: [], targets: [x, first].map((y) => toFrame(p, y.r, y.f)) })];
      });
    });
    const without = p.buses.filter((x) => carriesFrames(x) && addressProblem(x, '0').status !== 'none').flatMap((b): Unassessed[] => {
      const none = (on.get(b.name) ?? []).filter((x) => !known(b, x));
      return none.length ? [{ item: b.name, text: `${plural(none.length, 'frame')} of ${list([...new Set(none.map((x) => messageById(p, x.r.messageId)?.name ?? x.r.id))])} ${none.length === 1 ? 'has' : 'have'} no ${addressWords(b).noun}, so its use and priority are not checked.`, where: 'messages', gap: `${b.name} frame ID`, covers: none.map((x) => x.f.id) }] : [];
    });
    return { findings, unassessed: [...unread, ...without], holds: !findings.length && !unread.length };
  },
});
