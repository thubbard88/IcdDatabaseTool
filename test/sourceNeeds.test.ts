// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/core/model/types';
import { removeSourceNeed, setSourceNeed, sourceNeedOf, sourceNeedProblems, type SourceNeedFields } from '../src/core/sourceNeeds';
import { redundantExample } from '../src/webview/model/sampleRedundant';

/* The record of how many independent sources an LRU needs (issue #406, section 1 of docs/design/source-loss.md). */

const p = redundantExample();
const signal = p.signals[0].id;
const [reader, other, third] = p.devices;
const need = (more: Partial<SourceNeedFields> = {}): SourceNeedFields => ({ signalId: signal, receiver: reader.id, nominal: 3, minimum: 2, ...more });
const made = (q: Project, f: SourceNeedFields) => { const r = setSourceNeed(q, f); if (r.refused !== undefined) throw new Error(r.refused); return r; };

describe('entering a need', () => {
  it('has an ID made of the signal and the LRU, and says only what was chosen', () => {
    const { project, id } = made(p, need());
    expect(id).toBe(`ICD-SRC-${signal.slice(8)}-${reader.uid!.slice(8)}`);
    expect(project.sourceNeeds).toEqual([{ id, signalId: signal, receiver: reader.uid, nominal: 3, minimum: 2 }]);
    expect(p.sourceNeeds).toBeUndefined();
    // By name and by permanent ID it is the same LRU.
    expect(made(project, need({ receiver: reader.uid! })).project).toBe(project);
    expect(sourceNeedOf(project, signal, reader.id)).toBe(project.sourceNeeds![0]);
    expect(sourceNeedOf(project, signal, reader.uid!)).toBe(project.sourceNeeds![0]);
  });
  it('takes the place of the one that is there, and leaves a list by ID', () => {
    const two = made(made(p, need({ receiver: other.id })).project, need());
    expect(two.project.sourceNeeds!.map((n) => n.id)).toEqual(two.project.sourceNeeds!.map((n) => n.id).sort());
    const eased = made(two.project, need({ minimum: 1, separateBuses: true, losses: ['bus', 'lru'] })).project;
    expect(eased.sourceNeeds).toHaveLength(2);
    expect(sourceNeedOf(eased, signal, reader.id)).toMatchObject({ minimum: 1, separateBuses: true, losses: ['lru', 'bus'] });
  });
  it('writes one form for one meaning: all kinds of loss is no list, no kind is an empty one, and not asked is not there', () => {
    const [n] = made(p, need({ losses: ['connection', 'bus', 'lru'], separateBuses: false, own: [] })).project.sourceNeeds!;
    expect(Object.keys(n)).toEqual(['id', 'signalId', 'receiver', 'nominal', 'minimum']);
    expect(made(p, need({ losses: [] })).project.sourceNeeds![0].losses).toEqual([]);
  });
  it('keeps who makes the value itself, by permanent ID and with the reason', () => {
    const { project } = made(p, need({ own: [{ device: other.id, reason: ' Has its own probe. ' }] }));
    expect(project.sourceNeeds![0].own).toEqual([{ device: other.uid, reason: 'Has its own probe.' }]);
  });
  it.each<[string, Partial<SourceNeedFields>, string]>([
    ['a signal that is not there', { signalId: 'ICD-SIG-9999' }, 'signalId'], ['an LRU that is not there', { receiver: 'Nobody' }, 'receiver'],
    ['no sources', { nominal: 0, minimum: 1 }, 'nominal'], ['half a source', { nominal: 2.5 }, 'nominal'], ['a minimum of none', { minimum: 0 }, 'minimum'], ['more left than there were', { minimum: 4 }, 'minimum'], ['not a number', { minimum: NaN }, 'minimum'],
    ['an unknown kind of loss', { losses: ['power' as 'bus'] }, 'losses'], ['no reason', { own: [{ device: other.id, reason: ' ' }] }, 'own'], ['the receiver itself', { own: [{ device: reader.id, reason: 'x' }] }, 'own'],
    ['one LRU twice', { own: [{ device: other.id, reason: 'x' }, { device: other.uid!, reason: 'y' }] }, 'own'], ['an unknown LRU that makes it', { own: [{ device: 'Nobody', reason: 'x' }, { device: third.id, reason: 'y' }] }, 'own'],
  ])('refuses %s', (_what, more, field) => {
    expect(Object.keys(sourceNeedProblems(p, need(more)))).toEqual([field]);
    expect(setSourceNeed(p, need(more)).refused).toBe(Object.values(sourceNeedProblems(p, need(more)))[0]);
  });
});

it('takes the last need out and leaves the project as it was before there was one', () => {
  const { project, id } = made(p, need());
  const out = removeSourceNeed(project, id);
  expect(out.project).toEqual(p);
  expect('sourceNeeds' in out.project!).toBe(false);
  expect(removeSourceNeed(p, id).refused).toBe('That need is not there any more.');
});
