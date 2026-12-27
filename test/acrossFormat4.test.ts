// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stored } from '../src/core/stored/names';
import { asRead } from '../src/core/stored/records';
import { baselineDesign, exportProblem } from '../src/core/baselines';
import { commitChanges, designAt, pendingChanges } from '../src/core/changes';
import { checksum } from '../src/core/sha256';
import { heads, historyProblems, identityOf, mergeProjects, newIdentity, nextRevision } from '../src/core/commits';
import { stopTransmitting } from '../src/core/designEdits';
import { addToMessage, addable, deleteMessage, takeOut } from '../src/core/editMessage';
import { changeId, conflictId, diff } from '../src/core/diff';
import { editRecords } from '../src/core/editRecords';
import { releaseFiles } from '../src/core/releaseFiles';
import { setRole } from '../src/core/roleEdit';
import type { Design, Project, Revision } from '../src/core/model/types';
import { readFolder } from './folder';
import { openFormat1 } from './formatAnswers';
import { byHand, toFiles } from './present';

/** A folder written long before format 4, with commits and releases of its own, and what is made on it afterwards. */
const old = () => openFormat1(readFolder(join(__dirname, 'fixtures/format1/worked')));
const reopen = (p: Project) => openFormat1(toFiles(p));
const all = (p: Project, author: string) => commitChanges(p, pendingChanges(p).map(changeId), { author, message: `${author} did it`, date: '2026-01-02T03:04:05Z' });
const plain = (d: Design | undefined) => d && asRead(d);
const versions = (p: Project) => Object.fromEntries(p.history.map((h) => [identityOf(h), plain(designAt(p, identityOf(h)))]));
const made = (p: Project) => p.baselines.filter((b) => b.snapshot).map((b) => [b.label, b.checksum, exportProblem(b), plain(baselineDesign(p, b.label)),
  releaseFiles(b, 'values').map((f) => [f.path, f.skip ?? createHash('sha256').update(f.make()).digest('hex')])]);

const receiver = (p: Project) => { const m = p.messages[1], device = p.devices.find((d) => !p.roles[m.id]?.[d.id])!.id; return { messageId: m.id, device }; };
const ownEdit = (p: Project) => { const m = p.messages[0]; return addToMessage(setRole(p, receiver(p), 'S'), m.id, addable(p, m)[0].id); };
const otherEdit = (p: Project) => { const m = p.messages.find((x, i) => i > 1 && x.signalIds.length > 1)!; return takeOut(p, m.id, m.signalIds[0])!.project; };

/** The commit that a version before format 4 makes of everything pending: in messages, roles and whole frames. */
function committedBefore(p: Project, author: string): Project {
  const [was, now] = [asRead(stored(p).committed), asRead(stored(p))];
  const design = Object.fromEntries(Object.keys(was).map((k) => [k, now[k as keyof Design]])) as unknown as Design;
  const info = { format: 2, parents: heads(p.history), message: `${author} did it`, author, date: '2026-01-02T03:04:05Z', changes: diff(was, design) };
  const revision: Revision = { rev: nextRevision(p.history), id: newIdentity(info), ...info, design: checksum(design) };
  return byHand({ ...p, committed: design, history: [revision, ...p.history] });
}

describe('a project from before format 4', () => {
  it('is worth this test: it has releases and commits of old versions', () => {
    const p = old();
    expect(made(p).length).toBeGreaterThan(0);
    expect(p.history.filter((h) => h.changes && h.format !== 4).length).toBeGreaterThan(2);
    expect(JSON.parse(readFileSync(join(__dirname, 'fixtures/format1/worked/changes.json'), 'utf8')).history.length).toBe(p.history.length);
  });

  it('keeps every old version and every release file, to the byte, when it is committed to and saved', () => {
    const before = old();
    const p = all(ownEdit(before), 'Own');
    expect(p.history[0].format).toBe(4);
    for (const q of [p, reopen(p)]) {
      expect(historyProblems(q)).toEqual([]);
      expect(versions(q)).toEqual({ ...versions(before), [identityOf(p.history[0])]: plain(stored(p).committed) });
      expect(made(q)).toEqual(made(before));
      expect(q.history.slice(1)).toEqual(before.history);
      expect(pendingChanges(q)).toEqual([]);
    }
  });

  it('can be merged with a commit made on it in the old form, whichever of the two was stored first', () => {
    const base = old();
    const own = all(ownEdit(base), 'Own');
    const other = committedBefore(otherEdit(base), 'Other');
    expect(historyProblems(other)).toEqual([]);
    for (const [mine, disk] of [[own, other], [other, own]]) {
      const { merged, conflicts } = mergeProjects(base, mine, disk);
      expect(conflicts).toEqual([]);
      for (const q of [merged, reopen(merged)]) {
        expect(historyProblems(q)).toEqual([]);
        expect(q.history.slice(0, 2).map((h) => h.author)).toEqual([mine, disk].map((x) => x.history[0].author));
        expect(q.history.slice(1)).toEqual(disk.history);
        const seen = versions(q);
        expect(seen[identityOf(disk.history[0])]).toEqual(plain(stored(disk).committed));
        for (const [id, d] of Object.entries(versions(base))) expect(seen[id]).toEqual(d);
        const newest = seen[identityOf(q.history[0])]!;
        const [a, b] = [stored(own).committed, stored(other).committed];
        expect(newest.messages).toEqual(b.messages.map((m, i) => (i ? m : a.messages[0])));
        expect(newest.roles).toEqual(a.roles);
        expect(made(q)).toEqual(made(base));
      }
    }
  });
});

describe('two people, and one removes what the other edits, in a folder of format 1', () => {
  it('asks once, brings back all of it or none, and keeps the old commits and releases', () => {
    const base = old();
    const id = base.messages.find((m) => base.realizations.some((r) => r.messageId === m.id))!.id;
    const gone = all((() => { const off = stopTransmitting(base, (r) => r.messageId === id); return deleteMessage({ ...off, roles: { ...off.roles, [id]: {} } }, id); })(), 'Ann');
    const edited = all(editRecords(base, (d) => {
      const used = d.messages.find((m) => m.id === id)!.definition;
      return { design: { ...d, definitions: d.definitions.map((x) => ({ ...x, revisions: x.revisions.map((r) => (r.id === used ? { ...r, description: 'Edited meanwhile' } : r)) })) }, problems: [], notes: [] };
    }).project, 'Ben');
    const { conflicts } = mergeProjects(base, edited, gone);
    expect(conflicts).toHaveLength(1);
    for (const side of ['local', 'disk'] as const) {
      const { merged } = mergeProjects(base, edited, gone, { [conflictId(conflicts[0])]: side });
      const p = reopen(merged);
      expect(p.messages.find((m) => m.id === id)?.description).toBe(side === 'local' ? 'Edited meanwhile' : undefined);
      expect(p.realizations.filter((r) => r.messageId === id).map((r) => r.id)).toEqual(side === 'local' ? base.realizations.filter((r) => r.messageId === id).map((r) => r.id) : []);
      expect(made(p)).toEqual(made(base));
      expect(historyProblems(p)).toEqual(historyProblems(base));
    }
  });
});
