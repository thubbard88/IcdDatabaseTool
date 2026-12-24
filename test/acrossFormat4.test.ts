// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stored } from '../src/storage/names';
import { asRead } from '../src/storage/records';
import { baselineDesign, exportProblem } from '../src/webview/lib/baselines';
import { commitChanges, designAt, pendingChanges } from '../src/webview/lib/changes';
import { checksum } from '../src/webview/lib/sha256';
import { heads, historyProblems, identityOf, mergeProjects, newIdentity, nextRevision } from '../src/webview/lib/commits';
import { addToMessage, addable, takeOut } from '../src/webview/lib/editMessage';
import { changeId, diff } from '../src/webview/lib/diff';
import { releaseFiles } from '../src/webview/lib/releaseFiles';
import { setRole } from '../src/webview/lib/roleEdit';
import type { Design, Project, Revision } from '../src/webview/model/types';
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
