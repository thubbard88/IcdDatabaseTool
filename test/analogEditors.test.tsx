import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named } from '../src/storage/names';
import { referenceProblems } from '../src/storage/validate';
import { Shell } from '../src/webview/App';
import { addChannel } from '../src/webview/lib/analogEdit';
import { discardChanges, pendingItems } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { deviceUses, removeDevice } from '../src/webview/lib/deviceEdit';
import { changeId } from '../src/webview/lib/diff';
import { deleteMessage, messageReferences, takeOut } from '../src/webview/lib/editMessage';
import { deleteSignal, editSignal, formOf, replacementOf, replaceSignal, signalReferences } from '../src/webview/lib/editSignal';
import { formProblems } from '../src/webview/lib/newSignal';
import { signalById } from '../src/webview/lib/routing';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { A, analogProject, B, channelOf, editChannel, surfaceSignal, trimSignal } from './analogFixture';

/** The editors of signals, messages and devices know the records that name them on an analog link. */

const R = 'ICD-PHY-0308';
const M = 'ICD-MSG-0163';
const S = surfaceSignal.id;
const base = analogProject();
const form = (p: Project, id: string, change: object) => ({ ...formOf(signalById(p, id)!), ...change });
const open = (hash: string, p = base) => { window.location.hash = hash; return render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };
/** Nothing is left that names it but the analog channel. */
const onlyChannel = (p: Project, id: string): Project => ({ ...p, messages: p.messages.map((m) => ({ ...m, signalIds: m.signalIds.filter((x) => x !== id) })), mappings: p.mappings.filter((m) => m.signalId !== id) });

describe('replacing a signal on an analog channel', () => {
  it('takes the channel along, with every figure stated for it', () => {
    const before = JSON.stringify(base);
    const q = replaceSignal(base, S, form(base, S, { latencyMs: '7' }));
    const fresh = q.signals.at(-1)!;
    expect(fresh).toEqual({ ...surfaceSignal, id: fresh.id, latencyMs: 7, replaces: S });
    expect(channelOf(q, A)).toEqual({ ...channelOf(base, A), signalId: fresh.id });
    expect(channelOf(q, B)).toEqual(channelOf(base, B));
    expect(referenceProblems(q)).toEqual([]);
    const broken = (p: Project) => runChecks(p).findings.filter((f) => ['analog-shape', 'not-carried', 'retired-signal'].includes(f.rule)).map((f) => f.id);
    expect(broken(q)).toEqual(broken(base));
    expect(broken(q).join()).not.toContain(R);
    expect(named(fromFiles(toFiles(q)))).toEqual(q);
    expect(JSON.stringify(base)).toBe(before);
  });

  it('says that the channel follows, and that its scaling and accuracy were made for the old unit', () => {
    const mild = replacementOf(base, S, form(base, S, { latencyMs: '7' }))!;
    expect(mild.follows).toContain(`Analog channel of ${base.messages.find((m) => m.id === M)!.name} on ANA-SPL (${A})`);
    expect(mild.attention.join()).not.toContain('scaled for');
    const unit = replacementOf(base, S, form(base, S, { unit: 'rad' }))!.attention.join('\n');
    expect(unit).toMatch(new RegExp(`${A}\\) is still scaled for deg\\. Check its scaling\\.`));
    expect(unit).toContain(`Its accuracy, ±${surfaceSignal.accuracy}, was stated for deg.`);
  });

  it('can change its accuracy, which is part of the specification', () => {
    const x = replacementOf(base, S, form(base, S, { accuracy: '1' }))!;
    expect(x.spec).toEqual([{ label: 'Accuracy, plus or minus', before: String(surfaceSignal.accuracy), after: '1' }]);
    expect(replaceSignal(base, S, form(base, S, { accuracy: '1' })).signals.at(-1)!.accuracy).toBe(1);
    expect(formProblems(base, form(base, S, { accuracy: '0' })).accuracy).toMatch(/must be above zero/);
  });

  it('renames it in the text of a channel too', () => {
    const own = { ...base, signals: [...base.signals, { id: 'ICD-SIG-0900', name: '[Old]', type: 'float' as const }] };
    const p = editChannel(own, A, (c) => ({ ...c, description: 'Follows [Old] closely' }));
    expect(channelOf(editSignal(p, 'ICD-SIG-0900', form(p, 'ICD-SIG-0900', { name: 'Newer' })), A).description).toBe('Follows [Newer] closely');
  });
});

describe('deleting what an analog link uses', () => {
  it('is refused for a signal, with a link to its channel', () => {
    const p = onlyChannel(base, S);
    expect(signalReferences(p, S)).toEqual([{ text: expect.stringContaining(`(${A}) carries it`), screen: 'analog', param: 'ANA-SPL', target: { realization: R, channel: A } }]);
    expect(deleteSignal(p, S)).toBe(p);
    const free = editChannel(p, A, (c) => ({ ...c, signalId: trimSignal.id }));
    expect(signalById(deleteSignal(free, S), S)).toBeUndefined();
    open(`#/signals/${S}`, p);
    fireEvent.click(screen.getByRole('button', { name: 'Delete signal' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('link', { name: /analog channel of/ }));
    expect(screen.getByRole('link', { name: /^Analog I\/O/ }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByText(/is not in the project\./)).toBeNull();
  });

  it.each([['SPT-L', 'drives'], ['DCU', 'reads']])('is refused for %s, which only %s a channel', (id, does) => {
    const p: Project = {
      ...base, roles: {}, mappings: [], connectors: [], discreteLinks: [], buses: base.buses.map((b) => ({ ...b, settings: [] })),
      devices: base.devices.map((d) => (d.id === id ? { ...d, ports: [] } : d)),
    };
    expect(deviceUses(p, id)).toEqual([{ text: `It ${does} ${surfaceSignal.name} on analog link ANA-SPL (${A})`, screen: 'analog', param: A }]);
    expect(removeDevice(p, id)).toBe(p);
    const free = { ...p, realizations: p.realizations.filter((r) => r.id !== R) };
    expect(removeDevice(free, id).devices.some((d) => d.id === id)).toBe(false);
  });

  it('leads from a device to the channel', () => {
    open('#/devices/SPT-L');
    fireEvent.click(screen.getByRole('button', { name: 'Delete SPT-L' }));
    fireEvent.click(screen.getByRole('link', { name: new RegExp(`drives.*${A}|${A}`) }));
    expect(screen.getByRole('heading', { name: surfaceSignal.name })).toBeTruthy();
  });

  it('is refused for its message', () => {
    expect(messageReferences(base, M).map((x) => x.text)).toContain(`Realization ${R} puts it on ANA-SPL`);
    expect(deleteMessage(base, M)).toBe(base);
  });
});

describe('taking a signal out of a message on an analog link', () => {
  it('removes its channel, says so, and never gives the ID out again', () => {
    const out = takeOut(base, M, S)!;
    expect(out.channels).toEqual([`ANA-SPL (${A})`]);
    expect(out.lose).toEqual(['DCU']);
    const p = out.project;
    expect(p.realizations.find((r) => r.id === R)!.channels).toEqual([]);
    expect(p.removedIds).toHaveProperty(A);
    const again = { ...p, messages: p.messages.map((m) => (m.id === M ? { ...m, signalIds: [S] } : m)) };
    expect(addChannel(again, R, S).realizations.find((r) => r.id === R)!.channels![0].id).toBe(`${R}-A2`);
    expect(runChecks(p).findings.filter((f) => f.rule === 'analog-shape')).toEqual([]);
    // Discarded as a whole it is as it was.
    const back = discardChanges(p, pendingItems(p).flatMap((i) => i.changes.map(changeId)));
    expect([back.messages, back.realizations]).toEqual([base.messages, base.realizations]);
  });

  it('is asked first, on the page', () => {
    open(`#/messages/${M}`);
    fireEvent.click(screen.getByRole('button', { name: 'Change signals' }));
    fireEvent.click(screen.getByRole('button', { name: `Take ${surfaceSignal.name} out` }));
    expect(screen.getByRole('alertdialog').textContent).toContain(`Removes the analog channel on ANA-SPL (${A}), with every figure stated for it.`);
  });
});
