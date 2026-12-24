import { designOf } from '../src/storage/migrate';
import { stored } from '../src/storage/names';
import { candidateOf, release } from '../src/webview/lib/baselines';
import type { Baseline, Project } from '../src/webview/model/types';
import { releasable } from './releaseFixture';

/** The example project without the messages that have no layout yet, so that every bus and LRU is ready. */
export function complete(): Project {
  const p = releasable();
  const realizations = p.realizations.filter((r) => !r.example).map((r) => ({ ...r, frames: r.frames.filter((f) => f.layout && f.code) })).filter((r) => r.frames.length || r.channels?.length);
  const kept = new Set(realizations.map((r) => r.messageId));
  const q = { ...p, realizations, messages: p.messages.filter((m) => kept.has(m.id)), roles: Object.fromEntries(Object.entries(p.roles).filter(([id]) => kept.has(id))) } as Project;
  return { ...q, committed: designOf(stored(q)) };
}

export function released(p: Project, label = '2.4'): { project: Project; baseline: Baseline } {
  const got = release(p, candidateOf(p), label, 'someone', '2026-05-06T07:08:09Z');
  if (got.error) throw new Error(got.error);
  return { project: got.project, baseline: got.project.baselines[0] };
}
