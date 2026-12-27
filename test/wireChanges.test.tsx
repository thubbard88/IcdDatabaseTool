import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { frameNames, generateHeader } from '../src/webview/lib/codegen';
import { editRecords } from '../src/webview/lib/editRecords';
import { followText, receiversAfter, wireChanges } from '../src/webview/lib/expected/wireChanges';
import { edit } from '../src/webview/lib/instances/edit';
import { editDefinition } from '../src/webview/lib/instances/revisions';
import type { InstanceDesign, NewId } from '../src/webview/lib/instances/types';
import { addressChange } from '../src/webview/lib/protocols';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { ADAHRS, twoPaths } from './lruFirstFixture';

/* What a preview says of a change on the wire (issue #370). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const design = (p = store.project) => designOfStored(kept(p));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const airOf = (d: InstanceDesign) => d.definitions[0].revisions[0];
const otherId = (d: InstanceDesign, newId: NewId) => editDefinition(d, airOf(d).id, (c) => ({ ...c, encodings: c.encodings.map((e) => ({ ...e, frames: e.frames.map((f) => (f.address === '0x18F' ? { ...f, address: '0x191' } : f)) })) }), newId);

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('before and after', () => {
  it('names the field once, with both values', () => {
    const p = twoPaths();
    const after = editRecords(p, otherId).result.design;
    expect(wireChanges(design(p), after)).toEqual([{ what: 'AirData · ID', before: '0x18F', after: '0x191' }]);
    expect(wireChanges(design(p), design(p))).toEqual([]);
  });
  it('says who states no expectation and only has to follow', () => {
    const { project: p } = editRecords(twoPaths(), (d) => edit(d, (next) => {
      const fcc = next.devices.find((x) => x.name === 'FCC-A')!;
      delete fcc.interfaceRevision;
      for (const s of next.subscriptions) if (s.device === fcc.id) delete s.input;
    }));
    const { follow, refuse } = receiversAfter(design(p), editRecords(p, otherId).result.design);
    expect([follow, refuse]).toEqual([['FCC-A'], []]);
    expect(followText(follow)).toBe('FCC-A states no expectation; its software must follow.');
    expect(followText(['FCC-A', 'FCC-B'])).toBe('FCC-A and FCC-B state no expectation; their software must follow.');
  });
});

describe('a copy for the sender', () => {
  it('is told before it is made, has a name of its own, and leaves one state in Needs', async () => {
    const p = twoPaths();
    show(p, 'descriptions', undefined, { type: ADAHRS, tab: 'sends' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit frame 0x18F' }));
    const form = within(screen.getByRole('form', { name: 'Edit frame 0x18F' }));
    fireEvent.change(form.getByLabelText('Frame ID'), { target: { value: '0x191' } });
    fireEvent.click(form.getByRole('button', { name: 'Apply' }));
    const ask = within(screen.getByRole('region', { name: 'Preview of the change' }));
    expect(within(ask.getByRole('table', { name: 'Before and after' })).getAllByRole('row').slice(1).map((r) => [...r.children].map((c) => c.textContent))).toEqual([['AirData · ID', '0x18F', '0x191']]);
    expect(ask.getByText('With its own copy: FCC-A will not accept it: ID 0x191, expected 0x18F.')).toBeTruthy();
    await waitFor(() => expect(ask.getByRole('button', { name: 'Give the sender its own copy' })).toBeTruthy());
    fireEvent.click(ask.getByRole('button', { name: 'Give the sender its own copy' }));
    expect(design().definitions.at(-1)!.revisions[0].name).toBe('AirData_ADAHRS');
    const after = store.project;
    cleanup();
    show(after, 'devices', 'FCC-A', { show: 'receives' });
    const row = within(screen.getByRole('table', { name: 'Needs' })).getAllByRole('row').find((r) => r.textContent!.includes('Air data L'))!;
    expect(row.textContent).toContain('but not as expected');
    expect(row.textContent).not.toMatch(/Delivered on CAN-A|Unavailable on CAN-A/);
  });
});

describe('names in code of a label', () => {
  /** ADAHRS-L sends label 206 twice, as SDI 00 and as SDI 01. */
  const twice = (): Project => {
    const { project, result } = editRecords(twoPaths(), (d, newId) => edit(d, (next) => {
      const words = airOf(next).encodings[0].frames;
      const sdi = (code: string) => ({ tag: 'SDI', name: 'SDI', start: 8, len: 2, color: '#888', detail: `bits 9–10 · ${code}` });
      const second = { ...structuredClone(words[0]), id: newId('encodingFrame', airOf(next).id) };
      words[0].layout!.fields.push(sdi('00 = all receivers'));
      second.layout!.fields.push(sdi('01 = unit 1'));
      words.push(second);
      for (const r of next.realizations) if (r.encodingId === airOf(next).encodings[0].id) r.frames.push({ id: newId('frame', r.id), of: second.id });
    }));
    expect(result.problems).toEqual([]);
    return project;
  };
  const names = (p: Project) => [...frameNames(p, 'A429-TX3').values()].map((x) => x.name).filter((n) => /_206|_207/.test(n));
  it('have the SDI where a label is there twice, and the first keeps its name', () => {
    const p = twice();
    expect(names(twoPaths())).toEqual(['Label_206_ADAHRS_L']);
    expect(names(p)).toEqual(['Label_206_ADAHRS_L', 'Label_206_SDI_01_ADAHRS_L']);
    const header = generateHeader(p, 'A429-TX3', 'c', 'raw');
    expect(header.definitions.flatMap((d) => d.notes).filter((n) => n.includes('already declared'))).toEqual([]);
  });
  it('follow the label that a word has now, also with the end of its LRU', () => {
    const bus = { protocol: 'ARINC 429' };
    const named = (name: string) => addressChange(bus, { id: 'F', label: '164', address: '0164', rateHz: 20, code: { name, bytes: 4 } }, '166').code?.name;
    expect([named('Label_164'), named('Label_164_RA_1'), named('Label_1645'), named('Height')]).toEqual(['Label_166', 'Label_166_RA_1', undefined, undefined]);
  });
});
