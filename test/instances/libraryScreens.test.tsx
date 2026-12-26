import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../../src/storage/records';
import { Shell } from '../../src/webview/App';
import { install, transmit, wire } from '../../src/webview/lib/instances/installations';
import { editDefinition, editInterface, release, reviseFrom } from '../../src/webview/lib/instances/revisions';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { exportPackage, LIMITS } from '../../src/webview/lib/library/package';
import { navigate } from '../../src/webview/lib/router';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { copy, done, threeAdcs } from './fixtures';
import { projectOf } from './project';

/* The way of a supplier's interface through the screens of Devices. All of it is made up. */

const library = { namespace: 'example-avionics-482137', supplier: 'Example Avionics' };
let store: ReturnType<typeof useProject>;
function Page() {
  store = useProject();
  return <Shell />;
}
const open = (p: Project) => { act(() => navigate('descriptions')); return render(<ProjectProvider initial={p}><Page /></ProjectProvider>); };
const design = () => designOfStored(kept(store.project));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const choose = async (text: string, name = 'a.icdlib.json') => { await act(async () => { fireEvent.change(screen.getByLabelText('Library package to import'), { target: { files: [new File([text], name)] } }); await new Promise((r) => setTimeout(r, 30)); }); };
/** By way of "Add a description", which stands open where there is none yet. */
function importPackage() {
  const add = screen.getByRole('button', { name: 'Add a description' });
  if (add.getAttribute('aria-expanded') !== 'true') fireEvent.click(add);
  press('Import package');
}

function versions() {
  const s = threeAdcs();
  let d = done(reviseFrom(s.d, s.definition, '1.3', s.newId));
  const definition = d.definitions[0].revisions[1].id;
  d = done(editDefinition(d, definition, (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, s.newId));
  d = done(reviseFrom(d, s.interface, '1.3', s.newId));
  const r3 = d.interfaces[0].revisions[1].id;
  d = done(editInterface(d, r3, (c) => ({ ...c, outputs: c.outputs.map((o) => ({ ...o, definition })) }), s.newId));
  for (const id of [definition, r3]) d = done(release(d, id, 'A. Reviewer', '2026-12-24'));
  return { s, v2: exportPackage(s.d, s.interface, library).text, v3: exportPackage(d, r3, library).text };
}
const bare = (d: InstanceDesign): Project => projectOf({ ...d, signals: [], deviceTypes: [], definitions: [], interfaces: [], messages: [], subscriptions: [], realizations: [], devices: d.devices.filter((x) => x.name!.startsWith('FCC')) });

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a library package on LRUs', () => {
  it('is shown first, imported as one edit, and taken back by Undo', async () => {
    const { s, v2 } = versions();
    open(bare(s.d));
    const before = store.project;
    importPackage();
    expect(screen.getByRole('button', { name: 'Import' })).toHaveProperty('disabled', true);
    await choose(v2);
    expect(store.project).toBe(before);
    expect(screen.getByText(/does not show who made it/)).toBeTruthy();
    const rows = screen.getByRole('table', { name: 'What the package holds' });
    expect(within(rows).getByText('ADC-500 air data 1.2')).toBeTruthy();
    // In a narrow editor the rows are blocks, which are a table only by their roles.
    expect([...rows.querySelectorAll('thead, tbody, tr, th, td')].filter((x) => !x.getAttribute('role'))).toEqual([]);
    expect(screen.getByText(/^New: \d+$/).getAttribute('role')).toBe('status');
    const edits = store.edits;
    press('Import');
    expect(store.edits).toBe(edits + 1);
    expect(design().interfaces[0].revisions[0].origin!.supplier).toBe('Example Avionics');
    expect(screen.getByText(/Imported ADC-500 air data 1.2/)).toBeTruthy();
    expect(screen.getByText(/^From Example Avionics/)).toBeTruthy();
    act(() => store.undo());
    expect(store.project).toBe(before);
  });

  it('says what a newer version would do to the LRUs, and leaves the move to the upgrade review', async () => {
    const { s, v2, v3 } = versions();
    open(bare(s.d));
    importPackage();
    await choose(v2);
    press('Import');
    let d = design();
    const newId = s.newId;
    for (const [i, name] of ['ADC-L', 'ADC-C', 'ADC-R'].entries()) {
      d = done(install(d, { name, title: 'ADC', typeId: d.deviceTypes![0].id, interfaceRevision: d.interfaces[0].revisions[0].id, diagram: { x: 0, y: 0 } }, newId));
      d = done(wire(d, d.devices.at(-1)!.id, 'P1', d.buses[i].id));
      d = done(transmit(d, d.messages.at(-1)!.id, { bus: d.buses[i].id, port: 'P1' }, newId));
    }
    cleanup();
    open(projectOf(d));
    importPackage();
    await choose(v3);
    expect(screen.getByText('If the 3 LRUs on another revision moved to 1.3')).toBeTruthy();
    expect(screen.getByText('Generated files: 4')).toBeTruthy();
    press('Import');
    const [old, next] = design().interfaces[0].revisions.map((r) => r.id);
    const pins = () => design().devices.filter((x) => x.name!.startsWith('ADC')).map((x) => x.interfaceRevision);
    expect(pins()).toEqual([old, old, old]);
    press('Upgrade LRUs to 1.3');
    press('Select all');
    expect(screen.getByText('What else this affects')).toBeTruthy();
    for (const x of ['ADC-L', 'ADC-R']) fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(x) }));
    press('Upgrade 1 LRU');
    expect(pins()).toEqual([old, next, old]);
  });

  it('says what a move affects a moment later in a large project', async () => {
    const { s, v2, v3 } = versions();
    const p = bare(s.d);
    const more = Array.from({ length: 1000 }, (_, i) => ({ id: `ICD-SIG-${300_000 + i}`, name: `[More ${i}]`, type: 'float' as const }));
    open({ ...p, signals: more });
    importPackage();
    await choose(v2);
    // As in every review, it waits for the findings.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import' })).toHaveProperty('disabled', false), { timeout: 5000 });
    press('Import');
    let d = design();
    d = done(install(d, { name: 'ADC-L', title: 'ADC', typeId: d.deviceTypes![0].id, interfaceRevision: d.interfaces[0].revisions[0].id, diagram: { x: 0, y: 0 } }, s.newId));
    d = done(wire(d, d.devices.at(-1)!.id, 'P1', d.buses[0].id));
    d = done(transmit(d, d.messages.at(-1)!.id, { bus: d.buses[0].id, port: 'P1' }, s.newId));
    cleanup();
    open(projectOf(d));
    importPackage();
    await choose(v3);
    expect(screen.getByText('Working it out…')).toBeTruthy();
    expect(screen.queryByText(/^Bus load/)).toBeNull();
    expect(await screen.findByText('Bus load: 1', undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText('Working it out…')).toBeNull();
  });

  it('is refused with the reason, before anything could be applied', async () => {
    const { s, v2 } = versions();
    const own = { ...copy(s.d.signals[0]), id: 'ICD-SIG-0001', unit: 'furlong' };
    open(projectOf({ ...designOfStored(kept(bare(s.d))), signals: [own] }));
    importPackage();
    await choose('{}');
    expect(screen.getByRole('alert').textContent).toMatch(/not a library package/);
    await choose(v2.replace('"1.2"', '"1.9"'));
    expect(screen.getByRole('alert').textContent).toMatch(/does not fit its hash/);
    await choose(v2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/another signal of that name, which differs in "Unit"/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import' })).toHaveProperty('disabled', true);
    expect(screen.getByText('1 point to settle first')).toBeTruthy();
  });

  it('counts the figures that are not taken, and shows them first', async () => {
    const { s, v2 } = versions();
    const own = { ...copy(s.d.signals[0]), id: 'ICD-SIG-0001', rateHz: 1 };
    open(projectOf({ ...designOfStored(kept(bare(s.d))), signals: [own] }));
    importPackage();
    await choose(v2);
    expect(screen.getByText(/^\d+ new signals?: not taken\.$/).closest('p')!.textContent).toContain('stay only in the package file');
    expect(screen.getByText('1 signal of the project: the file states something else.')).toBeTruthy();
    const rows = within(screen.getByRole('table', { name: 'What the package holds' })).getAllByRole('row');
    expect(rows[1].textContent).toMatch(/Already here.*The project keeps what it requires: a rate of 1 Hz/);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Take them for new signals as what the aircraft requires' }));
    expect(screen.queryByText(/: not taken\.$/)).toBeNull();
    expect(screen.getByText('1 signal of the project: the file states something else.')).toBeTruthy();
    press('Import');
    expect(design().signals.find((x) => x.id === own.id)!.rateHz).toBe(1);
  });

  it('is not read when it is too large', async () => {
    const { s } = versions();
    open(bare(s.d));
    importPackage();
    const big = new File(['x'], 'big.json');
    Object.defineProperty(big, 'size', { value: LIMITS.bytes + 1 });
    const read = vi.spyOn(big, 'text');
    await act(async () => { fireEvent.change(screen.getByLabelText('Library package to import'), { target: { files: [big] } }); });
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/larger than 10 MB/);
  });

  it('is exported from a released revision, and the project remembers under which name', async () => {
    const { s } = versions();
    let saved: Blob | undefined;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { saved = b; return 'blob:x'; }, revokeObjectURL: () => {} }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    open(projectOf(s.d));
    act(() => navigate('descriptions', undefined, { interface: s.d.interfaces[0].id, tab: 'revisions' }));
    press('Export 1.2');
    expect(screen.getByRole('button', { name: 'Save file' })).toHaveProperty('disabled', true);
    const box = screen.getByRole('checkbox', { name: /requirements/ });
    expect(box).toHaveProperty('checked', false);
    expect(screen.getByText(/^Requirements are left out/)).toBeTruthy();
    fireEvent.click(box);
    expect(screen.getByText(/name no requirements|in the file, with the links/)).toBeTruthy();
    fireEvent.click(box);
    fireEvent.change(screen.getByLabelText(/^Supplier/), { target: { value: 'Example Avionics' } });
    expect(store.project.library).toBeUndefined();
    press('Save file');
    await waitFor(() => expect(store.project.library?.supplier).toBe('Example Avionics'));
    expect(store.project.library!.namespace).toMatch(/^example-avionics-\d{6}$/);
    expect(await saved!.text()).toBe(exportPackage(s.d, s.interface, store.project.library!).text);
    press('Export 1.2');
    expect(screen.getByText('Supplier: Example Avionics')).toBeTruthy();
  });
});
