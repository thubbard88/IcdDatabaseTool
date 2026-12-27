import type { StoredProject } from './stored/storedProject';
import { valueAt, type Conflict } from './diff';
import { referencesOf } from './instances/references';
import type { InstanceDesign } from './instances/types';
import { NUMBERS } from './newNumbers';
import { list } from './routing';

/**
 * Two people who each add a signal, a message, a description or an LRU type can be given the same ID, as with LRUs and
 * buses (newIds.ts). They are two things when they are not called the same, and a merge value by value would make one of
 * the two. So the one that is not stored yet gets another ID, everywhere it is written, also in commits that are not
 * stored yet, and both stay. What is in a release keeps its ID for good, because the checksum covers it: there the merge
 * asks which one holds. Projects are in stored form here.
 *
 * What was added can be stored already, under the other ID that it got then: the save went through, and its answer never
 * came. So one that is there by the same name is taken for that very one, and what differs since is asked about.
 */

type Kind = 'signals' | 'definitions' | 'deviceTypes' | 'interfaces' | 'messages' | 'realizations';
const PREFIX: Record<Kind, string> = { signals: 'ICD-SIG-', definitions: 'ICD-DEF-', deviceTypes: 'ICD-LRU-', interfaces: 'ICD-IFC-', messages: 'ICD-MSG-', realizations: 'ICD-PHY-' };
/** Those a person knows by name. The rest goes along with one of them. */
const WORD: Partial<Record<Kind, string>> = { signals: 'signal', deviceTypes: 'LRU type', interfaces: 'description', messages: 'message' };
/** What is numbered within or by another comes after it, so that it is compared with what that is called by then. */
const KINDS = Object.keys(PREFIX) as Kind[];

const nameOf = (d: Pick<StoredProject, 'definitions'>) => {
  const names = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r.name.toLowerCase()] as const)));
  return (revision: string) => names.get(revision) ?? revision;
};

/** What makes a record the one it is, by ID: its name, who sends it, and what it is sent on. */
function identities(p: StoredProject, kind: Kind): Map<string, string> {
  if (kind === 'signals') return new Map(p.signals.map((s) => [s.id, s.name.toLowerCase()]));
  if (kind === 'definitions' || kind === 'interfaces') return new Map((p[kind] as { id: string; revisions: { name: string }[] }[]).map((x) => [x.id, (x.revisions.at(-1)?.name ?? '').toLowerCase()]));
  if (kind === 'deviceTypes') return new Map((p.deviceTypes ?? []).map((x) => [x.id, x.name.toLowerCase()]));
  if (kind === 'realizations') return new Map(p.realizations.map((r) => [r.id, `${r.messageId} ${r.bus}`]));
  const name = nameOf(p);
  return new Map(p.messages.map((m) => [m.id, `${name(m.definition)} ${m.publisher ?? ''}`]));
}
/** What a new record is called, for a note. */
function called(p: StoredProject, kind: Kind, id: string): string {
  if (kind === 'signals' || kind === 'deviceTypes') return p[kind]?.find((x) => x.id === id)?.name ?? id;
  if (kind === 'interfaces') return p.interfaces.find((x) => x.id === id)?.revisions.at(-1)?.name ?? id;
  const m = p.messages.find((x) => x.id === id);
  return p.definitions.flatMap((x) => x.revisions).find((r) => r.id === m?.definition)?.name ?? id;
}
/** What was read from software, or typed as a name in it, is not ours to change, though an ID can stand in it. */
function withNamesOf(p: StoredProject, was: StoredProject): StoredProject {
  const next = { ...p };
  for (const k of ['targets', 'configurations', 'symbolLists'] as const) if (was[k]) (next as Record<string, unknown>)[k] = was[k];
  if (was.signalBindings) next.signalBindings = p.signalBindings!.map((x, i) => ({ ...x, path: was.signalBindings![i].path }));
  const names = <D extends Pick<StoredProject, 'mappings'>>(d: D, of: D): D => ({ ...d, mappings: d.mappings.map((x, i) => ({ ...x, variable: of.mappings[i].variable, ...(of.mappings[i].simulation === undefined ? {} : { simulation: of.mappings[i].simulation }) })) });
  return { ...names(next, was), committed: names(p.committed, was.committed) };
}
const escaped = (x: string) => x.replace(/[^\w-]/g, '\\$&');

/** `local`, with other IDs for the signals and messages it added where `disk` gave the same ones to something else. The same project when there is nothing to change. */
export function withFreeSignalIds(base: StoredProject, local: StoredProject, disk: StoredProject, from = NUMBERS): { project: StoredProject; notes: string[] } {
  let project = local;
  const notes: string[] = [];
  /** What may not change any more: releases of the project and of revisions. The checksum of each covers its IDs. */
  let settled: string | undefined;
  let all: Set<string> | undefined;
  for (const kind of KINDS) {
    const old = new Set([base, base.committed].flatMap((d) => (d[kind] ?? []).map((x) => x.id)));
    // Quick to rule out, as nearly every merge can be: nothing new on one of the two sides.
    if ([project, project.committed].every((d) => (d[kind] ?? []).every((x) => old.has(x.id))) || (disk[kind] ?? []).every((x) => old.has(x.id))) continue;
    const [ours, theirs] = [identities(project, kind), identities(disk, kind)];
    const met = new Set<string>();
    /** Another new one there can be ours, stored before under another name. Nobody but its author can tell. */
    const perhaps = (id: string, next: string) => {
      const others = [...theirs.keys()].filter((x) => x !== id && x !== next && !old.has(x) && !ours.has(x) && !met.has(x));
      return others.length ? ` ${list(others.map((x) => `${called(disk, kind, x)} (${x})`))} ${others.length > 1 ? 'are' : 'is'} stored and new as well. If one of them is an earlier version of yours, remove it.` : '';
    };
    for (const [id, what] of ours) {
      if (old.has(id) || !id.startsWith(PREFIX[kind]) || !theirs.has(id) || theirs.get(id) === what) continue;
      settled ??= JSON.stringify([local.baselines, [local, local.committed].flatMap((d) => [...d.definitions, ...d.interfaces]).filter((x) => x.revisions.some((r) => r.state === 'released'))]);
      if (new RegExp(`(?<![\\w-])${escaped(id)}(?!\\w)`).test(settled)) continue;
      const already = [...theirs].find(([x, called]) => called === what && !old.has(x) && !ours.has(x) && !met.has(x))?.[0];
      if (already) met.add(already);
      // Parts are written behind the number, so each ID counts by its number alone.
      all ??= new Set([base, local, disk].flatMap((p) => [...JSON.stringify(p).matchAll(/(?<![\w-])ICD-(?:SIG|DEF|LRU|IFC|MSG|PHY)-\w+/g)].map((m) => m[0])));
      const next = already ?? from.source(PREFIX[kind], all)();
      all.add(next);
      let text = JSON.stringify(project).replace(new RegExp(`(?<!name:|[\\w-])${escaped(id)}(?!\\w)`, 'g'), next);
      // A receiver is numbered by its message and its LRU.
      if (kind === 'messages') text = text.replace(new RegExp(`(?<![\\w-])ICD-SUB-${escaped(id.slice(PREFIX.messages.length))}-(?=\\w)`, 'g'), `ICD-SUB-${next.slice(PREFIX.messages.length)}-`);
      // A need for sources by its signal and its LRU.
      if (kind === 'signals') text = text.replace(new RegExp(`(?<![\\w-])ICD-SRC-${escaped(id.slice(PREFIX.signals.length))}-(?=\\w)`, 'g'), `ICD-SRC-${next.slice(PREFIX.signals.length)}-`);
      // A release does not name it, and is left as the same record.
      project = { ...withNamesOf(JSON.parse(text) as StoredProject, project), baselines: local.baselines };
      const word = WORD[kind];
      if (word && !already) notes.push(`Your new ${word} ${called(project, kind, next)} now has the ID ${next}, because someone else stored another ${word} with ${id}. All that uses it follows.${perhaps(id, next)}`);
    }
  }
  return { project, notes };
}

/**
 * Where two things had one ID and a question chose between them, what was made for the other one says the ID of the one
 * that was kept. That cannot be told from the records any more, so it is said once.
 */
export function madeForAnother(local: StoredProject, disk: StoredProject, merged: StoredProject, conflicts: Conflict[], choose: Record<string, 'local' | 'disk'>): string[] {
  return conflicts.flatMap((c) => {
    const [kind, id] = c.path as [Kind, string];
    const side = choose[c.path.join('/')];
    if (!side || c.path.length !== 2 || !(kind in PREFIX) || c.base !== undefined || !c.local || !c.disk) return [];
    const [ours, theirs] = [local, disk].map((p) => identities(p, kind).get(id));
    if (ours === theirs) return [];
    const [kept, other] = side === 'local' ? [local, disk] : [disk, local];
    const own = (x: string) => x === id || x.startsWith(`${id}-`);
    const at = (p: StoredProject) => new Set(referencesOf(p as unknown as InstanceDesign).filter((x) => own(x.id)).map((x) => x.record.join('/')));
    const known = at(kept);
    const left = [...at(other)].filter((x) => !known.has(x) && valueAt(merged, x.split('/')) !== undefined && x !== c.path.join('/')).map((x) => {
      const v = valueAt(merged, x.split('/')) as Record<string, string>;
      return x.startsWith('mappings/') ? `the variable ${v.variable} of ${v.device}` : x.slice(x.indexOf('/') + 1);
    });
    const names = (merged.signalBindings ?? []).filter((x) => kind === 'signals' && x.signalId === id && other.signalBindings?.some((y) => y.id === x.id && y.signalId === id) && !kept.signalBindings?.some((y) => y.id === x.id)).map((x) => `the name ${x.path} at ${other.targets?.find((t) => t.id === x.target)?.name ?? x.target}`);
    const all = [...left, ...names];
    return all.length ? [`Two things had the ID ${id}, and only ${called(kept, kind, id)} is kept. This was made for ${called(other, kind, id)}, and says ${called(kept, kind, id)} now. Look at each: ${list(all)}.`] : [];
  });
}
