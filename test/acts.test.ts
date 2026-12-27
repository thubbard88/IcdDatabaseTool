// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/core/model/types';
import { prepareSave } from '../src/extension/prepareSave';
import { blank, LIMITS, tell, tooDeep, tooLong, visible, withStates, workingCopy, type Act } from '../src/core/stored/acts';
import { plain } from '../src/storage/postgresRows';
import type { Content } from '../src/core/stored/storedProject';
import { kept, received, toSend } from '../src/core/stored/records';
import { shapeOf, type Shape } from '../src/core/stored/validate';
import { approve, removeApproval } from '../src/core/approvals';
import { candidateOf, release } from '../src/core/baselines';
import { addBinding } from '../src/core/bindings/edit';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { runChecks } from '../src/core/checks';
import { historyProblems } from '../src/core/commits';
import { acceptWarning, withdrawDecision } from '../src/core/dispositions';
import { checksum } from '../src/core/sha256';
import { made, seeded, withIntegration } from './integrationFixture';
import { releasable } from './releaseFixture';

/** What a save of a governed project hands to the server, told from what is edited: src/core/stored/acts.ts. */
const NOW = '2026-01-02T03:04:05.000Z';
const content = (p: Project): Content => plain(kept(p));
/** As the extension host hands it to storage, with its marks. */
const told = (before: Project, after: Project) => {
  const ready = prepareSave(before, after, 'A. Engineer', NOW);
  if ('refused' in ready) throw new Error(ready.refused);
  return tell(content(before), content(ready.project));
};
const acts = (before: Project, after: Project): Act[] => { const x = told(before, after); if (x.refused !== undefined) throw new Error(x.refused); return x.acts; };
const edit = (before: Project, after: Project): Content => { const x = told(before, after); if (x.refused !== undefined) throw new Error(x.refused); return x.edit; };

const described = (p: Project, text: string, i = 0): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const commit = (p: Project, message = 'why') => commitChanges(p, pendingChanges(p).map(changeId), { message, author: 'A. Engineer', date: NOW });
const approved = (p: Project, role = p.approvals[0]) => { const x = approve(p, candidateOf(p), role, 'R. Reviewer', NOW); if (x.error) throw new Error(x.error); return x.project; };
const released = (p: Project, label = '9.1') => { const x = release(p, candidateOf(p), label, 'M. Manager', NOW); if (x.error) throw new Error(x.error); return x.project; };

const base: Project = { ...releasable(), approvals: ['Systems', 'Safety'], missingApprovals: 'warn', approvalRecords: [], dispositions: [] };

describe('what a save did, told from what it edits', () => {
  it('tells an edit alone as an edit, with its marks', () => {
    const after = withIntegration({ ...described(base, 'by hand'), commitDraft: 'because' }, seeded());
    const x = edit(base, after);
    expect(acts(base, after)).toEqual([]);
    const ready = prepareSave(base, after, 'A. Engineer', NOW) as { project: Project };
    expect(x).toEqual(content(ready.project));
    expect(Object.keys(x.lastChanged as object)).toContain(`signals/${base.signals[0].id}`);
  });

  it('tells a commit, and keeps it and the committed design out of the edits', () => {
    const after = commit({ ...described(base, 'by hand'), commitDraft: 'because' });
    const [act, ...more] = acts(base, after);
    expect(more).toEqual([]);
    expect(act).toMatchObject({ kind: 'commit', record: { id: after.history[0].id, message: 'why' } });
    if (act.kind !== 'commit') throw new Error();
    expect(checksum(act.design)).toBe(after.history[0].design);
    const x = edit(base, after);
    expect([x.history, x.committed]).toEqual([content(base).history, content(base).committed]);
    expect((x.signals as { description: string }[])[0].description).toBe('by hand');
    expect(x.commitDraft).toBe('');
  });

  it('gives each of several commits the design it left', () => {
    const one = commit(described(base, 'first'), 'one');
    const three = commit(described(commit(described(one, 'second', 1), 'two'), 'third'), 'three');
    const all = acts(base, three) as Extract<Act, { kind: 'commit' }>[];
    expect(all.map((a) => a.record.message)).toEqual(['one', 'two', 'three']);
    for (const a of all) expect(checksum(plain(a.design))).toBe(a.record.design);
    const silent = { ...three, history: three.history.map((r, i) => { const { changes: _c, ...rest } = r; return i === 1 ? rest : r; }) };
    expect(told(base, silent).refused).toContain('do not say what each of them changed');
  });

  it('tells an approval, without a mark of who gave it, and leaves taking it back to the server', () => {
    const given = approved(base);
    expect(acts(base, given)).toEqual([{ kind: 'approve', approval: given.approvalRecords![0] }]);
    expect(told(given, removeApproval(given, given.approvalRecords![0])).refused).toContain('at once and with a reason');
    // Nothing is left for the working copy, so somebody who may only approve can save this.
    expect(edit(base, given)).toEqual(content(base));
  });

  it('tells an accepted warning and another reason for it, and leaves its withdrawal to the server', () => {
    const finding = runChecks(base).findings.find((f) => f.level === 'Warning')!;
    const accepted = acceptWarning(base, finding, 'is meant so', 'A. Engineer', NOW);
    const again = acceptWarning(accepted, finding, 'still is', 'A. Engineer', NOW);
    const decision = (p: Project) => (content(p).dispositions as object[])[0];
    expect(acts(base, accepted)).toEqual([{ kind: 'decide', about: finding.id, decision: decision(accepted) }]);
    expect(acts(accepted, again)).toEqual([{ kind: 'decide', about: finding.id, decision: decision(again) }]);
    expect(told(again, withdrawDecision(again, finding.id)).refused).toContain('at once and with a reason');
    expect(edit(base, accepted)).toEqual(content(base));
  });

  it('tells a release, and neither the state of the earlier ones nor the next label is an edit', () => {
    const first = released(base);
    const second = released(commit(described(first, 'more')), '9.2');
    expect(second.baselines.map((b) => b.state)).toEqual(['Released', ...base.baselines.map(() => 'Superseded'), 'Superseded']);
    const [act, ...more] = acts(base, first);
    expect(more).toEqual([]);
    expect(act).toMatchObject({ kind: 'release', next: '9.2', release: { label: '9.1', checksum: candidateOf(base).checksum } });
    expect(edit(base, first)).toEqual(content(base));
    expect(acts(first, second).map((a) => a.kind)).toEqual(['commit', 'release']);
  });

  it('puts what was done in one save in the order in which it can be recorded', () => {
    const finding = runChecks(base).findings.find((f) => f.level === 'Warning')!;
    const after = released(approved(approved(commit(acceptWarning(described(base, 'x'), finding, 'is meant so', 'A. Engineer', NOW))), 'Safety'));
    expect(acts(base, after).map((a) => a.kind)).toEqual(['decide', 'commit', 'approve', 'approve', 'release']);
  });

  it('refuses a change of what is recorded, and of the rules', () => {
    const p = released(approved(base));
    const wrong: [string, Project][] = [
      ['A commit that is recorded', { ...p, history: p.history.slice(1) }],
      ['A commit that is recorded', { ...p, history: p.history.map((r, i) => (i ? r : { ...r, message: 'other' })) }],
      ['changes only with a commit', { ...p, committed: { ...p.committed, signals: p.committed.signals.slice(1) } }],
      ['has to come after', { ...p, history: [...p.history, { ...p.history[0], id: 'forged', rev: 'r0' }] }],
      ['A release that is recorded', { ...p, baselines: p.baselines.slice(1) }],
      ['A release that is recorded', { ...p, baselines: p.baselines.map((b, i) => (i ? b : { ...b, actor: 'Someone' })) }],
      ['Only one release', { ...p, baselines: [{ ...p.baselines[0], label: 'a' }, { ...p.baselines[0], label: 'b' }, ...p.baselines] }],
      ['based on', { ...p, baseline: 'other' }],
      ['An approval that is recorded', { ...p, approvalRecords: p.approvalRecords!.map((a) => ({ ...a, name: 'Someone' })) }],
      ['Which approvals are needed', { ...p, approvals: ['Systems'] }],
      ['Which approvals are needed', { ...p, missingApprovals: 'block' }],
      ['former names', { ...p, oldNames: { devices: { x: 'y' }, buses: {} } }],
    ];
    for (const [why, after] of wrong) expect([why, tell(content(p), content(after)).refused]).toEqual([why, expect.stringContaining(why)]);
  });

  it('leaves integration data to the edits, as no commit or release holds it', () => {
    const p = withIntegration(base);
    const after = made(addBinding(p, { target: p.targets!.find((t) => t.key === 'hil')!.id, device: p.devices[1].uid ?? p.devices[1].id, signalId: p.signals[1].id, path: 'NEW_NAME', type: 'float32' }, seeded(400_000))).project;
    const x = edit(p, after);
    expect(acts(p, after)).toEqual([]);
    expect(x.signalBindings).toEqual(content(after).signalBindings);
  });
});

it('works out the state of a release from its place, and leaves the records alone', () => {
  const all = [{ label: 'c', state: 'Released' }, { label: 'b', state: 'Released' }, { label: 'a', state: 'Superseded' }] as Project['baselines'];
  const out = withStates(all);
  expect(out.map((b) => b.state)).toEqual(['Released', 'Superseded', 'Superseded']);
  expect(all.map((b) => b.state)).toEqual(['Released', 'Released', 'Superseded']);
  expect([out[0], out[2]]).toEqual([all[0], all[2]]);
  expect(withStates([])).toEqual([]);
});

it('knows what the working copy is', () => {
  expect(Object.keys(workingCopy({ signals: [], history: [], approvals: [], nextRelease: '1', unknownThing: 1 }))).toEqual(['signals', 'nextRelease', 'unknownThing']);
});

describe('how deep a record can be', () => {
  const nested = (levels: number): unknown => JSON.parse('['.repeat(levels) + ']'.repeat(levels));

  it('is counted in levels, and no further than has to be', () => {
    for (const [value, deep] of [[1, false], [nested(LIMITS.depth), false], [nested(LIMITS.depth + 1), true], [{ a: nested(LIMITS.depth - 1) }, false], [{ a: nested(LIMITS.depth) }, true], [nested(100_000), true]] as const) expect(tooDeep(value)).toBe(deep);
  });

  it('is far above what the fields of a project need, and far below what the page and the extension can take apart', () => {
    /** Levels of the fields that are known. What a field may hold that takes anything is not counted. */
    const levels = (x: Shape): number => {
      if (typeof x === 'string' || 'oneOf' in x || 'like' in x || 'is' in x) return 0;
      if ('list' in x) return 1 + levels(x.list);
      if ('map' in x) return 1 + levels(x.map);
      if ('tuple' in x) return 1;
      if ('revised' in x) return 3 + levels(x.revised);
      if ('all' in x) return Math.max(...x.all.map(levels));
      if ('when' in x) return Math.max(levels(x.then), levels(x.else));
      return 1 + Math.max(0, ...[...Object.values(x.must), ...Object.values(x.may)].map(levels));
    };
    expect(levels(shapeOf('committed'))).toBe(17);
    // A release in the list of releases holds a design two levels down.
    expect((levels(shapeOf('committed')) + 2) * 3).toBeLessThan(LIMITS.depth);
    const p = kept(releasable()) as unknown as { history: object[]; committed: object };
    const deep = nested(LIMITS.depth * 10);
    const shown = received(JSON.parse(JSON.stringify(toSend(received({ ...p, committed: { ...p.committed, q: deep }, history: p.history.map((h, i) => (i ? h : { ...h, q: deep, changes: [{ path: ['signals', 'x'], after: deep }] })) } as never)))));
    runChecks(shown);
    historyProblems(shown);
    checksum({ q: deep } as never);
  });
});

it('tells text that people can see and read', () => {
  for (const good of ['r7', 'Prüfung 2', '安全']) expect([good, visible(good), blank(good)]).toEqual([good, true, false]);
  for (const odd of ['', ' a', 'a\u200b', '\u202e7r', 'a\nb', 'a\u00a0b', '\u{e0001}a']) expect([odd, visible(odd)]).toEqual([odd, false]);
  for (const none of ['', ' ', '\u00a0', ' \u200b\n\t', '\u3164']) expect([none, blank(none)]).toEqual([none, true]);
  const commitOf = (rev: string) => tooLong({ kind: 'commit', record: { rev, id: 'x', message: 'm' }, design: {} } as unknown as Act, {});
  expect([commitOf('r7'), commitOf('r7\u200b')]).toEqual([undefined, 'The label of a commit cannot hold characters that cannot be seen.']);
});

it('never calls anything tamper-proof in what people read: the administrator of a database can change it all', () => {
  const root = resolve(__dirname, '..');
  const texts = ['README.md', 'CHANGELOG.md', 'package.json', ...['src', 'docs'].flatMap((d) => readdirSync(join(root, d), { recursive: true, encoding: 'utf8' }).map((f) => join(d, f)))]
    .filter((f) => /\.(md|json|tsx?|sql|html)$/.test(f) && !f.startsWith(join('docs', 'design')));
  expect(texts.length).toBeGreaterThan(100);
  expect(texts.filter((f) => /tamper/i.test(readFileSync(join(root, f), 'utf8')))).toEqual([]);
});
