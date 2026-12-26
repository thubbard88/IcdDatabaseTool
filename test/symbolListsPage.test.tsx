import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { columnOfTarget } from '../src/webview/lib/bindings/columns';
import { addConfiguration, addTarget, changeTarget, setSymbolList } from '../src/webview/lib/bindings/edit';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { fromFiles, toFiles } from './present';

/* "List of names" on the page of an endpoint, and what it marks in the cells (issue 339). */

let store: ReturnType<typeof useProject>;
function Watch() { store = useProject(); return null; }
beforeEach(() => { window.location.hash = ''; localStorage.clear(); sessionStorage.clear(); });
afterEach(cleanup);

function start() {
  const sil = addTarget(named(fromFiles(toFiles(sampleProject()))), { key: 'sil', name: 'SIL', kind: 'software', names: 'lru' });
  const c = addConfiguration(sil.project!, { name: 'Desktop SIL', default: sil.id!, lrus: {} });
  let p: Project = c.project!;
  const column = columnOfTarget(p, sil.id!)!;
  for (const row of pathRows(p, 'ADC-1').filter((r) => r.signal.name === '[Mach]')) p = column.write(p, pathRows(p, 'ADC-1').find((r) => r.key === row.key)!, 'path', 'adc.mahc').project!;
  return { p, sil: sil.id! };
}
const open = (p: Project, id: string) => { window.location.hash = `#/endpoints/${id}`; return render(<ProjectProvider initial={p}><Watch /><Shell /></ProjectProvider>); };
const panel = () => screen.getByRole('heading', { name: 'List of names' }).closest('section') as HTMLElement;
const press = (name: string | RegExp) => act(() => { fireEvent.click(screen.getByRole('button', { name })); });
const choose = async (text: string, name = 'build_42.csv') => {
  const input = screen.getByLabelText('File with the list of names of SIL') as HTMLInputElement;
  const file = new File([text], name);
  file.text = () => Promise.resolve(text);
  await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
};

describe('the list of names of an endpoint', () => {
  it('is looked at, taken, marked in the cell, replaced by a close name and undone', async () => {
    const { p, sil } = start();
    open(p, sil);
    expect(within(panel()).getByRole('button', { name: 'Read a list…' })).toBeTruthy();
    await choose('name,type,access\nadc.mach,float32,read\nadc.mach,float32,read\n');
    const preview = screen.getByRole('region', { name: 'Preview of the list of names' });
    expect(preview.textContent).toContain('build_42.csv: 1 name. Nothing is changed yet.');
    expect([...preview.querySelectorAll('li')].map((x) => x.textContent)).toEqual(['0 in the list', '1 not in the list', '0 read-only at a receiver', '0 with another type than the list says']);
    expect(within(preview).getByRole('table').textContent).toContain('in the file already');
    expect(store.project.symbolLists).toBeUndefined();
    press('Use this list');
    expect(panel().textContent).toMatch(/1 name from build_42\.csv, read on \d{4}-\d\d-\d\d\./);
    expect(screen.getAllByText('not in the list of names').length).toBeGreaterThan(0);
    press(/^Closest names/);
    press(/^Use adc\.mach/);
    expect(store.project.signalBindings!.map((b) => b.path)).toEqual(store.project.signalBindings!.map(() => 'adc.mach'));
    expect(screen.queryByText('not in the list of names')).toBeNull();
    // One Undo for the name, and one for the list.
    act(() => store.undo());
    expect(store.project.signalBindings![0].path).toBe('adc.mahc');
    act(() => store.undo());
    expect(store.project.symbolLists).toBeUndefined();
  });

  it('is removed in one step, and a file without names is not taken', async () => {
    const { p, sil } = start();
    open(p, sil);
    await choose('a,b\n1,2\n');
    expect(screen.getByRole('alert').textContent).toContain('column "name"');
    expect(screen.queryByRole('button', { name: 'Use this list' })).toBeNull();
    press('Cancel');
    await choose('name\nadc.mahc\n');
    press('Use this list');
    expect(screen.queryByText('not in the list of names')).toBeNull();
    press(/^Remove/);
    expect(store.project.symbolLists).toBeUndefined();
    act(() => store.undo());
    expect(store.project.symbolLists).toHaveLength(1);
  });

  it('is not shown for a retired endpoint, and is kept', async () => {
    const { p, sil } = start();
    open(changeTarget(p, sil, { retired: true }).project!, sil);
    expect(screen.queryByRole('heading', { name: 'List of names' })).toBeNull();
  });

  it('can be removed from a retired endpoint, and not replaced there', async () => {
    const { p, sil } = start();
    const listed = setSymbolList(p, { id: sil, file: 'x.csv', read: '2026-01-02T03:04:05.000Z', symbols: [{ name: 'a' }] }).project!;
    open(changeTarget(listed, sil, { retired: true }).project!, sil);
    expect(within(panel()).queryByRole('button', { name: /^Replace/ })).toBeNull();
    act(() => { fireEvent.click(within(panel()).getByRole('button', { name: /^Remove/ })); });
    expect(store.project.symbolLists).toBeUndefined();
  });

  it('is not read from a file that is far too large', async () => {
    const { p, sil } = start();
    open(p, sil);
    const file = new File(['name\n'], 'dump.elf');
    Object.defineProperty(file, 'size', { value: 21 * 1024 * 1024 });
    await act(async () => { fireEvent.change(screen.getByLabelText('File with the list of names of SIL'), { target: { files: [file] } }); });
    expect(panel().textContent).toContain('dump.elf is larger than 20 MB, so it is not read.');
    expect(screen.queryByRole('region', { name: 'Preview of the list of names' })).toBeNull();
  });
});
