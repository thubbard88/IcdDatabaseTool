// @vitest-environment node
import { beforeEach, expect, it } from 'vitest';
import { Places } from '../src/extension/places';
import type { Location } from '../src/storage/location';

const at = (path: string): Location => ({ kind: 'folder', path });
const [A, B, C] = ['/a', '/b', '/c'].map(at);
const tick = () => new Promise((done) => setTimeout(done));

let named: Location | undefined;
let written: Location[];
let stayed: (Location | undefined)[];
let shown: boolean;
let location: Location | undefined;
let answers: ((moved: boolean) => void)[];
let holdWrite: Promise<void> | undefined;
let places: Places;

/** Stands in for the session host: each switch waits for its answer. */
const host = {
  get location() { return location; },
  switchTo: (to: Location | undefined) => new Promise<boolean>((done) => answers.push((moved) => { if (moved) location = to; done(moved); })),
};

beforeEach(() => {
  named = A; location = A; written = []; stayed = []; shown = true; answers = []; holdWrite = undefined;
  places = new Places(host, { named: () => named, write: async (to) => { await holdWrite; written.push(to); named = to; } }, () => shown, (to) => stayed.push(to));
});

it('writes the settings of the last choice only, however slow the first', async () => {
  const slow = places.moveTo(B);
  const last = places.moveTo(A);
  answers[1](true);
  expect(await last).toBe(true);
  answers[0](false);
  expect(await slow).toBe(false);
  expect(written).toEqual([A]);
});

it('does not write the settings of a place that the workbench has left again', async () => {
  let go = () => {};
  holdWrite = new Promise((done) => { go = done; });
  const first = places.moveTo(A);
  answers[0](true);
  await tick();
  const second = places.moveTo(B);
  answers[1](true);
  await tick();
  const third = places.moveTo(C);
  answers[2](true);
  await tick();
  go();
  expect(await Promise.all([first, second, third])).toEqual([true, false, true]);
  expect(written).toEqual([A, C]);
});

it('takes settings that go to B and back to A as a choice of A', async () => {
  named = B;
  const slow = places.settingsChanged(true);
  named = A;
  const back = places.settingsChanged(true);
  expect(answers).toHaveLength(2);
  answers[1](true);
  await back;
  answers[0](false);
  await slow;
  expect(stayed).toEqual([]);
});

it('says so when the place that the settings name was not opened', async () => {
  named = B;
  const change = places.settingsChanged(true);
  answers[0](false);
  await change;
  expect(stayed).toEqual([B]);
});

it('leaves a switch alone when another setting changes, and does nothing without a workbench', async () => {
  void places.moveTo(B);
  await places.settingsChanged(false);
  expect(answers).toHaveLength(1);
  shown = false;
  await places.settingsChanged(true);
  expect(answers).toHaveLength(1);
  expect(await places.moveTo(C)).toBe(true);
  expect(written).toEqual([C]);
});
