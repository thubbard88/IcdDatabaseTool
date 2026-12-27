import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { editRecords } from '../src/webview/lib/editRecords';
import { expectedText, sentAs } from '../src/webview/lib/expected/carriers';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import { puffin } from './puffin';

/* Issue 385: a message that an input expects is not "sent by nobody" where an LRU sends what fits it field by field. */

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('PFD_EXPECTS_ATTITUDE, which AHRS-1 sends as AH3_ATTITUDE', () => {
  it('is said to be sent, with the sender and the name it has there', async () => {
    const p = await puffin();
    const d = designOfStored(kept(p));
    const revision = d.definitions.flatMap((x) => x.revisions).find((r) => r.name === 'PFD_EXPECTS_ATTITUDE')!;
    expect(sentAs(d, revision.id)).toEqual([{ sender: 'AHRS-1', message: 'AH3_ATTITUDE' }]);
    expect(expectedText(d, revision.id)).toBe('expected by PFD-9 Primary Flight Display, AHRS-1 sends what fits, as AH3_ATTITUDE');
    act(() => navigate('messages', undefined, { definition: d.definitions.find((x) => x.revisions.includes(revision))!.id }));
    render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
    expect(screen.getByText('Expected by PFD-9 Primary Flight Display, AHRS-1 sends what fits, as AH3_ATTITUDE.')).toBeTruthy();
    cleanup();
    act(() => navigate('descriptions', undefined, { interface: d.interfaces.find((x) => x.revisions[0].name.startsWith('PFD-9'))!.id, tab: 'needs' }));
    render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
    expect(within(screen.getByRole('table', { name: 'Needs' })).getByText(/PFD_EXPECTS_ATTITUDE 1.0, AHRS-1 sends what fits, as AH3_ATTITUDE/)).toBeTruthy();
  });

  it('is sent by nobody once a figure differs', async () => {
    const p = editRecords(await puffin(), (d) => {
      const next = structuredClone(d);
      for (const r of next.definitions.flatMap((x) => x.revisions)) if (r.name === 'AH3_ATTITUDE') for (const f of r.encodings[0].frames) f.rateHz = 1;
      return { design: next, problems: [], notes: [] };
    }).project;
    const d = designOfStored(kept(p));
    const revision = d.definitions.flatMap((x) => x.revisions).find((r) => r.name === 'PFD_EXPECTS_ATTITUDE')!;
    expect(expectedText(d, revision.id)).toMatch(/nobody sends it yet$/);
  });
});
