import { designOfStored, keptToShow } from '../../storage/records';
import type { Frame, LayoutField, Message, Project, Realization } from '../../core/model/types';
import { analogChecks, figuresWith } from './analogChecks';
import { busLoad, frameGap, loadAssumption, loadFault, loadOpen, loadPartial } from './busLoad';
import { orderGaps } from './byteOrder';
import type { CheckReport, Finding, ScreenId } from './checks';
import { builtHeader, codegenBuses, type Definition } from './codegen';
import type { Deliveries, DeliveryRoute, SignalDelivery } from './deliveries';
import { sortFindings } from './dispositions';
import { assessFrame } from './encoding';
import { neededOn } from './expected/limits';
import { definitionGaps } from './endToEnd';
import { codeEntries, frameName, frameSignals } from './frames';
import { carriesFrames } from './framing';
import { addressWords, carriesChannels } from '../../core/protocols';
import type { Target } from './router';
import { busByName, list, messageById, plural } from './routing';
import { messageText } from './sources';
import { delayText, marginText } from './timing';
import type { PathRef } from './timingSelection';
import { unresolvedRoute } from './unresolved';
import { DELIVERY_VERDICT, VERDICTS, worstVerdict, type Verdict } from './verdict';

/**
 * What has been checked in the project, counted in five words. It judges
 * nothing itself: every reason comes from the checks, the deliveries, the load,
 * the encoding and the header generator. Each expected item is in its row once,
 * with every reason that applies, and its word is the worst of them.
 */

export interface Reason { verdict: Verdict; text: string; /** Who accepted the warning, and why. It changes no verdict. */ accepted?: string }
export interface HealthLink { label: string; screen: ScreenId; param?: string; target?: Target }
export interface HealthItem {
  /** Unique in its row. */
  key: string;
  name: string;
  /** The message, bus or receiver it is about. */
  detail?: string;
  verdict: Verdict;
  reasons: Reason[];
  /** What the verdict rests on. */
  evidence: string;
  link: HealthLink;
  /** The way over a bus that the verdict is of, when it fails its limit or cannot be judged. */
  unresolved?: PathRef;
}
export type RowId = 'inputs' | 'definition' | 'assignment' | 'encoding' | 'latency' | 'load' | 'headers';
export interface HealthRow {
  id: RowId;
  label: string;
  /** What one item is. */
  unit: string;
  /** Said when there are none. */
  none: string;
  items: HealthItem[];
  counts: Record<Verdict, number>;
}
export interface Health { rows: HealthRow[]; /** Deliveries of signals that have no end-to-end limit. */ unlimited: number }

type Known = Pick<HealthItem, 'key' | 'name' | 'detail' | 'evidence' | 'link' | 'unresolved'>;
/** With nothing against it an item has passed, unless `otherwise` says why not. */
const itemOf = (known: Known, reasons: Reason[], otherwise: Reason = { verdict: 'Verified', text: 'Nothing is missing and no check found a problem.' }): HealthItem => {
  const all = reasons.length ? reasons : [otherwise];
  const verdict = worstVerdict(all.map((r) => r.verdict));
  const seen = new Set<string>();
  // The reasons for the verdict first.
  const ordered = [...all.filter((r) => r.verdict === verdict), ...all.filter((r) => r.verdict !== verdict)];
  return { ...known, verdict, reasons: ordered.filter((r) => !seen.has(r.text) && seen.add(r.text)) };
};

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const have = m.get(k); if (have) have.push(v); else m.set(k, [v]); };
const row = (id: RowId, label: string, unit: string, none: string, items: HealthItem[]): HealthRow => {
  const counts = Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>;
  for (const x of items) counts[x.verdict] += 1;
  return { id, label, unit, none, items, counts };
};

/** The part of a field that holds one signal. A field can hold several, each in its own entry. */
const partOf = (field: LayoutField, id: string): LayoutField => {
  const entries = codeEntries(field).filter((c) => (c.signalId ?? field.signalId) === id);
  return entries.length ? { ...field, code: entries } : field;
};

/** What a route comes to, in the words of Timing. */
function sayRoute({ state, reasons, result }: DeliveryRoute): string {
  if (state === 'incomplete' && reasons.length) return `${list(reasons)}.`;
  if (!result) return `${state}.`;
  if (state === 'overloaded') return 'overloaded, so no limit can be put on its delay.';
  return `${delayText(result)}. Limit ${result.limitMs} ms, margin ${marginText(result)}.`;
}

/** Rules about where a frame or channel is put, by the record they name. */
const PLACE_RULES = new Set(['invalid-input', 'input-timeout', 'address', 'address-reused', 'payload', 'unassigned-layout', 'analog-shape', 'analog-ends', 'analog-quantity']);
/** The same, for one signal in it. */
const RATE_RULES = new Set(['rate', 'specified-delay', 'analog-rate']);
const ENCODING_CASES = new Set(['analog-type', 'analog-scaling', 'analog-saturation', 'analog-resolution', 'analog-noise', 'analog-dnl', 'analog-accuracy']);

/** Call it inside `withBusTypes` of the project, with results of the same project. */
export function healthOf(p: Project, report: CheckReport, deliveries: Deliveries): Health {
  const accepted = new Map(sortFindings(report, p.dispositions).accepted.map((a) => [a.finding.id, `${a.decision.reviewer}: ${a.decision.reason}`]));
  const failed = (f: Finding, text = f.text): Reason => ({ verdict: 'Failed', text, ...(accepted.has(f.id) ? { accepted: accepted.get(f.id) } : {}) });
  const open = (text: string): Reason => ({ verdict: 'Unassessed', text });

  // Every finding by the records it names, so that no list is gone through for each item.
  const byId = new Map(report.findings.map((f) => [f.id, f]));
  const byRecord = new Map<string, Finding[]>();
  for (const f of report.findings) {
    if (f.level === 'Info') continue;
    const about = new Set(f.targets.flatMap((t) => [t.target?.frame, t.target?.channel, t.target?.realization && !t.target.frame && !t.target.channel ? t.target.realization : undefined]).filter((x) => x !== undefined));
    for (const id of about) push(byRecord, id, f);
  }
  const signalOf = new Map(p.signals.map((s) => [s.id, s]));
  const notCarried = new Map<string, Finding[]>();
  for (const f of report.findings) if (f.rule === 'not-carried' && f.targets[0]?.param) push(notCarried, f.targets[0].param, f);
  const about = (id: string, rules: Set<string>) => (byRecord.get(id) ?? []).filter((f) => rules.has(f.rule));

  const given = inputs();
  return {
    rows: [
      row('definition', 'Signal definition', 'signals', 'No signals are defined.', definitions()),
      row('assignment', 'Physical assignment', 'signals in messages, and discretes', 'No message holds a signal, and there are no discretes.', assignments()),
      ...(given.length ? [row('inputs', 'Needs', 'needs of the descriptions of LRUs', 'No LRU has a description with needs.', given)] : []),
      row('encoding', 'Encoding', 'signals in frames and analog channels', 'No frame or analog channel holds a signal.', encodings()),
      row('latency', 'Receiver latency', 'required deliveries, each to one receiver', 'No signal has a receiver, and there are no discretes.', latencies()),
      row('load', 'Bus utilization', 'buses that carry frames', 'No bus carries frames.', loads()),
      row('headers', 'Header generation', 'headers, in C and in C++ for each bus', 'Nothing is put on a bus or an analog link, so there is no header to generate.', headers()),
    ],
    unlimited: deliveries.signals.filter((x) => x.signal.endToEndMs === undefined).length,
  };

  /** What each LRU needs by its interface, and whether it has it. */
  function inputs(): HealthItem[] {
    if (!p.records?.interfaces.length) return [];
    const design = designOfStored(keptToShow(p));
    const pins = new Map(design.interfaces.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
    const nameOf = new Map(p.devices.map((d) => [d.uid ?? d.id, d.id]));
    const found = (about: string) => { const f = byId.get(`instance-input:${about}`); return f && f.level !== 'Info' ? [failed(f)] : []; };
    // One finding is of all who read the message.
    const wires = report.findings.filter((f) => f.rule === 'instance-input' && f.id.endsWith('/wire'));
    const astray = (messageId: string, receiver: string) => wires.filter((f) => f.id.startsWith(`instance-input:${messageId}/`) && f.devices.includes(receiver)).map((f) => failed(f));
    return design.devices.flatMap((d) => (pins.get(d.interfaceRevision ?? '')?.inputs ?? []).map((i): HealthItem => {
      const sources = design.subscriptions.filter((s) => s.device === d.id && s.input === i.id);
      const receiver = nameOf.get(d.id) ?? d.id;
      const from = sources.flatMap((s) => { const m = messageById(p, s.messageId); return m ? [messageText(p, m)] : []; });
      const known: Known = {
        key: `${d.id}/${i.id}`, name: i.name, detail: `${i.required ? 'required' : 'optional'}, of ${receiver}`, evidence: from.length ? `Reads ${list(from)}` : 'No source',
        link: { label: 'Open LRU', screen: 'devices', param: receiver },
      };
      if (!sources.length && !i.required) return itemOf(known, [{ verdict: 'N/A', text: 'Optional, and not used.' }]);
      return itemOf(known, [
        ...found(`${d.id}/${i.id}`), ...found(`${d.id}/${i.id}/several`),
        ...sources.flatMap((s) => [
          ...found(`${s.id}/revision`), ...found(`${s.id}/wire`), ...astray(s.messageId, receiver), ...found(`${s.id}/twice`), ...(s.bindings ?? []).flatMap((b) => found(`${s.id}/${b.realizationId}/${b.port}`)),
          ...deliveries.signals.filter((x) => x.message.id === s.messageId && x.receiver === receiver && (x.state === 'disconnected' || x.state === 'not carried')).map(lost),
        ]),
      ], { verdict: 'Verified', text: 'It has a source that it accepts, and the source reaches it.' });
    }));
  }

  function definitions(): HealthItem[] {
    const own = new Map<string, Finding[]>();
    for (const f of report.findings) {
      if (f.rule === 'unique-signal') push(own, f.item, f);
      else if (f.rule === 'range' || (f.rule === 'invalid-input' && f.where === 'signals')) for (const t of f.targets) if (t.param) push(own, t.param, f);
    }
    return p.signals.map((s, i) => {
      const known: Known = {
        // An ID used twice is a fault to show, not one to trip over.
        key: `${s.id}/${i}`, name: s.name, detail: s.id, link: { label: 'Open signal', screen: 'signals', param: s.id },
        evidence: [s.type + (s.unit ? `, ${s.unit}` : ''), s.range && `range ${s.range}`, s.resolution && `resolution ${s.resolution}`, s.onChange ? 'sent on change' : s.rateHz !== undefined && `${s.rateHz} Hz`, s.latencyMs !== undefined && `specified delay ${s.latencyMs} ms`].filter(Boolean).join(', '),
      };
      if (s.retiredBy) return itemOf(known, [{ verdict: 'N/A', text: `Retired in favour of ${s.retiredBy}, so nothing is asked of it.` }]);
      const found = [...new Set([...(own.get(s.id) ?? []), ...(own.get(s.name) ?? [])])];
      return itemOf(known, [...found.map((f) => failed(f)), ...definitionGaps(s).map(open)]);
    });
  }

  /** Why a signal does not get to a receiver, in the words of the finding where there is one. */
  function lost(d: SignalDelivery): Reason {
    const f = byId.get(`routing-undelivered:${d.message.id}/${d.receiver}`);
    if (d.state === 'disconnected') return f ? failed(f) : { verdict: 'Failed', text: d.publishers.length ? `No route brings it to ${d.receiver}.` : `Nobody publishes ${messageText(p, d.message)}, so it does not arrive at ${d.receiver}.` };
    const missing = notCarried.get(d.message.id)?.find((x) => x.evidence.split(', ').includes(d.signal.id));
    return { ...(missing ? failed(missing) : { verdict: 'Failed' as const }), text: `No frame or channel carries it to ${d.receiver}.` };
  }

  function assignments(): HealthItem[] {
    const arriving = new Map<string, SignalDelivery[]>();
    for (const d of deliveries.signals) push(arriving, `${d.message.id}\n${d.signal.id}`, d);
    const issues = new Map<string, Finding[]>();
    const retired = new Map<string, Finding>();
    const ofBus = new Map<string, Reason[]>();
    const unnamed = new Map<string, string>();
    for (const f of report.findings) {
      if (/^routing-(no-publisher|publishers|publisher-off-bus|no-subscriber)$/.test(f.rule)) push(issues, f.targets[0].param!, f);
      else if (f.rule.startsWith('instance-') && f.rule !== 'instance-input' && f.level === 'Error') for (const t of f.targets) if (t.screen === 'messages' && t.param) push(issues, t.param, f);
      if (f.rule === 'retired-signal') retired.set(f.id, f);
      if (f.rule === 'transmitters') push(ofBus, f.targets[0].param!, failed(f));
    }
    for (const u of report.unassessed) {
      if (u.gap?.endsWith(' frame ID')) for (const id of u.covers ?? []) unnamed.set(id, 'has no ID yet');
      // Payloads or IDs on the bus that cannot be held to a limit. What is about its load has a gap.
      if (u.where === 'buses' && u.param && !u.gap) push(ofBus, u.param, open(u.text));
    }
    const signals = deliveries.placed.map(({ message: m, signal: s, carriers }): HealthItem => {
      const reasons: Reason[] = [];
      for (const f of issues.get(m.id) ?? []) reasons.push(f.rule === 'routing-no-subscriber' ? { ...failed(f), verdict: 'Unassessed', text: `${messageText(p, m)} has no receiver, so nobody can say where it has to go.` } : failed(f));
      const gone = retired.get(`retired-signal:${m.id}/${s.id}`);
      if (gone) reasons.push(failed(gone));
      const to = arriving.get(`${m.id}\n${s.id}`) ?? [];
      for (const d of to) {
        if (d.state === 'disconnected' || d.state === 'not carried') reasons.push(lost(d));
        else if (!d.routes.length) reasons.push(open(`${list(d.reasons)} to ${d.receiver}.`));
      }
      if (!carriers.length && !to.length) reasons.push({ verdict: 'Failed', text: 'No frame or channel is known to carry it.' });
      for (const { realization: r, bus, frame, channel } of carriers) {
        const name = frame ? `${frameName(bus, frame) || frame.id} on ${bus.name}` : `${channel!.id} on ${bus.name}`;
        for (const f of [...about((frame ?? channel!).id, PLACE_RULES), ...about(r.id, PLACE_RULES)]) {
          const other = f.rule === 'address-reused' && f.record !== r.id;
          reasons.push(failed(f, other ? `${name}: ${f.item} has the same ${addressWords(bus).noun}.` : `${name}: ${f.text}`));
        }
        for (const f of about((frame ?? channel!).id, RATE_RULES)) if (channel || f.targets.some((t) => t.target?.signal === s.id)) reasons.push(failed(f, `${name}: ${f.text}`));
        reasons.push(...(ofBus.get(bus.name) ?? []));
        if (!frame) continue;
        const gap = unnamed.get(frame.id);
        if (gap) reasons.push(open(`${name} ${gap}, so its use and priority are not checked.`));
        const size = frameGap(p, bus, r, frame);
        if (size) reasons.push(open(`${name} has ${size}.`));
      }
      // A rate that nothing asks for cannot have passed.
      const paced = carriers.some(({ frame, channel }) => frame || [channel!.source, ...channel!.receivers].some((e) => e.kind === 'converter'));
      if (paced && !s.onChange && carriers.some((c) => neededOn(p, c.realization)(s).signal.rateHz === undefined)) reasons.push(open('No required rate is stated, so the rate it is sent at is not compared with anything.'));
      const [first] = carriers;
      return itemOf({
        key: `${m.id}/${s.id}`, name: s.name, detail: `in ${messageText(p, m)}`,
        evidence: carriers.length ? `Carried by ${list([...new Set(carriers.map((c) => `${c.realization.id} on ${c.bus.name}`))])}${to.length ? `, required at ${list(to.map((d) => d.receiver))}` : ''}` : 'Not carried',
        link: to.some((d) => d.state === 'disconnected')
          ? { label: 'Open route', screen: 'routing', param: m.id, target: { receiver: to.find((d) => d.state === 'disconnected')?.receiver } }
          : { label: first ? 'Open assignment' : 'Open message', screen: 'messages', param: m.id, target: first && { realization: first.realization.id, ...(first.frame ? { frame: first.frame.id, signal: s.id } : {}) } },
      }, reasons);
    });
    return [...signals, ...deliveries.discretes.map((d) => itemOf({
      key: `discrete/${d.link}/${d.discrete.id}`, name: d.discrete.name, detail: `discrete on ${d.link}`, evidence: `From ${list(d.publishers) || 'nobody'} to ${d.receiver || 'nobody'}`, link: { label: 'Open discrete', screen: 'discretes', param: d.discrete.id },
    }, d.state === 'disconnected' ? [{ verdict: 'Failed', text: `${d.link} does not join ${list(d.publishers) || 'a sender'} to ${d.receiver || 'a receiver'}.` }] : []))];
  }

  function encodings(): HealthItem[] {
    const inFrames = p.realizations.filter((r) => !r.example).flatMap((r) => {
      const m = messageById(p, r.messageId);
      return r.frames.flatMap((f) => frameEncodings(r, m, f));
    });
    const { cases, gaps } = analogChecks(p, deliveries.analog);
    const ofChannel = new Map<string, typeof cases>();
    for (const c of cases) if (ENCODING_CASES.has(c.rule)) push(ofChannel, c.about.split('/')[0], c);
    const notes = new Map<string, string[]>();
    for (const g of gaps) if (ENCODING_CASES.has(g.rule)) push(notes, g.channel, g.text);
    const inChannels = p.realizations.filter((r) => !r.example && p.buses.some((b) => b.name === r.bus && carriesChannels(b))).flatMap((r) => (r.channels ?? []).flatMap((c): HealthItem[] => {
      const s = signalOf.get(c.signalId);
      const judged = ofChannel.get(c.id) ?? [];
      if (!s) return [];
      const faults = judged.filter((x) => x.state === 'fails').flatMap((x) => byId.get(`${x.rule}:${x.about}`) ?? []);
      const missing = !judged.length || judged.some((x) => x.state === 'open') ? notes.get(c.id) ?? ['A figure it is judged by is not stated.'] : [];
      const assumed = figuresWith(c, 'assumed').length;
      return [itemOf({
        key: `${r.id}/${c.id}`, name: s.name, detail: `channel ${c.id} on ${r.bus}`, evidence: `${plural(judged.filter((x) => x.state === 'holds').length, 'check')} of its scaling, range and accuracy passed`,
        link: { label: 'Open channel', screen: 'analog', param: r.bus, target: { realization: r.id, channel: c.id } },
      }, [...faults.map((f) => failed(f)), ...missing.map(open), ...(assumed ? [{ verdict: 'Estimated' as const, text: `${plural(assumed, 'figure')} assumed, not from a datasheet or a measurement.` }] : [])])];
    }));
    return [...inFrames, ...inChannels];
  }

  function frameEncodings(r: Realization, m: Message | undefined, f: Frame): HealthItem[] {
    const bus = busByName(p, r.bus);
    const name = `${frameName(bus, f) || f.id} on ${r.bus}`;
    const { layout } = f;
    const judged = new Map<string, ReturnType<typeof assessFrame>>();
    for (const x of assessFrame(p, f, (x) => neededOn(p, r)(x).signal)) push(judged, x.signal.id, x);
    const ids = new Set([...frameSignals(p, r, f).signalIds, ...judged.keys()]);
    return [...ids].flatMap((id): HealthItem[] => {
      const s = signalOf.get(id);
      if (!s) return [];
      const reasons: Reason[] = [];
      const places = judged.get(id) ?? [];
      if (!layout) reasons.push(open('No bit layout yet, so its encoding is not checked.'));
      else if (!places.length) reasons.push(open('The layout of the frame has no field for it.'));
      for (const { field, got } of places) {
        const found = byId.get(`encoding:${f.id}/${field.tag}/${id}`);
        if (got.status === 'fails') reasons.push(found ? failed(found, `The field ${field.name} does not hold it: ${got.reasons.join('; ')}.`) : { verdict: 'Failed', text: `${got.reasons.join('; ')}.` });
        if (got.status === 'unassessed') reasons.push(open(`Range and resolution not checked: ${list(got.reasons)}.`));
        for (const x of byRecord.get(f.id) ?? []) if (x.rule === 'overlap' && x.targets.some((t) => t.target?.field === field.tag)) reasons.push(failed(x));
        reasons.push(...orderGaps(bus, { ...layout!, fields: [partOf(field, id)] }).map(open));
      }
      return [itemOf({
        key: `${f.id}/${id}`, name: s.name, detail: `${m ? `${messageText(p, m)}, ` : ''}${name}`,
        evidence: places.length ? places.map(({ field }) => `${field.name}, ${plural(field.len, layout!.unit)}`).join('; ') : 'No field',
        link: { label: places.length ? 'Locate field' : 'Open frame', screen: 'messages', param: r.messageId, target: { realization: r.id, frame: f.id, ...(places.length ? { field: places[0].field.tag } : {}), signal: id } },
      }, reasons)];
    });
  }

  function latencies(): HealthItem[] {
    const signals = deliveries.signals.map((d): HealthItem => {
      const { signal: s, message: m, receiver } = d;
      const way = d.routes.find((r) => r.state === d.state) ?? d.routes[0];
      const unresolved = unresolvedRoute(d);
      const known: Known = {
        ...(unresolved ? { unresolved } : {}), key: `${m.id}/${s.id}/${receiver}`, name: s.name, detail: `in ${messageText(p, m)}, to ${receiver}`,
        evidence: d.routes.length ? d.routes.map((r) => `${r.bus.name}: ${r.result ? delayText(r.result) : 'no delay worked out'}`).join('; ') : 'No route',
        link: d.state === 'disconnected' ? { label: 'Open route', screen: 'routing', param: m.id, target: { receiver } }
          : d.state === 'not carried' || !way?.result ? { label: 'Open message', screen: 'messages', param: m.id }
          : way.channel ? { label: 'Open channel', screen: 'analog', param: way.bus.name, target: { realization: way.realization.id, channel: way.channel.id, receiver } }
          : { label: 'Open in Timing', screen: 'timing', param: s.id, target: { realization: way.realization.id, frame: way.frame!.id, signal: s.id, receiver } },
      };
      if (s.endToEndMs === undefined) {
        const gone = d.state === 'disconnected' || d.state === 'not carried' ? ` It is also ${d.state}: see Physical assignment.` : '';
        return itemOf({ ...known, link: { label: 'Set the limit', screen: 'signals', param: s.id } }, [{ verdict: 'N/A', text: `No end-to-end limit is set for the signal.${gone}` }]);
      }
      if (!d.routes.length) return itemOf(known, [d.state === 'incomplete' ? open(`${list(d.reasons)}.`) : lost(d)]);
      return itemOf(known, d.routes.map((r) => ({ verdict: DELIVERY_VERDICT[r.state], text: `${r.bus.name}: ${sayRoute(r)}` })));
    });
    return [...signals, ...deliveries.discretes.map((d) => itemOf({
      key: `discrete/${d.link}/${d.discrete.id}`, name: d.discrete.name, detail: `discrete, to ${d.receiver}`, evidence: `On ${d.link}`, link: { label: 'Open discrete', screen: 'discretes', param: d.discrete.id },
    }, [{ verdict: 'N/A', text: 'A discrete has no end-to-end limit.' }]))];
  }

  function loads(): HealthItem[] {
    const used = new Set(p.realizations.filter((r) => !r.example && r.frames.length).map((r) => r.bus));
    return p.buses.filter(carriesFrames).map((b) => {
      const load = busLoad(p, b);
      const fault = byId.get(`bus-load:${b.name}`);
      const why = [loadOpen(b, load), loadPartial(load)].filter((x) => x !== undefined);
      return itemOf(
        { key: b.id || b.name, name: b.name, detail: b.protocol, evidence: [`Load ${load.text}${b.loadLimitPct === undefined ? '' : `, limit ${b.loadLimitPct}%`}.`, loadAssumption(b)].filter(Boolean).join(' '), link: { label: 'Open bus', screen: 'buses', param: b.name } },
        !used.has(b.name) ? [{ verdict: 'N/A', text: 'No frame is put on it, so there is no load to judge.' }]
          : [...(load.over ? [fault ? failed(fault) : { verdict: 'Failed' as const, text: loadFault(b, load)! }] : []), ...why.map(open)],
      );
    });
  }

  function headers(): HealthItem[] {
    const kinds: Record<Definition['state'], Verdict> = { included: 'Verified', draft: 'Failed', blocked: 'Failed', omitted: 'Unassessed' };
    return codegenBuses(p).flatMap((b) => (['c', 'cpp'] as const).map((lang) => {
      // Structs of raw counts and of engineering values are the same frames, but can use other names.
      const made = (['values', 'raw'] as const).map((mode) => builtHeader(p, b.name, lang, mode));
      const parts = made.flatMap((h) => h.definitions.filter((d) => !d.example));
      const known: Known = {
        key: `${b.id || b.name}/${lang}`, name: b.name, detail: lang === 'c' ? 'C header' : 'C++ header', link: { label: 'Open in Code', screen: 'code', param: b.name },
        evidence: `${made[0].definitions.filter((d) => !d.example && d.state === 'included').length} of ${made[0].definitions.filter((d) => !d.example).length} definitions included`,
      };
      if (made.every((h) => h.ready)) return itemOf(known, [], { verdict: 'Verified', text: 'Ready: every definition is included, and Checks has no error against its IDs or encoding.' });
      const reasons: Reason[] = [
        ...made.flatMap((h) => h.problems).map((text): Reason => ({ verdict: 'Failed', text })),
        ...parts.filter((d) => d.state !== 'included').map((d): Reason => ({ verdict: kinds[d.state], text: `${d.title}: ${d.notes.join(' ')}` })),
      ];
      return itemOf(known, reasons, parts.length ? open('The header is not ready.') : { verdict: 'N/A', text: 'Nothing on it is generated: it holds only examples, or no converter reads or drives it.' });
    }));
  }
}
