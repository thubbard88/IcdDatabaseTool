import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId, keyOf } from '../src/core/diff';
import { editRecords } from '../src/core/editRecords';
import { markChanges } from '../src/core/people';
import { stored } from '../src/core/stored/names';
import { kept, opened } from '../src/core/stored/records';
import { storeProblems } from '../src/core/stored/storable';
import type { StoredProject } from '../src/core/stored/storedProject';
import type { FileSet } from '../src/storage/jsonFiles';
import { sampleProject } from '../src/webview/model/sample';
import { giver, type Dice } from './instances/fixtures';
import { projectOf } from './instances/project';
import { starts as designs, step } from './instances/randomEdits';
import { withIntegration } from './integrationFixture';

/** Random edits of every kind of record that a folder holds, and of its files by hand, for what has to hold after any of them. */

type Obj = Record<string, unknown>;
const NOW = '2026-12-24T10:00:00Z';
const LISTS = ['signals', 'subsystems', 'definitions', 'interfaces', 'messages', 'devices', 'buses', 'realizations', 'subscriptions', 'mappings', 'discreteLinks', 'connectors', 'connectorTypes', 'samplingMethods', 'deviceTypes', 'busTypes', 'approvals', 'dispositions', 'approvalRecords', 'targets', 'signalBindings', 'configurations', 'symbolLists', 'baselines'];
/** Any other field in the file of one of these is taken for one of a newer version, and stays as it is stored. */
const ONLY_THESE = ['targets', 'configurations', 'symbolLists'];

const whole = (): StoredProject => {
  const p = kept(stored(withIntegration(sampleProject())));
  return { ...p, symbolLists: [{ id: p.targets!.at(-1)!.id, file: 'names.csv', read: NOW, symbols: [{ name: 'a' }, { name: 'b' }] }] } as unknown as StoredProject;
};
export const starts: [string, (r: Dice) => StoredProject][] = [
  ['the sample with integration data', whole],
  ...designs.map(([name, make]): [string, (r: Dice) => StoredProject] => [name, (r) => kept(projectOf(make(r)))]),
];

/** What an edit did, to count that each kind was tried. */
export interface Edit { kind: string; project: StoredProject }

const other = (id: string, r: Dice) => (/\d+$/.test(id) ? id.replace(/\d+$/, (n) => String(r.below(9000) + 1000).padStart(n.length, '0')) : `${id} ${r.below(900)}`);
/** One record of any list: another value, a new one, one taken out, or another order. */
function record(p: StoredProject, r: Dice): Edit {
  const o = p as unknown as Record<string, Obj[] | undefined>;
  const k = r.pick(LISTS.filter((x) => o[x]?.length));
  const list = [...o[k]!];
  const at = r.below(list.length);
  const x = list[at];
  const how = r.pick(['edit', 'edit', 'edit', 'copy', 'remove', 'move', 'keys', 'clone']);
  if (how === 'edit') {
    const words = Object.keys(x).filter((f) => typeof x[f] === 'string' && !['id', 'kind', 'type', 'state', 'device', 'signalId', 'target', 'messageId', 'definition', 'publisher', 'names'].includes(f));
    list[at] = { ...x, [words.length && (r.chance(0.7) || ONLY_THESE.includes(k)) ? r.pick(words) : 'note']: `word ${r.below(1e6)}` };
  } else if (how === 'copy') list.splice(r.below(list.length + 1), 0, { ...structuredClone(x), ...(typeof x.id === 'string' ? { id: other(x.id, r) } : typeof x.label === 'string' ? { label: `${x.label} ${r.below(900)}` } : { signalId: `ICD-SIG-${1000 + r.below(9000)}` }) });
  else if (how === 'remove') list.splice(at, 1);
  else if (how === 'move') list.splice(r.below(list.length), 0, ...list.splice(at, 1));
  else if (how === 'keys') list[at] = Object.fromEntries(Object.entries(x).reverse());
  else return { kind: 'clone', project: { ...p, [k]: structuredClone(list) } };
  const id = keyOf(k, x);
  return { kind: `${how} ${k}`, project: { ...p, [k]: list, ...(how === 'remove' && id ? { removedIds: { ...p.removedIds, [id]: 'gone' } } : {}) } as StoredProject };
}
function value(p: StoredProject, r: Dice): Edit {
  const k = r.pick(['nextRelease', 'baselineLabel', 'commitDraft', 'missingApprovals', 'removedIds', 'unplaced']);
  const v = k === 'removedIds' ? { ...p.removedIds, [`ICD-SIG-${r.below(9000)}`]: 'gone' } : k === 'missingApprovals' ? 'block' : k === 'unplaced' ? [{ id: 'x', device: p.devices[0]?.id, role: 'S' }] : `text ${r.below(1e6)}`;
  return { kind: k, project: { ...p, [k]: v } as StoredProject };
}
/** A mark alone, a record that is noted as removed and there all the same, and one that comes back. */
function mark(p: StoredProject, r: Dice): Edit {
  const o = p as unknown as Record<string, Obj[] | undefined>;
  const k = r.pick(LISTS.filter((x) => o[x]?.length && x !== 'baselines'));
  const x = r.pick(o[k]!);
  const id = keyOf(k, x) ?? 'none';
  if (r.chance(0.5)) return { kind: 'mark alone', project: { ...p, lastChanged: { ...p.lastChanged, [`${k}/${id}`]: { by: 'Eve', at: `2026-12-25T${10 + r.below(10)}:00:00Z` } } } };
  if (typeof x.id === 'string' && r.chance(0.5)) return { kind: 'noted as removed', project: { ...p, removedIds: { ...p.removedIds, [x.id]: 'gone' } } as StoredProject };
  if (r.chance(0.3) && p.realizations.length && p.messages.length) { const at = r.below(p.realizations.length); return { kind: 'sent for another message', project: { ...p, realizations: p.realizations.map((y, i) => (i === at ? { ...y, messageId: r.pick(p.messages).id } : y)) } }; }
  const back = r.pick(Object.keys(p.removedIds ?? {}).filter((i) => /^ICD-(SIG|BUS|DEV)/.test(i)));
  const list = (['signals', 'buses', 'devices'] as const).find((c) => new RegExp({ signals: '^ICD-SIG', buses: '^ICD-BUS', devices: '^ICD-DEV' }[c]).test(back) && p[c].length);
  if (!list) throw new Error('nothing to bring back');
  return { kind: 'brought back', project: { ...p, [list]: [...p[list], { ...p[list][0], id: back, name: `Back ${r.below(900)}` }] } as StoredProject };
}
function design(p: StoredProject, r: Dice, n: number): Edit {
  const q = opened(p);
  let kind = '';
  const next = editRecords(q, (d, newId) => { const s = step(d, r, (k, within) => (within === undefined && k !== 'deviceType' ? giver(100_000 + 100 * n) : newId)(k, within), n); kind = s.kind; return s.result; }).project;
  return { kind, project: kept(next) };
}
function commit(p: StoredProject): Edit {
  const q = opened(p);
  return { kind: 'commit', project: kept(commitChanges(q, pendingChanges(q).map(changeId), { author: 'Ann', message: 'Ann', date: NOW })) };
}
function releaseOf(p: StoredProject, r: Dice): Edit {
  const [last, ...rest] = p.baselines as unknown as Obj[];
  const next = { ...(last ?? { date: NOW, by: 'Ann', state: 'Released', snapshot: p.committed }), label: `R${r.below(1e6)}`, state: 'Released' };
  return { kind: 'release', project: { ...p, baselines: [next, ...(last ? [{ ...last, state: 'Superseded' }] : []), ...rest] } as unknown as StoredProject };
}

/** Some edits, and the marks of who made them. Undefined when nothing came of it that can be stored. */
export function edited(p: StoredProject, r: Dice, n: number, kinds = new Map<string, number>()): StoredProject | undefined {
  let q = p;
  for (let i = 0; i <= r.below(3); i++) {
    const x = r.below(23);
    let done: Edit;
    try { done = x < 9 ? record(q, r) : x < 11 ? value(q, r) : x < 17 ? design(q, r, 10 * n + i) : x < 19 ? commit(q) : x < 20 ? releaseOf(q, r) : mark(q, r); } catch { continue; }
    if (storeProblems(done.project).length) continue;
    kinds.set(done.kind, (kinds.get(done.kind) ?? 0) + 1);
    q = done.project;
  }
  return r.chance(0.8) && p.lastChanged === q.lastChanged ? markChanges(p, q, r.pick(['Ann', 'Ben']), `2026-12-24T${10 + r.below(10)}:00:00Z`) : q;
}

/** One or two files changed by an editor, a script or Git. */
export function byHand(files: FileSet, r: Dice): FileSet {
  const next = { ...files };
  for (let i = 0; i <= r.below(2); i++) {
    const name = r.chance(0.3) ? r.pick(Object.keys(next).filter((n) => !n.includes('/'))) : r.pick(Object.keys(next));
    const text = next[name];
    const v = (() => { try { return JSON.parse(text) as Obj; } catch { return {}; } })();
    const words = [...text.matchAll(/: "([a-z][a-z ]+)"/g)];
    const how = r.chance(0.3) ? 4 : r.below(13);
    if (how === 0) delete next[name];
    else if (how === 1) next[name] = text.replaceAll('\n', '\r\n');
    else if (how === 2) next[name] = `\uFEFF${text}`;
    else if (how === 3) next[name] = JSON.stringify(v);
    else if (how === 4 && !Array.isArray(v)) next[name] = JSON.stringify({ ...v, later: r.below(99) }, null, 2) + '\n';
    else if (how === 5 && 'place' in v) next[name] = text.replace(/"place": [-\d.]+/, `"place": ${r.below(30) - 3}.5`);
    else if (how === 6) next[name] = text.replace(/\n( +)("\w+": "?[\w ]*"?),\n/, '\n$1$2,\n$1$2,\n');
    else if (how === 7 && !Array.isArray(v)) next[name] = JSON.stringify(Object.fromEntries(Object.entries(v).reverse()), null, 2) + '\n';
    else if (how === 8 && Array.isArray(v)) next[name] = JSON.stringify(v.slice(1), null, 2) + '\n';
    else if (how === 9 && /\d\.json$/.test(name)) next[name.replace(/\d\.json$/, `${r.below(9)}.json`)] = text;
    else if (how === 10) next[name] = `<<<<<<< ours\n${text}=======\n>>>>>>> theirs\n`;
    else if (words.length) { const w = r.pick(words); next[name] = `${text.slice(0, w.index)}: "by hand ${r.below(99)}"${text.slice(w.index + w[0].length)}`; }
  }
  return next;
}
