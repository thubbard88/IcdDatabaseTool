// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { designOfStored, keptToShow } from '../../src/core/stored/records';
import { OneInterface } from '../../src/webview/components/instances/Interfaces';
import { FLIGHT } from '../../src/core/bindings/resolve/bind';
import { pathsOfLru } from '../../src/core/bindings/paths';
import { editRecords, projectWith } from '../../src/core/editRecords';
import { upgrade } from '../../src/core/instances/installations';
import { editDefinition, editInterface, releaseAll, reviseFrom } from '../../src/core/instances/revisions';
import { compareRevisions } from '../../src/core/instances/revisionCompare';
import { trialIds } from '../../src/core/instances/sharedEdit';
import { touchedBy } from '../../src/core/instances/touched';
import type { Edited, InstanceDesign, NewId } from '../../src/core/instances/types';
import { useInstances } from '../../src/webview/model/instances';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/core/model/types';
import { ADAHRS_NAMES, CAS, installed } from '../lruFirstFixture';
import { done, giver } from './fixtures';

/* Issue #326: before a supplier revision is taken, what it touches is listed, and only the chosen LRUs move. */

afterEach(cleanup);

const newId = giver(70000);
const designOf = (p: Project) => designOfStored(keptToShow(p));
const run = (p: Project, edit: (d: InstanceDesign, id: NewId) => Edited): Project => {
  const { project, result } = editRecords(p, edit);
  expect(result.problems).toEqual([]);
  return project;
};

/**
 * The walkthrough, step 5: the aircraft needs airspeed at 50 Hz. A supplier revision 1.1 sends its word at 25 Hz, and can
 * take the pitot heat bit out of the status word. `accepted`: whether the FCCs can read the new revision.
 */
function revised({ accepted = true, drop = false } = {}) {
  let p = installed();
  const start = designOf(p);
  const [air] = start.definitions[0].revisions;
  const [sends, reads] = start.interfaces.map((x) => x.revisions[0]);
  p = run(p, (d) => releaseAll(d, [...d.definitions.map((x) => x.revisions[0].id), sends.id], 'A. Reviewer', '2026-12-25'));
  p = run(p, (d) => reviseFrom(d, air.id, '1.1', newId));
  p = run(p, (d) => reviseFrom(d, sends.id, '1.1', newId));
  const next = designOf(p).definitions[0].revisions[1].id;
  const own = designOf(p).interfaces[0].revisions[1].id;
  p = run(p, (d) => editDefinition(d, next, (c) => {
    for (const f of c.encodings.flatMap((e) => e.frames)) {
      if (f.signalIds?.includes(CAS)) f.rateHz = 25;
      const heat = d.signals.find((s) => s.name === '[Pitot Heat On]')!.id;
      if (drop && f.signalIds?.includes(heat)) { f.signalIds = f.signalIds.filter((x) => x !== heat); f.layout!.fields = f.layout!.fields.filter((x) => x.signalId !== heat); }
    }
    return c;
  }, newId));
  p = run(p, (d) => editInterface(d, own, (c) => ({ ...c, outputs: c.outputs.map((o) => (o.definition === air.id ? { ...o, definition: next } : o)) }), newId));
  if (accepted) p = run(p, (d) => editInterface(d, reads.id, (c) => ({ ...c, inputs: c.inputs.map((i) => ({ ...i, accepts: [...i.accepts, next] })) }), newId));
  // The aircraft needs 50 Hz. A software variable and a signal binding on every path of every LRU.
  const d = designOf(p);
  p = projectWith(p, { ...d, signals: d.signals.map((s) => (s.id === CAS ? { ...s, rateHz: 50 } : s)) });
  const paths = p.devices.flatMap((x) => pathsOfLru(p, x.id).flatMap((v) => v.paths));
  const at = (x: (typeof paths)[number]) => ({ device: x.device, signalId: x.signalId, ...(x.subscriptionId === undefined ? {} : { subscriptionId: x.subscriptionId }), frameId: x.frameId, ...(x.port === undefined || x.subscriptionId === undefined ? {} : { port: x.port }) });
  p = {
    ...p, signalBindings: paths.map((x, i) => ({ ...at(x), id: `ICD-BND-${i}`, target: FLIGHT, path: `fcs.v${i}` })),
  };
  return { p, air, sends, next, own };
}
const idOf = (p: Project, name: string) => p.devices.find((x) => x.id === name)!.uid ?? name;
const take = (p: Project, own: string, ...names: string[]) => projectWith(p, done(upgrade(designOf(p), names.map((n) => idOf(p, n)), own, trialIds())));

/** Everything the records say of one LRU. */
const recordsOf = (p: Project, name: string) => {
  const d = designOf(p);
  const id = idOf(p, name);
  const messages = d.messages.filter((m) => m.publisher === id);
  const mine = new Set(messages.map((m) => m.id));
  return JSON.stringify([
    d.devices.find((x) => x.id === id), messages, d.realizations.filter((r) => mine.has(r.messageId)),
    d.subscriptions.filter((s) => s.device === id || mine.has(s.messageId)), d.mappings.filter((x) => x.device === id), p.signalBindings!.filter((x) => x.device === id),
  ]);
};

describe('what an upgrade touches', () => {
  it('lists the chosen LRU and those that read it, with the paths that fall short, and no other ADAHRS', () => {
    const { p, own } = revised();
    const all = touchedBy(p, take(p, own, 'ADAHRS-L'), [idOf(p, 'ADAHRS-L')]);
    expect(all.map((x) => x.name)).toEqual(['ADAHRS-L', 'FCC-A', 'FCC-B', 'FCC-C', 'FCC-D']);
    const [adc, fcc] = all;
    const airspeed = adc.paths.filter((x) => x.flagged);
    expect(airspeed).toHaveLength(1);
    expect(airspeed[0].text).toContain('Sends [Calibrated Airspeed]');
    expect(airspeed[0].values[0]).toBe('Send rate: 50 Hz → 25 Hz. Does not meet the need: slower than 50 Hz.');
    expect(fcc.paths.filter((x) => x.flagged).map((x) => x.text.split(' in ')[0])).toEqual(['Receives [Calibrated Airspeed]']);
    // Only what comes from ADAHRS-L: six signals, not those of the other two.
    expect(fcc.paths).toHaveLength(6);
    expect(fcc.bindings).toHaveLength(6);
    expect(all.flatMap((x) => [...x.unavailable, ...x.bindings.filter((b) => b.aside)])).toEqual([]);
  });

  it('names the subscriptions that would no longer be available, by the rule that decides it', () => {
    const { p, own } = revised({ accepted: false });
    const fcc = touchedBy(p, take(p, own, 'ADAHRS-L'), [idOf(p, 'ADAHRS-L')]).find((x) => x.name === 'FCC-A')!;
    expect(fcc.unavailable).toEqual([expect.stringContaining('No need of FCC-A accepts AirData 1.1')]);
  });

  it('names the bindings that would be set aside', () => {
    const { p, own } = revised({ drop: true });
    const all = touchedBy(p, take(p, own, 'ADAHRS-L'), [idOf(p, 'ADAHRS-L')]);
    const adc = all.find((x) => x.name === 'ADAHRS-L')!;
    expect(adc.bindings.filter((x) => x.aside).map((x) => x.text)).toEqual([expect.stringContaining('[Pitot Heat On]')]);
    expect(adc.paths.filter((x) => x.state === 'goes')).toHaveLength(1);
  });

  it('leaves the LRUs that were not chosen byte for byte as they are', () => {
    const { p, own } = revised();
    const after = take(p, own, 'ADAHRS-L');
    for (const name of ADAHRS_NAMES.slice(1)) expect(recordsOf(after, name)).toBe(recordsOf(p, name));
    expect(recordsOf(after, 'ADAHRS-L')).not.toBe(recordsOf(p, 'ADAHRS-L'));
  });
});

describe('two revisions side by side', () => {
  it('tells meaning apart from packing', () => {
    const { p, sends, own } = revised({ drop: true });
    const d = designOf(p);
    const [a, b] = [sends.id, own].map((id) => d.interfaces[0].revisions.find((r) => r.id === id)!);
    const { revisions, meaning, packing } = compareRevisions(d, a, b);
    expect(revisions).toEqual(['AirData 1.0 becomes AirData 1.1.']);
    expect(meaning).toEqual([]);
    expect(packing).toContain('AirData, ARINC 429, label 206: rate 50 Hz becomes 25 Hz.');
    expect(packing).toContain('AirData, ARINC 429, label 270: [Pitot Heat On] has no bits any more.');
  });
});

let store: ReturnType<typeof useProject>;
function Screen() {
  store = useProject();
  const view = useInstances();
  const owner = view.design.interfaces[0];
  return <OneInterface view={view} owner={owner} onRevision={() => {}} onGone={() => {}} arrive={false} />;
}

describe('Upgrade LRUs on a description', () => {
  it('previews, takes the revision for the chosen LRU only, and one Undo takes it back whole', () => {
    const { p } = revised();
    render(<ProjectProvider initial={p}><Screen /></ProjectProvider>);
    const start = store.project;
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade LRUs' }));
    fireEvent.click(screen.getByRole('checkbox', { name: ADAHRS_NAMES[0] }));
    // What does not change has no block of its own (review point 11).
    const differs = within(screen.getByRole('region', { name: 'Changes from 1.0 to 1.1' }));
    expect(differs.getByText('Only the packing of what is sent changes, not its meaning.')).toBeTruthy();
    expect(differs.queryByText(/no change/)).toBeNull();
    const list = within(screen.getByRole('region', { name: 'Installed LRUs touched' }));
    expect(list.getByText('Installed LRUs touched: 5')).toBeTruthy();
    // Folded until it is asked for.
    expect(list.queryByText(/Does not meet the need/)).toBeNull();
    const row = list.getByText('FCC-A').closest('details')!;
    act(() => { row.open = true; fireEvent(row, new Event('toggle')); });
    expect(list.getByText(/slower than 50 Hz/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade 1 LRU' }));
    const on = () => ADAHRS_NAMES.map((n) => designOf(store.project).devices.find((x) => x.name === n || x.id === idOf(store.project, n))!.interfaceRevision);
    expect(new Set(on()).size).toBe(2);
    expect(on()[1]).toBe(on()[2]);
    expect(store.edits).toBe(1);
    act(() => store.undo());
    expect(store.project).toBe(start);
  });
});
