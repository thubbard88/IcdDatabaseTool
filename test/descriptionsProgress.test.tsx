import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { designOfStored, kept } from '../src/storage/records';
import { sentBy } from '../src/webview/lib/descriptions/packings';
import { progressOf } from '../src/webview/lib/descriptions/progress';
import { currentRoute, navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { ADAHRS, CAS, described, installed } from './lruFirstFixture';

/* One line on the page of a description says how far it is (#374). */

const show = (p: Project, tab = 'overview') => { act(() => navigate('descriptions', undefined, { type: ADAHRS, tab })); return render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };
const line = () => screen.getByLabelText('Progress');
const links = () => within(line()).queryAllByRole('link').map((x) => x.textContent);
const without = (p: Project) => {
  for (const q of [p.signals, p.committed.signals]) Object.assign(q.find((x) => x.id === CAS)!, { min: undefined, max: undefined, range: undefined });
  return p;
};

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the progress of a description', () => {
  it('is one line, and asks for nothing where an uninstalled unit is complete', () => {
    show(described());
    expect(line().textContent).toBe('3 ports · Sends 2, all complete · Needs 2 · Signals with an encoding 12 of 12 · Supplier references none · No errors');
    // A supplier reference is optional: missing, it is no error and no link.
    expect(links()).toEqual([]);
    expect(line().querySelector('.error')).toBeNull();
  });

  it('is the same once the unit is installed', () => {
    show(described());
    const before = line().textContent;
    cleanup();
    show(installed());
    expect(line().textContent).toBe(before);
  });

  it('links a count to what it counts, and Back returns to the same place', () => {
    show(without(described()));
    expect(links()).toEqual(['Sends 2, 1 incomplete', '1 error']);
    fireEvent.click(within(line()).getByRole('link', { name: '1 error' }));
    const list = () => screen.getByRole('heading', { name: 'Errors' }).closest('section')!;
    expect(within(list()).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['AirData 1.0: [Calibrated Airspeed] has no range']);
    expect(currentRoute().target).toMatchObject({ tab: 'overview', show: 'errors' });
    act(() => { window.history.back(); window.dispatchEvent(new PopStateEvent('popstate')); });
    return vi.waitFor(() => {
      expect(currentRoute().target).toMatchObject({ type: ADAHRS, tab: 'overview' });
      expect(currentRoute().target!.show).toBeUndefined();
      expect(screen.queryByRole('heading', { name: 'Errors' })).toBeNull();
    });
  });

  it('counts a signal without bits, and a need without a message', () => {
    const p = described();
    const d = structuredClone(designOfStored(kept(p)));
    const [type, r] = [d.deviceTypes![0], d.interfaces[0].revisions[0]];
    const message = d.definitions[0].revisions[0];
    for (const e of message.encodings) for (const f of e.frames) if (f.layout) f.layout.fields = f.layout.fields.filter((x) => x.signalId !== CAS);
    r.inputs[0].accepts = [];
    const n = progressOf(p, type, r, sentBy(p, d, r, type));
    expect(n.signals - n.unencoded.length).toBe(11);
    expect(n.unencoded.map((x) => x.text)).toEqual(['[Calibrated Airspeed] has no bits']);
    expect(n.openNeeds.map((x) => x.id)).toEqual([r.inputs[0].id]);
  });
});
