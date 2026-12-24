import { canonical } from '../sha256';
import { instanceFindings, type InstanceFinding } from './findings';
import { encodingLabel, inputsFor, isReached, neededOf, setEncoding, setInput, sourceLabel, sourcesFor } from './installed';
import { setValue, upgrade } from './installations';
import { inTurn } from './sharedEdit';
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
  const sources = (device: string, input: string, instead?: string) => sourcesFor(d, device, input, instead).filter((m) => old.has(m.id)).map((m) => ({ value: m.id, label: `${sourceLabel(d, m)}${isReached(d, device, input, m.id) ? '' : ' (not on its bus)'}` }));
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
            options: [...inputsFor(d, s).map((i) => ({ value: i.id, label: `Read it at ${i.name}${isReached(d, device, i.id, s.messageId) ? '' : ' (not on its bus)'}` })), off], step: (x, to) => (to === OFF ? unsubscribe(x, s.id) : setInput(x, s.id, to)),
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
  const settled = inTurn(chosen.map((c) => (x, give) => c.step(x, picks[c.key], give)))(moved.design, newId);
  const choices = found.map(({ step: _step, ...c }) => c);
  // One refused choice refuses the whole upgrade.
  return settled.problems.length ? { design: d, problems: settled.problems, notes: [], choices } : { ...settled, notes: [...moved.notes, ...settled.notes], choices };
}

interface Change {
  text: string;
  /** Said without the realization and the bus, which every LRU has of its own. */
  shared: string;
}

/** What an edit changes for one installation, in words. */
export const changesOf = (before: InstanceDesign, after: InstanceDesign, device: string): string[] => changesIn(before, after, device).map((x) => x.text);

/**
 * The same for several installations. Those whose changes are the same are told once. One in `apart` has something of
 * its own to show or to decide, and stays on its own.
 */
export function changesTogether(before: InstanceDesign, after: InstanceDesign, devices: string[], apart: ReadonlySet<string>): { devices: string[]; changes: string[] }[] {
  const groups = new Map<string, { devices: string[]; changes: Change[] }>();
  for (const id of devices) {
    const changes = changesIn(before, after, id);
    const key = canonical([apart.has(id) ? id : null, changes.map((x) => x.shared)]);
    const group = groups.get(key);
    if (group) group.devices.push(id);
    else groups.set(key, { devices: [id], changes });
  }
  return [...groups.values()].map((g) => ({ devices: g.devices, changes: g.devices.length === 1 ? g.changes.map((x) => x.text) : [...new Set(g.changes.map((x) => x.shared))] }));
}

function changesIn(before: InstanceDesign, after: InstanceDesign, device: string): Change[] {
  const out: Change[] = [];
  const add = (text: string, shared = text) => { out.push({ text, shared }); };
  const revisionOf = (d: InstanceDesign) => { const id = deviceOf(d, device)?.interfaceRevision; return id === undefined ? 'none' : interfaceRevision(d, id)?.label ?? id; };
  if (revisionOf(before) !== revisionOf(after)) add(`Interface ${revisionOf(before)} becomes ${revisionOf(after)}.`);
  for (const m of after.messages.filter((x) => x.publisher === device)) {
    const was = messageOf(before, m.id);
    const now = definitionRevision(after, m.definition);
    const then = was && definitionRevision(before, was.definition);
    const name = now?.name ?? m.definition;
    if (!was) { add(`Publishes ${name} from now on. It is on no bus yet.`); continue; }
    if (was.definition !== m.definition) add(`${then?.name ?? was.definition} ${then?.label ?? ''} becomes ${name} ${now?.label ?? ''}.`);
    if (then && now) {
      const only = (ids: string[], others: string[]) => ids.filter((x) => !others.includes(x)).map((x) => `[${after.signals.find((s) => s.id === x)?.name ?? x}]`).join(', ');
      const [more, less] = [only(now.signalIds, then.signalIds), only(then.signalIds, now.signalIds)];
      if (more) add(`${name} also carries ${more}.`);
      if (less) add(`${name} no longer carries ${less}.`);
    }
    const sent = after.realizations.filter((x) => x.messageId === m.id);
    for (const r of sent) {
      const old = before.realizations.find((x) => x.id === r.id);
      if (!old) continue;
      const where = `${r.id} on ${after.buses.find((x) => x.id === r.bus)?.name ?? r.bus}`;
      const gone = old.frames.filter((f) => !r.frames.some((x) => x.id === f.id));
      const go = (ids: string[]) => `${ids.join(', ')} ${ids.length === 1 ? 'goes' : 'go'}.`;
      if (gone.length) add(`${where}: ${go(gone.map((f) => f.id))}`, `${name}: ${go(gone.map((f) => f.of ?? f.id))}`);
      for (const f of r.frames) {
        const next = effectiveFrame(after, r, f);
        const had = old.frames.find((x) => x.id === f.id);
        const prev = had && effectiveFrame(before, old, had);
        const say = (text: string) => add(`${r.frames.length > 1 && had ? `${where}, ${f.id}` : where}: ${text}`, `${sent.length > 1 || r.frames.length > 1 ? `${name}, ${f.of ?? f.id}` : name}: ${text}`);
        if (!had) say(`a new frame${next ? `, ${[next.label, next.address, `${next.rateHz} Hz`].filter(Boolean).join(', ')}` : ''}.`);
        if (!next || !prev) continue;
        const compare = (what: string, x: unknown, y: unknown, unit = '') => { if (x !== y) say(`${what} ${x === undefined ? 'not set' : `${x}${unit}`} becomes ${y === undefined ? 'not set' : `${y}${unit}`}.`); };
        compare('ID', prev.address, next.address);
        compare('rate', prev.rateHz, next.rateHz, ' Hz');
        compare('payload', prev.payloadBytes, next.payloadBytes, ' bytes');
        compare('priority', prev.priority, next.priority);
        compare('jitter', prev.jitterMs, next.jitterMs, ' ms');
        if (canonical(prev.layout ?? null) !== canonical(next.layout ?? null)) say('another layout.');
      }
    }
  }
  const reads = (d: InstanceDesign) => new Map(d.subscriptions.filter((s) => s.device === device).map((s) => { const m = messageOf(d, s.messageId); return [s.id, m ? messageLabel(d, m) : s.messageId]; }));
  const [read, readsNow] = [reads(before), reads(after)];
  for (const [id, name] of read) if (!readsNow.has(id)) add(`No longer reads ${name}.`);
  for (const [id, name] of readsNow) if (!read.has(id)) add(`Reads ${name} from now on.`);
  return out;
}

/** Errors and warnings that an edit brings or settles. One that reads as it did is neither, also when what it rests on has changed. */
export function findingsBetween(before: InstanceDesign, after: InstanceDesign): { comes: InstanceFinding[]; goes: InstanceFinding[] } {
  const [was, is] = [before, after].map((d) => new Map(instanceFindings(d).filter((f) => f.level !== 'Information').map((f) => [canonical([f.rule, f.level, f.item, f.about, f.text]), f])));
  return { comes: [...is].filter(([k]) => !was.has(k)).map(([, f]) => f), goes: [...was].filter(([k]) => !is.has(k)).map(([, f]) => f) };
}
