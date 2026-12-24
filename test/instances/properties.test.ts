// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { checksum } from '../../src/model/keys';
import { applyChanges, diff, revertChanges } from '../../src/webview/lib/diff';
import { allRevisions, edit, revisionSum } from '../../src/webview/lib/instances/edit';
import { compareForConsolidation, consolidate, KEEP_ENCODING, separate } from '../../src/webview/lib/instances/consolidate';
import { dropInterface, makeHardware, makeInterface, setHardware } from '../../src/webview/lib/instances/fromExisting';
import { instanceFindings } from '../../src/webview/lib/instances/findings';
import { repeatedRecordIds, toInstances } from '../../src/webview/lib/instances/form';
import { choosePublisher, install, publishDefinition, pinInterface, publishOutput, removeDevice, renameDevice, setValue, transmit, upgrade, wire } from '../../src/webview/lib/instances/installations';
import { addInterface, editDefinition, editInterface, release, removeRevision, reviseFrom } from '../../src/webview/lib/instances/revisions';
import { bindPaths, changeSource, subscribe, unsubscribe } from '../../src/webview/lib/instances/subscriptions';
import type { Edited, InstanceDesign, NewId, Setting } from '../../src/webview/lib/instances/types';
import { SETTINGS, type SettingValues } from '../../src/webview/lib/instances/values';
import { dice, done, giver, randomOld, sampleDesign, threeAdcs, withConfiguration, withHardware, type Dice } from './fixtures';

/**
 * Random edits of random projects. Every step is checked, whichever edit it was: an edit that breaks a promise is found
 * also when nobody thought of the case.
 */

type Step = { kind: string; result: Edited; target?: string };
const some = <T,>(r: Dice, xs: T[], or: T): T => (xs.length ? r.pick(xs) : or);
const VALUES: Record<Setting, (r: Dice) => SettingValues> = {
  address: (r) => ({ address: `0x${(256 + r.below(500)).toString(16)}`, ...(r.chance(0.3) ? { priority: r.below(8) } : {}) }),
  rate: (r) => ({ rateHz: 1 + r.below(200) }),
  layout: (r) => ({ payloadBytes: 1 + r.below(8) }),
};

/** Mostly sensible choices, and some that lead nowhere, so that refusals are tried as well. */
function step(d: InstanceDesign, r: Dice, newId: NewId, count: number): Step {
  const device = some(r, d.devices, undefined)?.id ?? 'none';
  const message = some(r, d.messages, undefined)?.id ?? 'none';
  const definition = some(r, d.definitions.flatMap((x) => x.revisions), undefined)?.id ?? 'none';
  const own = some(r, d.interfaces.flatMap((x) => x.revisions), undefined)?.id ?? 'none';
  const any = r.chance(0.6) ? definition : own;
  const transmission = some(r, d.realizations, undefined);
  const bus = r.pick(d.buses).id;
  const subscription = some(r, d.subscriptions, undefined)?.id ?? 'none';
  const pinned = some(r, d.devices.filter((x) => x.interfaceRevision), undefined);
  const input = some(r, d.interfaces.flatMap((x) => x.revisions).find((x) => x.id === d.devices.find((y) => y.id === device)?.interfaceRevision)?.inputs ?? [], undefined)?.id;
  const type = some(r, d.deviceTypes ?? [], undefined)?.id ?? 'none';
  const all: [string, () => Edited, string?][] = [
    ['edit definition', () => editDefinition(d, definition, (c) => {
      const e = some(r, c.encodings, undefined);
      if (r.chance(0.2)) c.name = `Name_${count}`;
      if (r.chance(0.2)) c.signalIds = c.signalIds.slice(1);
      if (e && r.chance(0.5)) for (const f of e.frames) f.rateHz = 1 + r.below(100);
      if (e && r.chance(0.3)) e.frames.push({ id: '', rateHz: 10, address: '0x10' });
      if (e && r.chance(0.3)) e.frames.splice(r.below(e.frames.length), 1);
      if (r.chance(0.2)) c.encodings.push({ id: '', frames: [{ id: '', rateHz: 1 }] });
      if (r.chance(0.1)) c.encodings.shift();
      return c;
    }, newId), definition],
    ['edit interface', () => editInterface(d, own, (c) => {
      if (r.chance(0.4)) c.outputs.push({ id: '', definition, required: r.chance(0.5), ports: ['CAN1'], encodings: [], configurable: SETTINGS.filter(() => r.chance(0.5)) });
      if (c.outputs.length && r.chance(0.3)) r.pick(c.outputs).configurable = SETTINGS.filter(() => r.chance(0.5));
      if (c.outputs.length && r.chance(0.2)) c.outputs.pop();
      if (c.outputs.length && r.chance(0.2)) Object.assign(r.pick(c.outputs), { definition, encodings: [] });
      if (r.chance(0.3)) c.inputs.push({ id: '', name: `Input ${count}`, accepts: [definition], required: r.chance(0.5), ports: [] });
      if (r.chance(0.1)) c.inputs.shift();
      return c;
    }, newId)],
    ['add interface', () => addInterface(d, { name: `Interface ${count}`, typeIds: [type], outputs: [], inputs: [] }, '1', newId)],
    ['release', () => release(d, any, 'A', '2026-12-24')],
    ['revise', () => reviseFrom(d, any, `${count}`, newId)],
    ['remove revision', () => removeRevision(d, any)],
    ['install', () => install(d, { name: `LRU ${r.chance(0.9) ? count : 1}`, title: '', typeId: type, interfaceRevision: own, diagram: { x: 0, y: 0 } }, newId)],
    ['upgrade', () => { const id = pinned?.id ?? device; return upgrade(d, [id], some(r, d.interfaces.find((x) => x.revisions.some((y) => y.id === pinned?.interfaceRevision))?.revisions ?? [], undefined)?.id ?? own, newId); }, pinned?.id ?? device],
    ['pin', () => pinInterface(d, device, own, newId), device],
    ['publish', () => publishOutput(d, pinned?.id ?? device, some(r, d.interfaces.flatMap((x) => x.revisions).flatMap((x) => x.outputs), undefined)?.id ?? 'none', newId)],
    ['choose publisher', () => choosePublisher(d, message, device)],
    ['publish definition', () => publishDefinition(d, device, definition, newId)],
    ['consolidate', () => {
      const x = { into: message, messages: [message, some(r, d.messages, undefined)?.id ?? 'none', some(r, d.messages, undefined)?.id ?? 'none'], ...(transmission && r.chance(0.5) ? { encodings: { [transmission.id]: KEEP_ENCODING } } : {}) };
      compareForConsolidation(d, x);
      return consolidate(d, x, newId);
    }],
    ['separate', () => separate(d, message, newId)],
    ['make interface', () => makeInterface(d, device, { name: `From ${count}`, label: '1', configurable: { [message]: ['address'] } }, newId), device],
    ['drop interface', () => dropInterface(d, pinned?.id ?? device), pinned?.id ?? device],
    ['make hardware', () => makeHardware(d, device, `Type ${count}`, newId, { P1: 'CAN' }), device],
    ['set hardware', () => setHardware(d, device, type, { P1: 'CAN1' }), device],
    ['transmit', () => transmit(d, message, { bus, ...(r.chance(0.5) ? { port: 'P1' } : {}) }, newId)],
    ['set value', () => { const s = r.pick(SETTINGS); return setValue(d, some(r, transmission?.frames ?? [], undefined)?.id ?? 'none', s, r.chance(0.8) ? VALUES[s](r) : undefined); }],
    ['wire', () => wire(d, device, 'P1', r.chance(0.8) ? bus : ''), device],
    ['rename', () => renameDevice(d, device, `Renamed ${r.below(20)}`), device],
    ['remove device', () => removeDevice(d, device), device],
    ['subscribe', () => subscribe(d, { messageId: message, device, ...(input ? { input } : {}) })],
    ['unsubscribe', () => unsubscribe(d, subscription)],
    ['change source', () => changeSource(d, subscription, message)],
    ['bind', () => bindPaths(d, subscription, transmission ? [{ realizationId: transmission.id, port: 'P1' }] : [])],
  ];
  const [kind, make, target] = r.pick(all);
  return { kind, result: make(), target };
}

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

const starts: [string, (r: Dice) => InstanceDesign][] = [
  ['the three LRUs', () => threeAdcs().d],
  ['the three LRUs before the release', () => threeAdcs({ released: false, configurable: ['address', 'rate', 'layout'] }).d],
  ['the LRUs with inputs', () => withConfiguration().d],
  ['the sample', () => withHardware(toInstances(sampleDesign()))],
  ['damaged projects', (r) => withHardware(toInstances(randomOld(r)))],
];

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
