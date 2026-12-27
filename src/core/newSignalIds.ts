import type { StoredProject } from './stored/storedProject';
import { NUMBERS } from './newNumbers';

/**
 * Two people who each add a signal, or a message, can be given the same ID, as with LRUs and buses (newIds.ts). They are
 * two things when they are not called the same, and a merge value by value would make one of the two. So the one that is
 * not stored yet gets another ID, everywhere it is written, and both stay. A record that was committed or released keeps
 * its ID for good: there the merge asks which one holds. Projects are in stored form here.
 */

type Kind = 'signals' | 'definitions' | 'messages' | 'realizations';
const PREFIX: Record<Kind, string> = { signals: 'ICD-SIG-', definitions: 'ICD-DEF-', messages: 'ICD-MSG-', realizations: 'ICD-PHY-' };
/** What is numbered within or by another comes after it, so that it is compared with what that is called by then. */
const KINDS = Object.keys(PREFIX) as Kind[];

const nameOf = (d: Pick<StoredProject, 'definitions'>) => {
  const names = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r.name.toLowerCase()] as const)));
  return (revision: string) => names.get(revision) ?? revision;
};

/** What makes a record the one it is, by ID: its name, who sends it, and what it is sent on. */
function identities(p: StoredProject, kind: Kind): Map<string, string> {
  if (kind === 'signals') return new Map(p.signals.map((s) => [s.id, s.name.toLowerCase()]));
  if (kind === 'definitions') return new Map(p.definitions.map((x) => [x.id, (x.revisions.at(-1)?.name ?? '').toLowerCase()]));
  if (kind === 'realizations') return new Map(p.realizations.map((r) => [r.id, `${r.messageId} ${r.bus}`]));
  const name = nameOf(p);
  return new Map(p.messages.map((m) => [m.id, `${name(m.definition)} ${m.publisher ?? ''}`]));
}
const escaped = (x: string) => x.replace(/[^\w-]/g, '\\$&');

/** `local`, with other IDs for the signals and messages it added where `disk` gave the same ones to something else. The same project when there is nothing to change. */
export function withFreeSignalIds(base: StoredProject, local: StoredProject, disk: StoredProject, from = NUMBERS): { project: StoredProject; notes: string[] } {
  let project = local;
  const notes: string[] = [];
  /** What may not change any more: our commits and releases, and what they led to. The checksum of a released revision covers its IDs. */
  let settled: string | undefined;
  let all: Set<string> | undefined;
  for (const kind of KINDS) {
    const old = new Set([base, base.committed].flatMap((d) => d[kind].map((x) => x.id)));
    // Quick to rule out, as nearly every merge can be: nothing new on one of the two sides.
    if (project[kind].every((x) => old.has(x.id)) || disk[kind].every((x) => old.has(x.id))) continue;
    const [ours, theirs] = [identities(project, kind), identities(disk, kind)];
    for (const [id, what] of ours) {
      if (old.has(id) || !id.startsWith(PREFIX[kind]) || !theirs.has(id) || theirs.get(id) === what) continue;
      settled ??= JSON.stringify([local.committed, local.history, local.baselines, [...local.definitions, ...local.interfaces].flatMap((x) => (x.revisions.some((r) => r.state === 'released') ? [x] : []))]);
      if (new RegExp(`(?<![\\w-])${escaped(id)}(?!\\w)`).test(settled)) continue;
      // Parts are written behind the number, so each ID counts by its number alone.
      all ??= new Set([base, local, disk].flatMap((p) => [...JSON.stringify(p).matchAll(/(?<![\w-])ICD-(?:SIG|DEF|MSG|PHY)-\w+/g)].map((m) => m[0])));
      const next = from.source(PREFIX[kind], all)();
      all.add(next);
      let text = JSON.stringify(project).replace(new RegExp(`(?<!name:|[\\w-])${escaped(id)}(?!\\w)`, 'g'), next);
      // A receiver is numbered by its message and its LRU.
      if (kind === 'messages') text = text.replace(new RegExp(`(?<![\\w-])ICD-SUB-${escaped(id.slice(PREFIX.messages.length))}-(?=\\w)`, 'g'), `ICD-SUB-${next.slice(PREFIX.messages.length)}-`);
      // What is settled does not name it, and is left as the same text.
      project = { ...(JSON.parse(text) as StoredProject), committed: local.committed, history: local.history, baselines: local.baselines };
      if (kind === 'signals') notes.push(`Your new signal ${project.signals.find((s) => s.id === next)!.name} now has the ID ${next}, because someone else stored another signal with ${id}. All that uses it follows.`);
      if (kind === 'messages') { const m = project.messages.find((x) => x.id === next)!; const name = project.definitions.flatMap((x) => x.revisions).find((r) => r.id === m.definition)?.name ?? ''; notes.push(`Your new message ${name} now has the ID ${next}, because someone else stored another message with ${id}. All that uses it follows.`); }
    }
  }
  return { project, notes };
}
