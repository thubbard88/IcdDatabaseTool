import { canonical } from '../sha256';
import { instanceFindings, type InstanceFinding } from './findings';
import { encodingLabel, inTurn, inputsFor, neededOf, setEncoding, setInput, sourceLabel, sourcesFor } from './installed';
import { setValue, upgrade } from './installations';
import { changeSource, subscribe, unsubscribe } from './subscriptions';
import type { Edited, InstanceDesign, NewId } from './types';
import { definitionRevision, deviceName, deviceOf, effectiveFrame, interfaceRevision, messageLabel, messageOf, notPermitted, outputOf } from './values';

/** Moving installations to another revision of their interface, with what a person decides on the way, as one edit. */

/** Something that an upgrade leaves open and that can be settled together with it. */
export interface Choice {
  /** Made of records that are there before the upgrade, so it is the same in the review and when it is applied. */
  key: string;
  device: string;
  text: string;
  /** What happens when nothing is chosen. */
  otherwise: string;
  options: { value: string; label: string }[];
}
/** What was chosen, by Choice.key. */
export type Picks = Record<string, string>;
const OFF = 'off';

interface OpenChoice extends Choice {
  step: (d: InstanceDesign, picked: string, newId: NewId) => Edited;
}

/** What is open after an upgrade. A message that the upgrade itself makes is no option: it has no lasting ID in the review. */
function openChoices(before: InstanceDesign, d: InstanceDesign, devices: string[]): OpenChoice[] {
  const out: OpenChoice[] = [];
  const old = new Set(before.messages.map((m) => m.id));
  const sources = (device: string, input: string, instead?: string) => sourcesFor(d, device, input, instead).filter((m) => old.has(m.id)).map((m) => ({ value: m.id, label: sourceLabel(d, m) }));
  const off = { value: OFF, label: 'Take it off' };
  const keep = 'Keep it, as an error';
  for (const device of devices) {
    const own = interfaceRevision(d, deviceOf(d, device)?.interfaceRevision);
    if (!own) continue;
    const name = deviceName(d, device);
    const now = `${own.name} ${own.label}`;

    for (const { input, sources: read } of neededOf(d, device)) {
      if (input?.required && !read.length) {
        out.push({
          key: `needs:${device}:${input.id}`, device, text: `${name} needs ${input.name}, and no source is assigned.`, otherwise: 'Assign it later',
          options: sources(device, input.id), step: (x, to) => subscribe(x, { messageId: to, device, input: input.id }),
        });
      }
      for (const s of read) {
        const m = messageOf(d, s.messageId);
        if (!m || input?.accepts.includes(m.definition)) continue;
        if (input) {
          out.push({
            key: `source:${s.id}`, device, text: `${input.name} of ${name} does not accept ${sourceLabel(d, m)}.`, otherwise: keep,
            options: [...sources(device, input.id, s.id), off], step: (x, to) => (to === OFF ? unsubscribe(x, s.id) : changeSource(x, s.id, to)),
          });
        } else {
          out.push({
            key: `input:${s.id}`, device, text: `${name} reads ${messageLabel(d, m)}, and ${now} has no input for it.`, otherwise: keep,
            options: [...inputsFor(d, s).map((i) => ({ value: i.id, label: `Read it at ${i.name}` })), off], step: (x, to) => (to === OFF ? unsubscribe(x, s.id) : setInput(x, s.id, to)),
          });
        }
      }
    }
    for (const m of d.messages.filter((x) => x.publisher === device)) {
      const revision = definitionRevision(d, m.definition);
      const called = `${revision?.name ?? m.definition} ${revision?.label ?? ''}`.trim();
      for (const r of d.realizations.filter((x) => x.messageId === m.id)) {
        for (const f of r.frames) {
          for (const setting of notPermitted(d, r, f)) {
            out.push({
              key: `value:${f.id}:${setting}`, device, text: `${f.id} of ${messageLabel(d, m)} sets its own ${setting}, which ${now} does not permit.`, otherwise: keep,
              options: [{ value: OFF, label: `Use the ${setting} of ${called}` }], step: (x) => setValue(x, f.id, setting, undefined),
            });
          }
        }
        if (r.encodingId !== undefined && !revision?.encodings.some((e) => e.id === r.encodingId)) {
          out.push({
            key: `encoding:${r.id}`, device, text: `${r.id} of ${messageLabel(d, m)} uses an encoding that ${called} does not have.`, otherwise: keep,
            options: (outputOf(d, m)?.encodings ?? []).map((id) => ({ value: id, label: encodingLabel(d, m.definition, id) })), step: (x, to, newId) => setEncoding(x, r.id, to, newId),
          });
        }
      }
    }
  }
  return out;
}

export interface Upgraded extends Edited {
  choices: Choice[];
}
/** The same function reviews and applies, so that what is applied is what was shown. */
export function upgradeWith(d: InstanceDesign, devices: string[], revisionId: string, picks: Picks, newId: NewId): Upgraded {
  const moved = upgrade(d, devices, revisionId, newId);
  if (moved.problems.length) return { ...moved, choices: [] };
  const found = openChoices(d, moved.design, devices);
  const chosen = found.filter((c) => c.options.some((o) => o.value === picks[c.key]));
  const settled = inTurn(moved.design, chosen.map((c) => (x) => c.step(x, picks[c.key], newId)));
  const choices = found.map(({ step: _step, ...c }) => c);
  // One refused choice refuses the whole upgrade.
  return settled.problems.length ? { design: d, problems: settled.problems, notes: [], choices } : { ...settled, notes: [...moved.notes, ...settled.notes], choices };
}

/** IDs for a design that is only looked at and never stored. */
export function trialIds(): NewId {
  let n = 0;
  return (kind, within) => `${within ?? 'trial'}-${kind}-${++n}`;
}

/** What an edit changes for one installation, in words. */
export function changesOf(before: InstanceDesign, after: InstanceDesign, device: string): string[] {
  const out: string[] = [];
  const revisionOf = (d: InstanceDesign) => { const id = deviceOf(d, device)?.interfaceRevision; return id === undefined ? 'none' : interfaceRevision(d, id)?.label ?? id; };
  if (revisionOf(before) !== revisionOf(after)) out.push(`Interface ${revisionOf(before)} becomes ${revisionOf(after)}.`);
  for (const m of after.messages.filter((x) => x.publisher === device)) {
    const was = messageOf(before, m.id);
    const now = definitionRevision(after, m.definition);
    const then = was && definitionRevision(before, was.definition);
    const name = now?.name ?? m.definition;
    if (!was) { out.push(`Publishes ${name} from now on. It is on no bus yet.`); continue; }
    if (was.definition !== m.definition) out.push(`${then?.name ?? was.definition} ${then?.label ?? ''} becomes ${name} ${now?.label ?? ''}.`);
    if (then && now) {
      const only = (ids: string[], others: string[]) => ids.filter((x) => !others.includes(x)).map((x) => `[${after.signals.find((s) => s.id === x)?.name ?? x}]`).join(', ');
      const [more, less] = [only(now.signalIds, then.signalIds), only(then.signalIds, now.signalIds)];
      if (more) out.push(`${name} also carries ${more}.`);
      if (less) out.push(`${name} no longer carries ${less}.`);
    }
    for (const r of after.realizations.filter((x) => x.messageId === m.id)) {
      const old = before.realizations.find((x) => x.id === r.id);
      if (!old) continue;
      const where = `${r.id} on ${after.buses.find((x) => x.id === r.bus)?.name ?? r.bus}`;
      const gone = old.frames.filter((f) => !r.frames.some((x) => x.id === f.id)).map((f) => f.id);
      if (gone.length) out.push(`${where}: ${gone.join(', ')} ${gone.length === 1 ? 'goes' : 'go'}.`);
      for (const f of r.frames) {
        const next = effectiveFrame(after, r, f);
        const had = old.frames.find((x) => x.id === f.id);
        const prev = had && effectiveFrame(before, old, had);
        if (!had) out.push(`${where}: a new frame${next ? `, ${[next.label, next.address, `${next.rateHz} Hz`].filter(Boolean).join(', ')}` : ''}.`);
        if (!next || !prev) continue;
        const frame = r.frames.length > 1 ? `${where}, ${f.id}` : where;
        const say = (what: string, x: unknown, y: unknown, unit = '') => { if (x !== y) out.push(`${frame}: ${what} ${x === undefined ? 'not set' : `${x}${unit}`} becomes ${y === undefined ? 'not set' : `${y}${unit}`}.`); };
        say('ID', prev.address, next.address);
        say('rate', prev.rateHz, next.rateHz, ' Hz');
        say('payload', prev.payloadBytes, next.payloadBytes, ' bytes');
        say('priority', prev.priority, next.priority);
        say('jitter', prev.jitterMs, next.jitterMs, ' ms');
        if (canonical(prev.layout ?? null) !== canonical(next.layout ?? null)) out.push(`${frame}: another layout.`);
      }
    }
  }
  const reads = (d: InstanceDesign) => new Map(d.subscriptions.filter((s) => s.device === device).map((s) => { const m = messageOf(d, s.messageId); return [s.id, m ? messageLabel(d, m) : s.messageId]; }));
  const [read, readsNow] = [reads(before), reads(after)];
  for (const [id, name] of read) if (!readsNow.has(id)) out.push(`No longer reads ${name}.`);
  for (const [id, name] of readsNow) if (!read.has(id)) out.push(`Reads ${name} from now on.`);
  return out;
}

/** Errors and warnings that an edit brings or settles. */
export function findingsBetween(before: InstanceDesign, after: InstanceDesign): { comes: InstanceFinding[]; goes: InstanceFinding[] } {
  const [was, is] = [before, after].map((d) => new Map(instanceFindings(d).filter((f) => f.level !== 'Information').map((f) => [canonical(f), f])));
  return { comes: [...is].filter(([k]) => !was.has(k)).map(([, f]) => f), goes: [...was].filter(([k]) => !is.has(k)).map(([, f]) => f) };
}
