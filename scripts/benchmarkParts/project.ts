import { manyDevices } from '../../test/largeProject';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { historyProblems } from '../../src/core/commits';
import { changeId } from '../../src/core/diff';
import type { Project } from '../../src/core/model/types';
import { designOf } from '../../src/core/stored/migrate';
import { stored } from '../../src/core/stored/names';

/** The invented projects that the benchmark measures with. */
export interface Size { devices: number; buses: number; signals: number; commits: number }
export const LARGE: Size = { devices: 300, buses: 60, signals: 10_000, commits: 1000 };
export const SMALL: Size = { devices: 40, buses: 10, signals: 1000, commits: 100 };

export const describe = (p: Project, i: number, description: string): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
export const commit = (p: Project, n: number): Project => commitChanges(p, pendingChanges(p).map(changeId), { message: `Commit ${n}`, author: 'Test Engineer', date: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString() });

export function makeProject({ devices, buses, signals, commits }: Size): Project {
  const all = manyDevices(devices, buses, signals);
  // A commit compares the whole design. So most are made on the ten signals they are about, and only the last on all:
  // as many as the check of the history looks at with their checksums.
  const LAST = 30;
  const based = (p: Project): Project => ({ ...p, committed: designOf(stored(p)) as Project['committed'] });
  const go = (p: Project, from: number, to: number) => { let q = p; for (let n = from; n <= to; n++) q = commit(describe(q, n % 10, `Edit ${n}`), n); return q; };
  const few = go(based({ ...all, signals: all.signals.slice(0, 10), messages: [], realizations: [], roles: {}, mappings: [] }), 1, commits - LAST);
  const whole = go(based({ ...all, signals: [...few.signals, ...all.signals.slice(10)], history: few.history }), commits - LAST + 1, commits);
  if (whole.history.length !== commits || pendingChanges(whole).length || historyProblems(whole).length) throw new Error('The project was not made as intended.');
  return whole;
}
