// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { checksum } from '../../src/model/keys';
import { applyChanges, diff, revertChanges } from '../../src/webview/lib/diff';
import { allRevisions, edit, revisionSum } from '../../src/webview/lib/instances/edit';
import { instanceFindings } from '../../src/webview/lib/instances/findings';
import { repeatedRecordIds } from '../../src/webview/lib/instances/form';
import { editDefinition, reviseFrom } from '../../src/webview/lib/instances/revisions';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { dice, done, giver, threeAdcs, withConfiguration } from './fixtures';
import { starts, step } from './randomEdits';

/**
 * Random edits of random projects. Every step is checked, whichever edit it was: an edit that breaks a promise is found
 * also when nobody thought of the case.
 */

const released = (d: InstanceDesign) => allRevisions(d).filter((x) => x.state === 'released');
/** Every record that is about one LRU: itself, what it publishes, sends and reads. */
const about = (d: InstanceDesign, id: string) => {
  const mine = new Set(d.messages.filter((m) => m.publisher === id).map((m) => m.id));
  return checksum([d.devices.find((x) => x.id === id), d.messages.filter((m) => mine.has(m.id)), d.realizations.filter((r) => mine.has(r.messageId)), d.mappings.filter((m) => m.device === id)]);
};
const reads = (d: InstanceDesign, id: string, but?: string) => {
  const theirs = new Set(d.messages.filter((m) => m.publisher === but).map((m) => m.id));
  return checksum(d.subscriptions.filter((s) => s.device === id && !theirs.has(s.messageId)));
};


describe('120 random edits, ten times over', () => {
  it.each(starts)('of %s keep every promise', (_name, start) => {
    const did = new Map<string, number>();
    for (let seed = 1; seed <= 10; seed++) {
      const r = dice(seed * 7919);
      const newId = giver(20000);
      let d = start(r);
      const twice = repeatedRecordIds(d);
      for (let i = 1; i <= 120; i++) {
        const was = checksum(d);
        const { kind, result, target } = step(d, r, newId, i);
        const at = `seed ${seed}, step ${i}, ${kind}`;
        const now = result.design;
        expect(checksum(d), `${at}: changes what it is given`).toBe(was);
        if (result.problems.length) { expect(now, at).toBe(d); continue; }
        did.set(kind, (did.get(kind) ?? 0) + 1);

        expect(repeatedRecordIds(now).filter((id) => !twice.includes(id)), `${at}: an ID twice`).toEqual([]);
        const after = new Map(released(now).map((x) => [x.id, checksum(x)]));
        for (const x of released(d)) expect(after.get(x.id), `${at}: ${x.id} is released`).toBe(checksum(x));
        for (const x of released(now)) expect(x.released!.checksum, at).toBe(revisionSum(x));

        if (kind === 'edit definition') {
          expect(checksum([now.devices, now.subscriptions, now.messages, now.interfaces, now.mappings]), `${at}: touches more than the definition`).toBe(checksum([d.devices, d.subscriptions, d.messages, d.interfaces, d.mappings]));
          const own = (x: InstanceDesign) => x.realizations.map((t) => [{ ...t, frames: 0 }, t.frames.filter((f) => Object.keys(f).some((k) => k !== 'id' && k !== 'of'))]);
          expect(checksum(own(now)), `${at}: touches what an LRU has set`).toBe(checksum(own(d)));
        }
        if (['upgrade', 'pin', 'wire', 'rename', 'remove device', 'make interface', 'drop interface', 'make hardware', 'set hardware'].includes(kind)) {
          for (const x of d.devices) if (x.id !== target) {
            expect(about(now, x.id), `${at}: touches ${x.id}`).toBe(about(d, x.id));
            expect(reads(now, x.id, target), `${at}: what ${x.id} reads`).toBe(reads(d, x.id, target));
          }
        }
        d = now;
      }
      instanceFindings(d);
    }
    // Otherwise this would prove nothing: what was refused every time was not tried.
    expect([...did.keys()].sort()).toEqual(expect.arrayContaining(['edit definition', 'install', 'pin', 'release', 'rename', 'revise', 'set value', 'subscribe', 'transmit', 'upgrade', 'wire']));
  }, 120_000);
});

it('a commit of any random edit can be applied and undone', () => {
  const r = dice(4242);
  const newId = giver(20000);
  let d = withConfiguration().d;
  for (let i = 1; i <= 300; i++) {
    const now = step(d, r, newId, i).result.design;
    const changes = diff(d, now);
    expect(checksum(applyChanges(d, changes, now)), `step ${i}`).toBe(checksum(now));
    expect(checksum(revertChanges(now, changes)), `step ${i}`).toBe(checksum(d));
    d = now;
  }
}, 60_000);

it('nothing that a function returns can be used to change a released revision', () => {
  const s = threeAdcs();
  const content = s.d.definitions[0].revisions[0];
  const was = checksum(content);
  const d = done(reviseFrom(s.d, s.definition, '1.3', s.newId));
  d.definitions[0].revisions[1].encodings[0].frames[0].rateHz = 1;
  editDefinition(s.d, s.definition, (c) => { c.encodings[0].frames[0].rateHz = 1; return c; }, s.newId);
  expect(checksum(content)).toBe(was);
  expect(checksum(d.definitions[0].revisions[0])).toBe(was);
});

it('an edit that does not ask whether a revision is released is refused all the same', () => {
  const s = threeAdcs();
  const careless = [
    edit(s.d, (next) => { next.definitions[0].revisions[0].encodings[0].frames[0].rateHz = 1; }),
    edit(s.d, (next) => { next.interfaces[0].revisions[0].state = 'working'; }),
    edit(s.d, (next) => { next.definitions = []; }),
  ];
  for (const x of careless) { expect(x.problems).toEqual([expect.stringContaining('is released')]); expect(x.design).toBe(s.d); }
});
