// @vitest-environment node
import { expect, it } from 'vitest';
import { baselineDesign } from '../src/core/baselines';
import { openedPaths } from '../src/core/bindings/fixPaths';
import { compareDesigns } from '../src/core/changes';
import { runChecks } from '../src/core/checks';
import { defaultTemplate } from '../src/core/codeTemplates';
import { codegenBuses, generateHeader } from '../src/core/codegen';
import { tryRender } from '../src/core/jinja';
import { screenLabel } from '../src/core/places';
import { named } from '../src/core/stored/names';
import { opened } from '../src/core/stored/records';
import { loadReadOnly } from '../src/storage/readOnly';

/* Issue #387: the core works in plain Node, without a page. Only the files of the project are read by storage. */

it('opens a project, checks it, compares it with a baseline and generates its headers without a page', async () => {
  expect([typeof window, typeof document]).toEqual(['undefined', 'undefined']);

  const p = openedPaths(named(opened((await loadReadOnly('samples/puffin-p212/icd'))!.project)));
  expect(p.devices.length).toBeGreaterThan(10);

  const { findings } = runChecks(p);
  expect(findings.length).toBeGreaterThan(0);
  // Where to go to is data, which a page turns into an address.
  const places = findings.flatMap((f) => f.targets);
  expect(places.length).toBeGreaterThan(0);
  expect(places.filter((x) => screenLabel(x.screen) === x.screen)).toEqual([]);
  expect(JSON.parse(JSON.stringify(places))).toEqual(places);

  const before = baselineDesign(p, p.baselines[0].label)!;
  expect(compareDesigns(before, before)).toEqual([]);
  const after = { ...before, signals: before.signals.map((s, i) => (i ? s : { ...s, description: 'Another text' })) };
  expect(compareDesigns(before, after).length).toBe(1);

  const buses = codegenBuses(p);
  expect(buses.length).toBeGreaterThan(0);
  for (const bus of buses) for (const lang of ['c', 'cpp'] as const) {
    const { output, error } = tryRender(defaultTemplate(lang).text, { ...generateHeader(p, bus.name, lang, 'values').context });
    expect(error, bus.name).toBe('');
    expect(output, bus.name).toContain('#include');
  }
});
