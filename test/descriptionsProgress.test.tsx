import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { designOfStored, kept, withDesign } from '../src/storage/records';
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
/** Those that ask for something: they open the list of it. */
const asking = () => within(line()).queryAllByRole('link').filter((x) => x.getAttribute('href')!.includes('show=')).map((x) => x.textContent);
const without = (p: Project) => {
  for (const q of [p.signals, p.committed.signals]) Object.assign(q.find((x) => x.id === CAS)!, { min: undefined, max: undefined, range: undefined });
  return p;
};

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the progress of a description', () => {
  it('is one line, and asks for nothing where an uninstalled unit is complete', () => {
    show(described());
    expect(line().textContent).toBe('3 ports · Sends 2, all complete · Needs 2 · Signals with an encoding 12 of 12 · Supplier references none · Nothing missing');
    // Each count goes to the place that it counts (#381). A supplier reference is optional: none is stated, and that is not counted as missing.
    expect(links()).toEqual(['3 ports', 'Sends 2, all complete', 'Needs 2', 'Signals with an encoding 12 of 12']);
    expect(within(line()).getAllByRole('link').map((x) => /tab=(\w+)/.exec(x.getAttribute('href')!)?.[1])).toEqual(['ports', 'sends', 'needs', 'sends']);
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
    expect(asking()).toEqual(['Sends 2, 1 incomplete', '1 thing missing']);
    fireEvent.click(within(line()).getByRole('link', { name: '1 thing missing' }));
    const list = () => screen.getByRole('heading', { name: 'What is missing' }).closest('section')!;
    expect(within(list()).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['AirData 1.0: [Calibrated Airspeed] has no range']);
    expect(currentRoute().target).toMatchObject({ tab: 'overview', show: 'missing' });
    act(() => { window.history.back(); window.dispatchEvent(new PopStateEvent('popstate')); });
    return vi.waitFor(() => {
      expect(currentRoute().target).toMatchObject({ type: ADAHRS, tab: 'overview' });
      expect(currentRoute().target!.show).toBeUndefined();
      expect(screen.queryByRole('heading', { name: 'What is missing' })).toBeNull();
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

  it('says what is missing wherever a message is incomplete, or has no port', () => {
    const of = (change: (d: ReturnType<typeof designOfStored>) => void) => {
      const p = described();
      const d = structuredClone(designOfStored(kept(p)));
      change(d);
      const q = withDesign(p, d);
      const r = d.interfaces[0].revisions[0];
      return progressOf(q, d.deviceTypes![0], r, sentBy(q, d, r, d.deviceTypes![0]));
    };
    // The packing for CAN has no layout, and the message goes out at the ARINC 429 port alone.
    const n = of((d) => { d.interfaces[0].revisions[0].outputs[0].ports = ['A429-TX1']; delete d.definitions[0].revisions[0].encodings[1].frames[0].layout; });
    expect(n.incomplete).toBe(1);
    expect(n.missing.length).toBeGreaterThan(0);
    expect(of((d) => { d.interfaces[0].revisions[0].outputs[0].ports = []; }).missing.map((x) => x.text)).toContain('no port chosen');
  });

  it('keeps the needs out of the list of what the messages lack', () => {
    show(without(open()), 'overview');
    expect(asking()).toEqual(['Sends 2, 1 incomplete', 'Needs 2, 1 without a message or port', '2 things missing']);
    fireEvent.click(within(line()).getByRole('link', { name: 'Sends 2, 1 incomplete' }));
    expect(within(screen.getByRole('heading', { name: 'What the messages lack' }).closest('section')!).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['AirData 1.0: [Calibrated Airspeed] has no range']);
  });

  /** The first need has no message, and nothing else is missing. */
  const open = () => {
    const p = described();
    const d = structuredClone(designOfStored(kept(p)));
    d.interfaces[0].revisions[0].inputs[0].accepts = [];
    return withDesign(p, d);
  };
  it('lists the needs that are open, and counts them as missing', () => {
    show(open(), 'ports');
    expect(asking()).toEqual(['Needs 2, 1 without a message or port', '1 thing missing']);
    const items = (title: string) => within(screen.getByRole('heading', { name: title }).closest('section')!).getAllByRole('listitem').map((x) => x.textContent);
    fireEvent.click(within(line()).getByRole('link', { name: '1 thing missing' }));
    expect(items('What is missing')).toEqual(['Baro correction: no message chosen']);
    fireEvent.click(within(line()).getByRole('link', { name: 'Needs 2, 1 without a message or port' }));
    expect(items('Needs without a message or port')).toEqual(['Baro correction: no message chosen']);
    expect(currentRoute().target).toMatchObject({ tab: 'needs', show: 'open-needs' });
    expect(screen.getByRole('button', { name: 'Needs' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('heading', { name: 'Needs without a message or port' })).toBeNull();
    expect(currentRoute().target).toMatchObject({ tab: 'needs' });
  });

  it('leads to where a thing is entered, and the way back is to the same list', async () => {
    show(without(described()), 'sends');
    fireEvent.click(within(line()).getByRole('link', { name: '1 thing missing' }));
    const link = () => within(screen.getByRole('heading', { name: 'What is missing' }).closest('section')!).getByRole('link');
    fireEvent.click(link());
    expect(currentRoute().screen).toBe('signals');
    fireEvent.click(screen.getByRole('button', { name: /Back to the description/ }));
    await vi.waitFor(() => expect(currentRoute().target).toMatchObject({ type: ADAHRS, tab: 'sends', show: 'missing' }));
    expect(link().textContent).toContain('has no range');
  });
});
