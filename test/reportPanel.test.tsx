import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import type { Project } from '../src/webview/model/types';
import { issueProject } from './reportFixture';
import { readPdf } from './pdfReader';

const posted: ToHost[] = [];
const post = (message: ToWebview) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: message })); });

async function mount(project?: Project) {
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const { Timing } = await import('../src/webview/screens/Timing');
  let seen!: ReturnType<typeof useProject>;
  const Screen = () => { seen = useProject(); return <Timing />; };
  render(<ProjectProvider initial={project}><Screen /></ProjectProvider>);
  if (!project) post({ type: 'project', reason: 'load', session: 1, revision: 'r', project: issueProject(), user: 'someone.private' });
  fireEvent.click(screen.getByRole('button', { name: 'Generate latency report' }));
  return () => seen;
}
const panel = () => within(screen.getByRole('group', { name: 'Latency report' }));
const says = (text: RegExp) => waitFor(() => expect(panel().getByText(text)).toBeTruthy());

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('report panel', () => {
  it('counts what is included and left out before anything is saved', async () => {
    const store = await mount(issueProject());
    await says(/Included: 16 paths for 6 signals\. Left out: 0 of 16 paths/);
    fireEvent.click(panel().getByRole('button', { name: 'One receiver' }));
    // Nothing is chosen for the reader.
    await says(/^Choose a receiver for the report\.$/);
    expect((panel().getByRole('button', { name: 'Save PDF' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(panel().getByLabelText('Receiver'), { target: { value: 'EICAS' } });
    await says(/Included: 4 paths for 4 signals\. Left out: 12 of 16 paths/);
    await says(/^latency-report-EICAS-working-[0-9a-f]{8}\.pdf$/);
    expect([store().dirty, store().edits]).toEqual([false, 0]);
  });

  it('follows the search and filters of the delay list, whatever is collapsed there', async () => {
    const store = await mount(issueProject());
    fireEvent.click(panel().getByRole('button', { name: 'As filtered in the list' }));
    await says(/has no search or filter/);
    fireEvent.change(screen.getByPlaceholderText(/^Signal, message, LRU, bus, frame/), { target: { value: 'fcc-b' } });
    await says(/Follows the receiver delay list below: search "fcc-b"/);
    await says(/Included: 6 paths for 6 signals\. Left out: 10 of 16 paths/);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all groups' }));
    await says(/Included: 6 paths/);
    fireEvent.change(screen.getByPlaceholderText(/^Signal, message, LRU, bus, frame/), { target: { value: 'nothing like it' } });
    await says(/This is not a pass/);
    expect([store().dirty, store().edits]).toEqual([false, 0]);
  });

  it('takes the trial values from the screen without applying them, and says when bus-only was on show', async () => {
    const store = await mount(issueProject());
    expect(panel().getByText(/To add a comparison/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Frame rate, Hz'), { target: { value: '100' } });
    await waitFor(() => expect(panel().getByRole('columnheader', { name: 'With candidate' })).toBeTruthy());
    expect(panel().getByRole('row', { name: /^FCC-A/ }).textContent).toMatch(/−11\.27 ms−1\.27 ms$/);
    fireEvent.click(panel().getByRole('checkbox', { name: /Compare with the candidate/ }));
    expect(panel().queryByRole('columnheader', { name: 'With candidate' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Bus transfer only' }));
    await says(/was showing bus transfer only/);
    expect(store().dirty).toBe(false);
  });

  it('is a normal download in a browser', async () => {
    const blobs: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blobs.push(b as Blob); return 'blob:x'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    await mount(issueProject());
    fireEvent.click(panel().getByRole('button', { name: 'Save PDF' }));
    await says(/^Handed latency-report-working-.*\.pdf to the browser/);
    fireEvent.click(panel().getByRole('button', { name: 'Save CSV' }));
    await waitFor(() => expect(blobs).toHaveLength(2));
    expect(blobs.map((b) => b.type)).toEqual(['application/pdf', 'text/csv']);
    expect(names[1]).toBe(names[0].replace(/pdf$/, 'csv'));
  });
});

describe('report panel inside the extension', () => {
  beforeEach(() => { posted.length = 0; vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => posted.push(m) })); });
  const sent = () => posted.filter((m) => m.type === 'exportBytes');

  it('sends the whole PDF, reports each outcome and leaves the project alone', async () => {
    const store = await mount();
    const before = store().project;
    const save = async () => {
      const n = sent().length;
      fireEvent.click(panel().getByRole('button', { name: 'Save PDF' }));
      await waitFor(() => expect(sent()).toHaveLength(n + 1));
      return sent()[n];
    };
    const first = await save();
    const bytes = new Uint8Array(Buffer.from(first.base64, 'base64'));
    expect(bytes.length).toBe(first.size);
    const pdf = readPdf(bytes);
    expect(pdf.text).toContain('10 of 16 modelled paths are over the latency limit');
    expect(pdf.text).not.toContain('someone.private');
    post({ type: 'exported', id: first.id, outcome: 'cancelled' });
    await says(/was not saved, because you cancelled/);
    post({ type: 'exported', id: (await save()).id, outcome: 'failed', message: 'The folder is read-only.' });
    await waitFor(() => expect(panel().getByRole('alert').textContent).toMatch(/was not saved\. The folder is read-only\. Choose another folder/));
    post({ type: 'exported', id: (await save()).id, outcome: 'saved' });
    await says(/^Saved latency-report/);
    expect(store().project).toBe(before);
    expect([store().dirty, store().edits]).toEqual([false, 0]);
    expect(posted.some((m) => m.type === 'save')).toBe(false);
  });
});
