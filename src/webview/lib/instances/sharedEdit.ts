import { named } from '../../../storage/names';
import { emptyProject } from '../../model/empty';
import type { Bus, Frame, Project } from '../../model/types';
import { busLoad } from '../busLoad';
import { addressTwins, frameAddress } from '../frames';
import { draftOf as settingsOf, editFrame } from '../frameSettings';
import { isPositive } from '../inputFaults';
import { addressChange, addressProblem, addressWords, valueOf } from '../protocols';
import { toMessages } from './form';
import { previewOf, reachOf, type Preview } from './preview';
import { editDefinition } from './revisions';
import type { DefinitionContent, DefinitionRevision, Edited, InstanceDesign, NewId, Setting, Transmission } from './types';
import { effective, messageLabel, messageOf, setHere, sharedFrame, type SettingValues } from './values';
import { setValue } from './installations';

/** Changing what several LRUs share, and what one of them sets for itself: the forms, and what a change does. */

/** The design as the calculations of today read it. */
export const asProject = (d: InstanceDesign): Project => named({ ...emptyProject(), ...toMessages(d) } as Project);

/** IDs for an edit that is only tried. */
export function trialIds(): NewId {
  let n = 0;
  return (kind, within) => `${within ? `${within}-` : 'ICD-'}${kind}-new-${++n}`;
}

export interface TransmissionRow {
  /** Realization.id */
  id: string;
  /** Device.id. Absent while nobody publishes it. */
  publisher?: string;
  /** Bus.id */
  bus: string;
  /** Device IDs of the subscribers. */
  receivers: string[];
  load: { before: string; after: string };
}
export interface SharedPreview extends Preview {
  rows: TransmissionRow[];
  /** Frame IDs that are then used twice on a bus and were not before. */
  clashes: string[];
}

const loadsOf = (p: Project) => {
  const known = new Map<string, string>();
  return (id: string): string => {
    const bus = p.buses.find((b) => b.id === id);
    if (!known.has(id)) known.set(id, bus ? busLoad(p, bus).text : 'Not known');
    return known.get(id)!;
  };
};

/** The frames of the given transmissions whose ID another frame on the bus has, as Checks judges it. By frame ID. */
function clashesOf(d: InstanceDesign, p: Project, transmissions: ReadonlySet<string>): Map<string, string> {
  const out = new Map<string, string>();
  const labels = new Map(d.realizations.map((r) => { const m = messageOf(d, r.messageId); return [r.id, m ? messageLabel(d, m) : r.messageId]; }));
  for (const bus of p.buses) {
    const on = p.realizations.filter((r) => r.bus === bus.name && !r.example);
    if (!on.some((r) => transmissions.has(r.id))) continue;
    const here = on.flatMap((r) => r.frames.map((f) => ({ r, f }))).filter((x) => frameAddress(bus, x.f));
    for (const x of here.filter((y) => transmissions.has(y.r.id))) {
      const [twin] = addressTwins(bus, here, x.f);
      if (twin) out.set(x.f.id, `${frameAddress(bus, x.f)} of ${labels.get(x.r.id)} is already used on ${bus.name}, by ${labels.get(twin.r.id)} (${twin.r.id}).`);
    }
  }
  return out;
}

/** What an edit of shared revisions reaches: every transmission, who receives it, and the load of its bus before and after. */
export function sharedPreview(before: InstanceDesign, after: InstanceDesign, revisionIds: string[]): SharedPreview {
  const reach = revisionIds.map((id) => reachOf(after, id));
  const [mine, reached] = [new Set(reach.flatMap((x) => x.transmissions)), new Set(reach.flatMap((x) => x.subscriptions))];
  const [p, q] = [asProject(before), asProject(after)];
  const [was, is] = [loadsOf(p), loadsOf(q)];
  const had = clashesOf(before, p, mine);
  return {
    ...previewOf(before, after, revisionIds[0]),
    installations: [...new Set(reach.flatMap((x) => x.installations))], transmissions: [...mine], subscriptions: [...reached],
    clashes: [...clashesOf(after, q, mine)].flatMap(([id, text]) => (had.get(id) === text ? [] : [text])),
    rows: after.realizations.filter((r) => mine.has(r.id)).map((r) => ({
      id: r.id, publisher: messageOf(after, r.messageId)?.publisher, bus: r.bus,
      receivers: after.subscriptions.filter((s) => s.messageId === r.messageId && reached.has(s.id)).map((s) => s.device),
      load: { before: was(r.bus), after: is(r.bus) },
    })),
  };
}

/** What values set for one LRU do to its buses: a frame ID that is used already, and loads that change. */
export function ownEffect(before: InstanceDesign, after: InstanceDesign, messageId: string): { clashes: string[]; loads: { bus: string; before: string; after: string }[] } {
  const sent = after.realizations.filter((r) => r.messageId === messageId);
  const [p, q] = [asProject(before), asProject(after)];
  const [was, is] = [loadsOf(p), loadsOf(q)];
  return {
    clashes: [...clashesOf(after, q, new Set(sent.map((r) => r.id))).values()],
    loads: [...new Set(sent.map((r) => r.bus))].map((id) => ({ bus: q.buses.find((b) => b.id === id)?.name ?? id, before: was(id), after: is(id) })).filter((x) => x.before !== x.after),
  };
}

/** Several edits as one. The first with a problem ends it, and nothing is changed. */
export const inTurn = (edits: ((d: InstanceDesign, newId: NewId) => Edited)[]) => (d: InstanceDesign, newId: NewId): Edited => {
  let done: Edited = { design: d, problems: [], notes: [] };
  for (const edit of edits) {
    const next = edit(done.design, newId);
    if (next.problems.length) return { design: d, problems: next.problems, notes: [] };
    done = { ...next, notes: [...done.notes, ...next.notes] };
  }
  return done;
};

// ---------------------------------------------------------------------------
// The form of a definition

/** The values of one shared frame, as text. */
export interface FrameText {
  address: string;
  rate: string;
  payload: string;
  priority: string;
  jitter: string;
}
export interface DefinitionText {
  name: string;
  description: string;
  /** By EncodingFrame.id. */
  frames: Record<string, FrameText>;
}
/** By field, those of a frame as "ICD-DEF-0142-E1-F1 rate". */
export type TextProblems = Record<string, string>;
export const at = (frameId: string, field: keyof FrameText) => `${frameId} ${field}`;

/** A transmission of an encoding, and the bus it is on, by which its values are judged. An encoding that nobody sends has none. */
export function sampleOf(d: InstanceDesign, encodingId: string): { transmission: Transmission; bus: Bus } | undefined {
  for (const transmission of d.realizations) {
    const bus = transmission.encodingId === encodingId ? d.buses.find((b) => b.id === transmission.bus) : undefined;
    if (bus) return { transmission, bus };
  }
  return undefined;
}

const frameText = (bus: Bus | undefined, f: Frame): FrameText => {
  const { priority, jitter, payload } = settingsOf(f);
  return { address: frameAddress(bus, f) ?? '', rate: String(f.rateHz), payload, priority, jitter };
};
export const definitionText = (d: InstanceDesign, r: DefinitionRevision): DefinitionText => ({
  name: r.name, description: r.description ?? '',
  frames: Object.fromEntries(r.encodings.flatMap((e) => { const bus = sampleOf(d, e.id)?.bus; return e.frames.map((f) => [f.id, frameText(bus, f)]); })),
});

/** The shared frame with what is typed, by the rules that hold for any frame on such a bus. */
function changed(f: Frame, bus: Bus | undefined, t: FrameText): { frame: Frame; problems: Partial<Record<keyof FrameText, string>> } {
  const was = frameText(bus, f);
  const problems: Partial<Record<keyof FrameText, string>> = {};
  let frame = f;
  if (t.address.trim() !== was.address) {
    const wrong = bus && t.address.trim() ? valueOf(addressProblem(bus, t.address)) : undefined;
    if (wrong) problems.address = wrong;
    else frame = { ...frame, ...addressChange(bus, f, t.address) };
  }
  if (t.rate.trim() !== was.rate) {
    const n = Number(t.rate);
    if (!t.rate.trim() || !isPositive(n)) problems.rate = 'Enter a rate above zero.';
    else frame = { ...frame, rateHz: n };
  }
  // The rules for the rest are those of the frame settings, which read a project.
  const settings = { label: f.label ?? '', priority: t.priority, jitter: t.jitter, payload: t.payload };
  if (bus && ['payload', 'priority', 'jitter'].some((k) => t[k as keyof FrameText].trim() !== was[k as keyof FrameText])) {
    const p = { ...emptyProject(), buses: [bus], realizations: [{ id: '', messageId: '', bus: bus.name, title: '', frames: [frame] }] } as Project;
    const edit = editFrame(p, f.id, settings);
    Object.assign(problems, edit.problems);
    if (!Object.keys(edit.problems).length) frame = edit.project.realizations[0].frames[0];
  }
  const { ...clean } = frame;
  for (const k of Object.keys(clean) as (keyof Frame)[]) if (clean[k] === undefined) delete clean[k];
  return { frame: clean, problems };
}

/** The edit that the form asks for, or what is wrong with it. */
export function definitionEdit(d: InstanceDesign, r: DefinitionRevision, t: DefinitionText): { problems: TextProblems; differs: boolean; edit: (d: InstanceDesign, newId: NewId) => Edited } {
  const problems: TextProblems = {};
  if (!t.name.trim()) problems.name = 'Give the message a name.';
  const frames = new Map(r.encodings.flatMap((e) => {
    const bus = sampleOf(d, e.id)?.bus;
    return e.frames.map((f) => {
      const next = changed(f, bus, t.frames[f.id] ?? frameText(bus, f));
      for (const [k, text] of Object.entries(next.problems)) problems[at(f.id, k as keyof FrameText)] = text;
      return [f.id, next.frame] as const;
    });
  }));
  const change = (x: DefinitionContent): DefinitionContent => {
    const { description: _old, ...rest } = x;
    return { ...rest, name: t.name.trim(), ...(t.description.trim() ? { description: t.description.trim() } : {}), encodings: x.encodings.map((e) => ({ ...e, frames: e.frames.map((f) => frames.get(f.id) ?? f) })) };
  };
  const was = definitionText(d, r);
  const differs = t.name.trim() !== was.name || t.description.trim() !== was.description || Object.entries(t.frames).some(([id, f]) => (Object.keys(f) as (keyof FrameText)[]).some((k) => f[k].trim() !== was.frames[id]?.[k]));
  return { problems, differs, edit: (x, newId) => editDefinition(x, r.id, change, newId) };
}

// ---------------------------------------------------------------------------
// The form of one installation

export type OwnSetting = Exclude<Setting, 'layout'>;
/** By FrameAssignment.id, then setting. Text typed for one LRU. */
export type OwnText = Record<string, Partial<Record<OwnSetting, string>>>;

/** A value of one frame as it is sent, as text, and what the definition has. */
export function ownValue(d: InstanceDesign, r: Transmission, frameId: string, setting: OwnSetting): { text: string; shared: string; here: boolean } {
  const f = r.frames.find((x) => x.id === frameId)!;
  const x = effective(d, r, f, setting === 'address' ? 'address' : 'rateHz');
  const text = (v: unknown) => (v === undefined ? '' : String(v));
  return { text: text(x.value), shared: text(x.inherited), here: setHere(f).includes(setting) };
}

/** Sets what is typed for one LRU. A value that is the shared one is set here all the same: the way back is its own button. */
export function ownEdit(d: InstanceDesign, t: OwnText): { problems: TextProblems; differs: boolean; edit: (d: InstanceDesign, newId: NewId) => Edited } {
  const problems: TextProblems = {};
  const edits: ((d: InstanceDesign) => Edited)[] = [];
  for (const r of d.realizations) {
    const bus = d.buses.find((b) => b.id === r.bus);
    for (const f of r.frames.filter((x) => t[x.id])) {
      const shared = sharedFrame(d, r, f);
      for (const [setting, typed] of Object.entries(t[f.id]) as [OwnSetting, string][]) {
        const text = typed.trim();
        if (text === ownValue(d, r, f.id, setting).text) continue;
        const wrong = setting === 'rate' ? (text && isPositive(Number(text)) ? undefined : 'Enter a rate above zero.') : bus && valueOf(addressProblem(bus, text));
        if (wrong) { problems[`${f.id} ${setting}`] = wrong; continue; }
        const own = f as SettingValues;
        // What else belongs to the setting stays as this LRU has it.
        const values: SettingValues = setting === 'rate' ? { rateHz: Number(text), ...(own.jitterMs === undefined ? {} : { jitterMs: own.jitterMs }) }
          : { address: (shared && bus ? addressChange(bus, shared, text).address : undefined) ?? text, ...(own.priority === undefined ? {} : { priority: own.priority }) };
        edits.push((x) => setValue(x, f.id, setting, values));
      }
    }
  }
  return { problems, differs: edits.length > 0, edit: inTurn(edits) };
}

/** Whether the frames of a bus are told apart by a label in their layout, which is always shared. */
export const addressIsLabel = (bus: Bus | undefined): boolean => addressWords(bus).isName === true;
