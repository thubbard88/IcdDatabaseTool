import { keptDesign } from '../storage/records';
import { exportProblem } from '../webview/lib/baselines';
import { identityOf, labelOf } from '../webview/lib/commits';
import { same } from '../webview/lib/diff';
import { plural } from '../webview/lib/routing';
import type { Baseline, Project } from '../webview/model/types';
import type { Opened } from './project';
import { byKey, section, type Classes, type Result } from './result';

/**
 * `records`: whether commits and releases were only added since an earlier state of the folder. It goes by the records
 * as they are read, so it does not matter in which format either folder keeps them.
 */

export const RECORDS_CLASSES: Classes = { error: 'failing', warning: 'failing' };

interface Finding { key: string; level: 'Error' | 'Warning'; text: string }

/** All of a release but its state, which the next one changes. */
const content = ({ state: _state, ...rest }: Baseline) => rest;
/** The revisions of message definitions and interfaces, by the record they belong to. */
const revisions = (p: Project) => { const d = keptDesign(p); return [...d.definitions, ...d.interfaces].flatMap((x) => x.revisions.map((r) => ({ ...r, of: x.id }))); };
const spelled = (label: string) => label.trim().toLowerCase();

export function records(now: Opened, earlier: Opened): Result {
  const [p, was] = [now.project, earlier.project];
  const findings: Finding[] = [];
  const allowed: { key: string; text: string }[] = [];
  const say = (rule: string, of: string, level: Finding['level'], text: string) => findings.push({ key: `${rule}:${of}`, level, text });

  const commits = new Map(p.history.map((r) => [identityOf(r), r]));
  for (const r of was.history) {
    const [id, label] = [identityOf(r), labelOf(was.history, r)];
    const there = commits.get(id);
    // One from before commits had IDs is known by its content, so a changed one is one that is gone.
    if (!there) say('commit-removed', id, 'Error', `Commit ${label} is gone${r.id ? '' : ' or was changed'}.`);
    else if (!same(there, r)) say('commit-changed', id, 'Error', `Commit ${label} is not what it was.`);
  }
  const known = new Set(was.history.map(identityOf));
  const newCommits = p.history.filter((r) => !known.has(identityOf(r)));

  /** Each earlier release with what stands for it now. */
  const kept = new Map<Baseline, Baseline>();
  for (const b of was.baselines) {
    const named = p.baselines.filter((x) => x.label === b.label && ![...kept.values()].includes(x));
    const there = named.find((x) => same(content(x), content(b))) ?? named[0];
    if (!there) { say('release-removed', b.label, 'Error', `Release ${b.label} is gone.`); continue; }
    kept.set(b, there);
    if (!same(content(there), content(b))) say('release-changed', b.label, 'Error', `Release ${b.label} is not what was released.`);
  }
  const newReleases = p.baselines.filter((b) => ![...kept.values()].includes(b));
  for (const [b, there] of kept) {
    if (there.state === b.state) continue;
    if (there.state === 'Superseded' && newReleases.length) allowed.push({ key: `release-superseded:${b.label}`, text: `Release ${b.label} is now Superseded. A new release does that to the ones before it, and nothing else in them changed.` });
    else say('release-state', b.label, 'Error', `Release ${b.label} was ${b.state} and is now ${there.state}, without a new release that would explain it.`);
  }
  for (const b of newReleases) {
    if (p.baselines.some((x) => x !== b && spelled(x.label) === spelled(b.label))) say('release-label-reused', b.label, 'Error', `Release ${b.label} is new, and there is another one with this label.`);
    const altered = b.snapshot && exportProblem(b);
    if (altered) say('release-altered', b.label, 'Error', altered);
  }
  const places = [...kept.values()].map((b) => p.baselines.indexOf(b));
  if (places.some((x, i) => i && x < places[i - 1])) say('release-order', 'all', 'Error', `The releases are in another order. Newest first, they were ${[...kept.keys()].map((b) => b.label).join(', ')}.`);

  // One that is released is final. Working ones may change and go.
  const present = new Map(revisions(p).map((r) => [r.id, r]));
  for (const r of revisions(was)) {
    if (r.state !== 'released') continue;
    const there = present.get(r.id);
    if (!there) say('revision-removed', r.id, 'Error', `Revision ${r.name} ${r.label} was released and is gone.`);
    else if (!same(there, r)) say('revision-changed', r.id, 'Error', `Revision ${r.name} ${r.label} is not what was released.`);
  }

  // How names in commits and releases of format 1 are read. Another meaning would change them without touching them.
  for (const kind of ['devices', 'buses'] as const) {
    for (const [name, id] of Object.entries(was.oldNames?.[kind] ?? {})) {
      const means = p.oldNames?.[kind][name];
      if (means !== id) say('old-name-changed', `${kind}/${name}`, 'Error', `In old commits and releases, ${name} meant ${id} and now means ${means ?? 'nothing'}.`);
    }
  }

  for (const a of was.approvalRecords ?? []) {
    const there = p.approvalRecords?.find((x) => x.role === a.role && x.checksum === a.checksum);
    if (there && same(there, a)) continue;
    say(there ? 'approval-changed' : 'approval-removed', `${a.role}|${a.checksum}`, 'Warning', `${a.role} for ${a.revision} (${a.checksum.slice(0, 12)}), recorded as given by ${a.name}, ${there ? 'was changed' : 'is gone'}.`);
  }

  findings.sort((x, y) => (x.level === y.level ? byKey(x, y) : x.level === 'Error' ? -1 : 1));
  const count = (level: Finding['level']) => findings.filter((f) => f.level === level).length;
  const lines = (level: Finding['level']) => findings.filter((f) => f.level === level).map((f) => `${f.text} (${f.key})`);
  const added = { commits: newCommits.map((r) => ({ id: identityOf(r), label: labelOf(p.history, r) })), releases: newReleases.map((b) => ({ id: b.id ?? null, label: b.label })) };
  return {
    data: { from: `${earlier.folder}, ${earlier.revision}`, to: `${now.folder}, ${now.revision}`, findings, allowed, added, summary: { errors: count('Error'), warnings: count('Warning'), commitsAdded: added.commits.length, releasesAdded: added.releases.length } },
    text: [
      ...section('Errors', lines('Error')), ...section('Warnings', lines('Warning')),
      ...(count('Warning') ? ['  Withdrawing an approval removes its record, so this can be in order. By default it is only reported. Releases keep a copy of the approvals they had.'] : []),
      ...section('Allowed', allowed.map((a) => a.text)),
      ...section('Added', [...added.commits.map((c) => `Commit ${c.label}`), ...added.releases.map((b) => `Release ${b.label}`)]),
      '', `${plural(was.history.length, 'commit')} and ${plural(was.baselines.length, 'release')} before, ${added.commits.length} and ${added.releases.length} added. ${plural(count('Error'), 'error')}, ${plural(count('Warning'), 'warning')}.`,
      'This compares two states of the folder. It does not show who made a change, and the names in the records are recorded names.',
    ],
    counts: { error: count('Error'), warning: count('Warning') },
  };
}
