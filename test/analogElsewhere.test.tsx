import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named, stored } from '../src/storage/names';
import { designOf } from '../src/storage/migrate';
import { Shell } from '../src/webview/App';
import { addAnalogLink, addChannel, removeAnalogLink, removeChannel } from '../src/webview/lib/analogEdit';
import { emptyRealization, openBuses, proposeAssignment } from '../src/webview/lib/autoAssign';
import { addBus } from '../src/webview/lib/busEdit';
import { busLoad } from '../src/webview/lib/busLoad';
import { commitChanges, pendingChanges, pendingItems } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { changeId } from '../src/webview/lib/diff';
import { resolveSelection } from '../src/webview/lib/frameSelection';
import { carriesFrames, notAssessed } from '../src/webview/lib/framing';
import { impactOf } from '../src/webview/lib/impact';
import { linesFor } from '../src/webview/lib/philosophy';
import { remove, removalOf } from '../src/webview/lib/removeRealization';
import { busByName } from '../src/webview/lib/routing';
import { usedIds } from '../src/webview/lib/usedIds';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { A, analogProject, surfaceSignal } from './analogFixture';

/** What the rest of the workbench makes of a realization that has channels and no frames. */

const R = 'ICD-PHY-0308';
const M = 'ICD-MSG-0163';
const base = analogProject();
const commit = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'why', author: 'reviewer', date: '2026-01-02T03:04:05Z' });
const open = (hash: string, p = base) => { window.location.hash = hash; return render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };
const channels = (p: Project) => p.realizations.find((r) => r.id === R)?.channels?.map((c) => c.id);

describe('removing the realization of an analog link', () => {
  it('says which channels and signals go, and who loses them', () => {
    expect(removalOf(base, R)).toMatchObject({ frames: [], channels: [{ id: A }], lose: ['DCU'], dropped: [surfaceSignal.name] });
    // The same signal in a frame as well: the receiver still gets it there.
    const both: Project = { ...base, realizations: [...base.realizations, { id: 'ICD-PHY-0900', messageId: M, bus: 'CAN-A', title: '', frames: [{ id: 'F', rateHz: 100, payloadBytes: 2 }] }] };
    expect(removalOf(both, R)!.dropped).toEqual([]);
    expect(removalOf(both, 'ICD-PHY-0900')!.dropped).toEqual([]);
  });

  it('is asked in words that fit, and done', () => {
    open(`#/messages/${M}`);
    fireEvent.click(screen.getByRole('button', { name: 'Remove realization' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain(`1 analog channel, with every figure stated for it: ${surfaceSignal.name} (${A})`);
    expect(dialog.textContent).toContain(`${R} and its channel ID are never used again.`);
    expect(dialog.textContent).not.toMatch(/frame/i);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm removal' }));
    expect(screen.queryByRole('region', { name: 'Analog channels' })).toBeNull();
  });

  it('reaches its receivers in the impact, with no bus load', () => {
    const p = remove(base, R);
    const rows = impactOf(p, pendingItems(p)).rows.filter((r) => r.route === 'Removed');
    expect(rows.map((r) => r.device).sort()).toEqual(['DCU', 'SPT-L']);
    expect(rows.every((r) => r.before!.loadText === 'no bus load')).toBe(true);
  });
});

describe('IDs of analog records are never reused', () => {
  const link = { messageId: M, name: 'ANA-NEW', quantity: 'voltage', wiring: 'differential', source: 'direct', receivers: [{ device: 'DCU', kind: 'converter' }] } as const;
  const second = 'ICD-SIG-0660';
  const two: Project = (() => {
    const p: Project = { ...base, messages: base.messages.map((m) => (m.id === M ? { ...m, signalIds: [...m.signalIds, second] } : m)) };
    return { ...p, committed: designOf(stored(p)) };
  })();

  it('for a channel removed before it was committed, after it, or in an earlier baseline', () => {
    const added = addChannel(two, R, second);
    expect(channels(added)).toEqual([A, `${R}-A2`]);
    for (const step of [(p: Project) => p, commit]) {
      const later = named(fromFiles(toFiles(step(removeChannel(step(added), `${R}-A2`)))));
      expect(channels(later)).toEqual([A]);
      expect(channels(addChannel(later, R, second))).toEqual([A, `${R}-A3`]);
    }
    const { removedIds: _none, ...later } = commit(removeChannel(commit(added), `${R}-A2`));
    expect(usedIds(later)).toContain(`${R}-A2`);
    expect(usedIds({ ...later, history: [] })).not.toContain(`${R}-A2`);
    expect(usedIds({ ...later, history: [], baselines: [{ label: '9', state: 'Released', snapshot: designOf(added) }] })).toContain(`${R}-A2`);
  });

  it('for a link, its realization and its channels', () => {
    const p = addAnalogLink(base, { ...link, receivers: [...link.receivers] });
    const [bus, real] = [p.buses.at(-1)!, p.realizations.at(-1)!];
    expect([bus.id, real.id, real.channels![0].id]).toEqual(['ICD-BUS-100000', 'ICD-PHY-100000', 'ICD-PHY-100000-A1']);
    const gone = removeAnalogLink(removeChannel(p, real.channels![0].id), 'ANA-NEW');
    expect(gone.buses).toHaveLength(base.buses.length);
    expect(addBus(gone, 'CAN-X', 'CAN').buses.at(-1)!.id).toBe('ICD-BUS-100001');
    expect(emptyRealization(gone, M, 'CAN-A', 10).id).toBe('ICD-PHY-100001');
  });

  it('and nothing is changed in place', () => {
    const before = JSON.stringify(base);
    const p = addAnalogLink(base, { ...link, receivers: [...link.receivers] });
    removeAnalogLink(removeChannel(removeChannel(p, A), 'ICD-PHY-100000-A1'), 'ANA-NEW');
    remove(base, R);
    expect(JSON.stringify(base)).toBe(before);
  });
});

describe('what reads frames or a bit rate', () => {
  const bus = busByName(base, 'ANA-SPL')!;

  it('gives an analog link no load, and no complaint about a bit rate', () => {
    expect(carriesFrames(bus)).toBe(false);
    expect(notAssessed(bus)).toBe('ANA-SPL carries no frames');
    expect(busLoad(base, bus)).toMatchObject({ pct: 0, over: false, rows: [] });
    const r = runChecks(base);
    expect(JSON.stringify([...r.findings, ...r.unassessed].filter((x) => x.item === 'ANA-SPL'))).toBe('[]');
  });

  it('offers it to no frame', () => {
    expect(openBuses(base, M).map((b) => b.name)).not.toContain('ANA-SPL');
    expect(proposeAssignment(base, M, { replace: true }).realizations.map((r) => r.realization.bus)).not.toContain('ANA-SPL');
  });

  it('finds the realization that carries a signal on a channel', () => {
    const at = resolveSelection(base, base.messages.find((m) => m.id === M)!, { signal: surfaceSignal.id });
    expect(at.missing).toBeUndefined();
    expect(at.realization!.id).toBe(R);
  });

  it('words its rate, delay and layers as those of an analog signal', () => {
    expect(linesFor(base, surfaceSignal.id)!.physical[0].text).toMatch(/^ANA-SPL: converted \d+ times a second/);
    open('#/devices/SPT-L');
    expect(within(screen.getByRole('main')).getAllByText('Continuous').length).toBeGreaterThan(0);
  });
});

it('an empty project says what an analog link needs first', () => {
  open('#/analog', emptyProject());
  expect(screen.getByRole('heading', { name: 'No analog links yet' })).toBeTruthy();
  expect(screen.getAllByText(/An analog link carries the numeric signals/)).toHaveLength(1);
});

it('finds messages by the analog link they are on', () => {
  open(`#/messages/${M}`, sampleProject());
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search messages' }), { target: { value: 'ana-spl' } });
  expect(screen.getByText('1 of 8 messages found')).toBeTruthy();
});
