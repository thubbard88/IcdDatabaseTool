// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { candidateOf, release } from '../src/core/baselines';
import { withWords } from '../src/core/changes';
import { runChecks } from '../src/core/checks';
import { historyProblems, mergeProjects } from '../src/core/commits';
import { conflictId } from '../src/core/diff';
import { addDevice, removeDevice } from '../src/core/deviceEdit';
import { designOf } from '../src/core/stored/migrate';
import { named, stored } from '../src/core/stored/names';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { releasable } from './releaseFixture';

/** Rules for what two people did to one project, each tried both ways round. What a record takes along when it is removed is in removedAndEdited.test.ts. */

const asCommitted = (p: Project): Project => ({ ...p, committed: designOf(stored(p)), commitDraft: '' });
const clean = () => asCommitted(sampleProject());
const spare = () => asCommitted(addDevice(clean(), 'GONE-1', 'Spare', undefined, { uid: 'ICD-DEV-700000' }));
const ways = <T,>(a: T, b: T) => [[a, b], [b, a]] as const;
const errors = (p: Project) => runChecks(named(p)).findings.filter((f) => f.level === 'Error').map((f) => f.id);

describe('two people who', () => {
  it('both remove the same are asked nothing, and it is gone', () => {
    const base = spare();
    const signal = base.signals.at(-1)!.id;
    const gone = (p: Project): Project => { const q = removeDevice(p, 'GONE-1'); return { ...q, signals: q.signals.filter((s) => s.id !== signal) }; };
    const { merged, conflicts, notes } = mergeProjects(base, gone(base), gone(base));
    expect([conflicts, notes]).toEqual([[], []]);
    expect(merged.devices.some((d) => d.id === 'GONE-1')).toBe(false);
    expect(merged.signals.some((s) => s.id === signal)).toBe(false);
  });

  it('both add a signal with one name keep both, and Checks gives an error', () => {
    const base = clean();
    const add = (id: string): Project => ({ ...base, signals: [...base.signals, { id, name: '[Same Name]', type: 'float' }] });
    for (const [mine, theirs] of ways(add('ICD-SIG-777771'), add('ICD-SIG-777772'))) {
      const { merged, conflicts } = mergeProjects(base, mine, theirs);
      expect(conflicts).toEqual([]);
      expect(merged.signals.filter((s) => s.name === '[Same Name]').map((s) => s.id).sort()).toEqual(['ICD-SIG-777771', 'ICD-SIG-777772']);
      expect(errors(merged).filter((x) => !errors(base).includes(x))).toEqual(['unique-signal:[Same Name]']);
    }
  });

  it('both release under one label are asked which release holds, and it is kept as a whole', () => {
    const base = releasable();
    const by = (actor: string, words: string): Project => {
      const from = asCommitted({ ...base, signals: base.signals.map((s, i) => (i ? s : { ...s, description: words })) });
      const { project, error } = release(from, candidateOf(from), '9.1', actor, '2026-02-01T00:00:00Z');
      expect(error).toBeUndefined();
      return project;
    };
    for (const [one, two] of [['same', 'same'], ['mine', 'theirs']]) for (const [mine, theirs] of ways(by('Ann', one), by('Ben', two))) {
      const { conflicts } = mergeProjects(base, mine, theirs);
      expect(conflicts.map(conflictId)).toContain('baselines/9.1');
      expect(withWords(base, conflicts.find((c) => c.path[0] === 'baselines')!, [mine, theirs]).said).not.toEqual([]);
      for (const [pick, from] of [['local', mine], ['disk', theirs]] as const) {
        const { merged } = mergeProjects(base, mine, theirs, Object.fromEntries(conflicts.map((c) => [conflictId(c), pick])));
        expect(merged.baselines.filter((b) => b.label === '9.1')).toEqual([from.baselines[0]]);
      }
    }
  });

  it('remove an LRU, and make it a receiver, are not asked: the reference leads nowhere, and Checks says so. The save asks, see twoPages.test.tsx', () => {
    const base = spare();
    const id = base.messages[0].id;
    const used: Project = { ...base, records: undefined, roles: { ...base.roles, [id]: { ...base.roles[id], 'GONE-1': 'S' } } };
    for (const [mine, theirs] of ways(removeDevice(base, 'GONE-1'), used)) {
      const { merged, conflicts } = mergeProjects(base, mine, theirs);
      expect(conflicts).toEqual([]);
      expect(errors(merged).filter((x) => !errors(base).includes(x)).join()).toMatch(/^reference:/);
      expect(historyProblems(merged)).toEqual([]);
    }
  });
});
