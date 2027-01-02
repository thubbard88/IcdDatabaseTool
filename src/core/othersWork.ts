import { changedRecords } from './people';
import type { LastChange, Project } from './model/types';
import { list, plural } from './routing';
import { kept } from './stored/records';
import type { StoredProject } from './stored/storedProject';

/** What others stored since a version, for one sentence about it. */
export interface OthersWork {
  /** Who did it, as far as it was recorded. */
  by: string[];
  /** "2 signals, 1 LRU". Empty when it is nothing that people count. */
  what: string;
  /** The first record of it, as "signals/ICD-SIG-0611", to go there. */
  first?: string;
}

/** What people call a record of each collection. The parts of a message are counted as the message that they belong to. */
const WORDS: Record<string, string> = {
  signals: 'signal', devices: 'LRU', buses: 'bus', definitions: 'message', messages: 'message', realizations: 'message', subscriptions: 'receiver', sourceNeeds: 'need for sources',
  interfaces: 'LRU description', deviceTypes: 'LRU type', subsystems: 'subsystem', mappings: 'software variable', signalBindings: 'software variable',
  discreteLinks: 'discrete link', connectors: 'connector', connectorTypes: 'connector type', samplingMethods: 'sampling method', busTypes: 'bus type',
  blocks: 'block', blockTypes: 'type of blocks',
  targets: 'software endpoint', configurations: 'configuration', symbolLists: 'list of names', dispositions: 'accepted warning', approvalRecords: 'approval',
};
const MANY: Record<string, string> = { bus: 'buses', 'list of names': 'lists of names', 'need for sources': 'needs for sources', 'type of blocks': 'types of blocks' };
/** A part of the project that is one value, such as the label of the next release. */
const OTHER = 'setting';
/** How many kinds are named. */
const KINDS = 4;

/** What a message is counted by: its definition, for all of its parts. */
function ownersIn(...of: StoredProject[]): (collection: string, id: string) => string {
  let owners: Map<string, string> | undefined;
  return (collection, id) => {
    if (collection !== 'messages' && collection !== 'realizations') return id;
    if (!owners) {
      owners = new Map();
      for (const p of of) {
        const by = new Map(p.definitions.flatMap((d) => d.revisions.map((r) => [r.id, d.id] as const)));
        for (const m of p.messages) owners.set(m.id, by.get(m.definition) ?? m.id);
        for (const r of p.realizations) owners.set(r.id, owners.get(r.messageId) ?? r.messageId);
      }
    }
    return owners.get(id) ?? id;
  };
}

const sameMark = (a: LastChange | undefined, b: LastChange) => !!a && a.by === b.by && a.at === b.at && a.content === b.content;

export function othersWork(before: Project, after: Project): OthersWork {
  const [was, now] = [kept(before), kept(after)];
  const ownerOf = ownersIn(now, was);
  const records = changedRecords(was, now).filter(([k]) => k !== 'removedIds');
  const kinds = new Map<string, Set<string>>();
  for (const [collection, id = ''] of records) {
    const word = WORDS[collection] ?? OTHER;
    kinds.set(word, (kinds.get(word) ?? new Set()).add(WORDS[collection] ? ownerOf(collection, id) : collection));
  }
  const added = <T,>(a: T[] | undefined, b: T[] | undefined, key: (x: T) => string) => { const had = new Set((a ?? []).map(key)); return (b ?? []).filter((x) => !had.has(key(x))); };
  const commits = added(was.history, now.history, (r) => r.id ?? r.rev);
  const releases = added(was.baselines, now.baselines, (b) => b.id ?? b.label);
  const counts = [
    ...[...kinds].map(([word, ids]): [number, string] => [ids.size, word]),
    ...(commits.length ? [[commits.length, 'commit'] as [number, string]] : []), ...(releases.length ? [[releases.length, 'release'] as [number, string]] : []),
  ].map(([n, word]) => plural(n, word, MANY[word]));
  const by = [
    ...Object.entries(now.lastChanged ?? {}).filter(([k, m]) => !sameMark(was.lastChanged?.[k], m)).map(([, m]) => m.by),
    ...commits.map((r) => r.author), ...releases.map((b) => b.actor),
  ].filter((x): x is string => !!x);
  const first = records.find(([k]) => WORDS[k]);
  return {
    by: [...new Set(by)],
    what: counts.length > KINDS ? `${counts.slice(0, KINDS).join(', ')} and more` : counts.join(', '),
    ...(first ? { first: first.join('/') } : {}),
  };
}

/** "Ben stored changes meanwhile: 2 signals, 1 LRU." */
export const othersWorkText = ({ by, what }: OthersWork): string => `${by.length ? list(by) : 'Someone else'} stored changes meanwhile${what ? `: ${what}` : ''}.`;
