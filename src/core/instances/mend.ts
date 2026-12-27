import { refTo } from '../stored/names';
import { hardwareKept } from './hardware';
import { newIdFor } from './present';
import { moveFrames } from './settle';
import type { InstanceDesign, InterfaceRevision, Note } from './types';

/**
 * A design put together from two people's work can have a frame in a definition that one of its transmissions does not
 * list, or the other way round. Each lists what its encoding has, as after an edit of the definition. The same design
 * when there is nothing to mend. `notes` gets what was set for one LRU in a frame that is gone.
 */
export function mended(d: InstanceDesign, notes: Note[] = []): InstanceDesign {
  const revisions = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  const messages = new Map(d.messages.map((m) => [m.id, m]).reverse() as [string, (typeof d.messages)[number]][]);
  const taken = new Set(d.realizations.flatMap((r) => r.frames.map((f) => f.id)));
  const newId = newIdFor(() => { throw new Error('Only frames are numbered here.'); }, taken);
  let changed = false;
  const realizations = d.realizations.map((r) => {
    const revision = revisions.get(messages.get(r.messageId)?.definition ?? '');
    const encoding = revision?.encodings.find((e) => e.id === r.encodingId);
    if (!revision || !encoding) return r;
    if (encoding.frames.length === r.frames.length && encoding.frames.every((f, i) => f.id === r.frames[i].of)) return r;
    changed = true;
    const next = { ...r };
    moveFrames(d, next, revision, newId, notes);
    return next;
  });
  return changed ? { ...d, realizations } : d;
}

/**
 * One took the description off an LRU, and the other made a message of it, or let it read one, by that description. Who
 * takes it off clears what names its outputs and inputs, and that is done here for what came from the other. Checks has
 * nothing to say of it, as an LRU without a description has neither. What was so in one of `before` is left alone.
 */
export function withoutDescription(given: InstanceDesign, before: InstanceDesign[], notes: Note[] = []): InstanceDesign {
  const d = hardwareKept(given, before, (x) => {
    const device = given.devices.find((y) => refTo(y.id) === x.device)?.id ?? x.device;
    notes.push({ kind: 'value lost', device, record: x.item, text: `${x.item} of ${device} has the values of its description as its own now, because the LRU does not have that hardware in its description any more.` });
  });
  const pins = new Map<string, InterfaceRevision | null>();
  const revisions = new Map(d.interfaces.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  for (const x of d.devices) if (x.interfaceRevision === undefined) pins.set(x.id, null); else { const r = revisions.get(x.interfaceRevision); if (r) pins.set(x.id, r); }
  const bare = (device: string | undefined) => device !== undefined && pins.get(device) === null;
  const outputs = d.messages.filter((m) => m.output !== undefined && bare(m.publisher));
  const inputs = d.subscriptions.filter((s) => s.input !== undefined && bare(s.device));
  if (!outputs.length && !inputs.length) return d;
  const was = before.map((x) => {
    const none = new Set(x.devices.flatMap((y) => (y.interfaceRevision === undefined ? [y.id] : [])));
    return new Set([...x.messages.flatMap((m) => (m.output !== undefined && none.has(m.publisher ?? '') ? [m.id] : [])), ...x.subscriptions.flatMap((s) => (s.input !== undefined && none.has(s.device) ? [s.id] : []))]);
  });
  const clear = new Set([...outputs, ...inputs].map((x) => x.id).filter((id) => !was.some((x) => x.has(id))));
  if (!clear.size) return d;
  for (const m of outputs) if (clear.has(m.id)) notes.push({ kind: 'output gone', device: m.publisher!, record: m.id, text: `${m.id} stays, but no description says that it is sent, because ${m.publisher!} has none any more.` });
  for (const s of inputs) if (clear.has(s.id)) notes.push({ kind: 'input gone', device: s.device, record: s.id, text: `${s.id} stays, without the need it was for, because ${s.device} has no description any more.` });
  return {
    ...d,
    messages: d.messages.map((m) => { if (m.output === undefined || !clear.has(m.id)) return m; const { output: _output, ...rest } = m; return rest; }),
    subscriptions: d.subscriptions.map((s) => { if (s.input === undefined || !clear.has(s.id)) return s; const { input: _input, ...rest } = s; return rest; }),
  };
}
