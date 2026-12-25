import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { detachDevice } from '../src/webview/lib/busEdit';
import { pathsTo } from '../src/webview/lib/connections';
import { unsubscribeAll } from '../src/webview/lib/designEdits';
import { installType, saveType } from '../src/webview/lib/interfaces';
import { causeOf } from '../src/webview/lib/routeCause';
import { navigate } from '../src/webview/lib/router';
import { routingIssues, roleOf } from '../src/webview/lib/routing';
import { exampleProject, sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { DeviceType, Project } from '../src/webview/model/types';

/* Issue #249: the panel of a route that delivers nothing says what is missing and offers what mends it. */

const MODE = 'ICD-MSG-0150';
let store: ReturnType<typeof useProject>;
const Peek = () => { store = useProject(); return null; };
const open = (p: Project = exampleProject()) => { act(() => navigate('checks')); render(<ProjectProvider initial={p}><Peek /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const undelivered = (p: Project) => routingIssues(p).some((i) => i.kind === 'undelivered' && i.messageId === MODE && i.about === 'EICAS');
const inspect = () => act(() => navigate('routing', undefined, { message: MODE, device: 'EICAS' }));
const panel = () => within(screen.getByRole('region', { name: 'FCC_ModeCmd at EICAS' }));

beforeEach(() => { window.scrollTo = () => {}; });
afterEach(cleanup);

describe('the example, where EICAS is on no bus with FCC_ModeCmd', () => {
  it('names the bus and the missing port first, and says apart that types are not defined', () => {
    open();
    inspect();
    const text = screen.getByRole('region', { name: 'FCC_ModeCmd at EICAS' }).textContent!;
    const first = text.indexOf('FCC_ModeCmd is sent on CAN-A. EICAS has no port on CAN-A.');
    expect(first).toBeGreaterThan(-1);
    expect(first).toBeLessThan(text.indexOf('Unknown'));
    expect(text).not.toMatch(/Missing steps|Rejected options|not fully defined, so/);
    expect(text.indexOf('Why no bus fits')).toBeLessThan(text.indexOf('EICAS has no LRU type'));
  });

  it('opens the form on the bus, filled in, and Attach leaves no error', () => {
    open();
    inspect();
    fireEvent.click(panel().getByRole('link', { name: 'Attach EICAS to CAN-A' }));
    expect((screen.getByLabelText('LRU') as HTMLSelectElement).value).toBe('EICAS');
    expect((screen.getByLabelText('Port on the LRU') as HTMLInputElement).value).toBe('CAN1');
    expect(store.dirty).toBe(false);
    press('Attach');
    expect(undelivered(store.project)).toBe(false);
    expect(store.edits).toBe(1);
  });

  it('leads to Receives of the LRU to remove the subscription, where it is removed after saying what that does, and Undo brings it back', () => {
    open();
    inspect();
    expect(panel().queryByRole('button', { name: 'Remove this subscription' })).toBeNull();
    fireEvent.click(panel().getByRole('link', { name: 'Remove it on EICAS › Receives' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^Subscribe to FCC_ModeCmd/ }));
    expect(roleOf(store.project, MODE, 'EICAS')).toBe('S');
    press('Remove the role');
    expect(roleOf(store.project, MODE, 'EICAS')).toBe('');
    expect(undelivered(store.project)).toBe(false);
    press('Undo');
    expect(roleOf(store.project, MODE, 'EICAS')).toBe('S');
  });
});

describe('the cause of a route', () => {
  const type = (more: DeviceType['ports'] = []): DeviceType => ({ id: 'DU', name: 'Display', ports: [{ id: 'ETH2', protocol: 'Ethernet', direction: 'Bidirectional' }, ...more] });
  const typed = (t: DeviceType) => installType(saveType(sampleProject(), t), 'EICAS', 'DU');

  it('leads to the LRU type when that has no free port for the bus', () => {
    const cause = causeOf(typed(type()), MODE, 'EICAS')!;
    expect(cause.attach).toEqual([]);
    expect(cause.full).toMatchObject({ type: { id: 'DU' }, buses: ['CAN-A'] });
    // One that can only send does not help either.
    expect(causeOf(typed(type([{ id: 'C1', protocol: 'CAN', direction: 'Transmit' }])), MODE, 'EICAS')!.attach).toEqual([]);
  });

  it('offers the free port of the type that receives', () => {
    const p = typed(type([{ id: 'C1', protocol: 'CAN', direction: 'Transmit' }, { id: 'C2', protocol: 'CAN', direction: 'Receive' }]));
    expect(causeOf(p, MODE, 'EICAS')!.attach).toEqual([{ bus: 'CAN-A', port: 'C2' }]);
  });

  it('says that the publisher is not on the bus, or that there is none, before anything about the receiver', () => {
    const off = detachDevice(sampleProject(), 'CAN-A', 'FCC-A');
    expect(causeOf(off, MODE, 'EICAS')!.text).toMatch(/^FCC-A publishes but is on no bus that carries this message\./);
    expect(causeOf(off, MODE, 'EICAS')!.attach).toEqual([]);
    expect(causeOf(unsubscribeAll(sampleProject(), 'FCC-A'), MODE, 'EICAS')!.text).toMatch(/^No LRU publishes this message\./);
  });

  it('is there for every subscription that Checks finds undelivered, and for no other', () => {
    for (const p of [sampleProject(), typed(type()), detachDevice(sampleProject(), 'CAN-A', 'ADC-1')]) {
      const found = new Set(routingIssues(p).filter((i) => i.kind === 'undelivered').map((i) => `${i.messageId}/${i.about}`));
      for (const m of p.messages) for (const d of p.devices) {
        expect(!!causeOf(p, m.id, d.id), `${m.id}/${d.id}`).toBe(found.has(`${m.id}/${d.id}`));
        if (found.has(`${m.id}/${d.id}`)) expect(pathsTo(p, m.id, d.id)).toEqual([]);
      }
    }
  });
});
