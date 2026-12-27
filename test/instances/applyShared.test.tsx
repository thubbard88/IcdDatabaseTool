import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useMemo, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keptDesign } from '../../src/core/stored/records';
import { Shell } from '../../src/webview/App';
import { rateGuide } from '../../src/webview/lib/changeRateSession';
import { navigate } from '../../src/webview/lib/router';
import { Ctx, ProjectProvider, useProject } from '../../src/webview/model/store';
import { threeAdcs } from './fixtures';
import { projectOf } from './project';

/* Apply of a workflow whose review showed what a shared definition reaches. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
/** A store that refuses every edit, as it does for one that would change a released revision. */
const Refusing = ({ children }: { children: ReactNode }) => { const store = useProject(); return <Ctx.Provider value={useMemo(() => ({ ...store, take: (change) => { change(store.current()); return false; } }), [store])}>{children}</Ctx.Provider>; };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

function toReview(refusing = false) {
  const s = threeAdcs({ released: false });
  const p = projectOf(s.d);
  render(<ProjectProvider initial={p}><Grab />{refusing ? <Refusing><Shell /></Refusing> : <Shell />}</ProjectProvider>);
  act(() => rateGuide.start(p, { opening: now.opening, folder: now.source.folder }, { origin: { screen: 'signals' }, how: { signal: s.d.definitions[0].revisions[0].signalIds[0], rateHz: 100 } }));
  act(() => rateGuide.edit((x) => ({ ...x, frames: { [s.d.realizations[0].frames[0].id]: null } })));
  act(() => navigate('signals', 'change:rate'));
  press(/^Continue/); press(/^Continue/); press(/^Continue/);
  expect(screen.getByRole('heading', { name: /^Changes AirData_Status 1.2/ })).toBeTruthy();
  const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box);
  press('Apply to working copy');
  return p;
}
const rates = () => keptDesign(now.project).definitions[0].revisions[0].encodings[0].frames.map((f) => f.rateHz);

beforeEach(() => { rateGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); rateGuide.end(); vi.restoreAllMocks(); });

it('is made at once, without asking a second time', () => {
  const p = toReview();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(rates()).toEqual([100]);
  expect(rateGuide.current()!.applied).toBeTruthy();
  act(() => { now.undo(); });
  expect(now.project).toBe(p);
});
it('keeps the draft open when the store refuses it', () => {
  const p = toReview(true);
  expect(now.project).toBe(p);
  expect(screen.getByText(/^Nothing was applied. It would change a definition that is released/)).toBeTruthy();
  expect(rateGuide.current()!.applied).toBeFalsy();
  expect(screen.getByRole('button', { name: 'Apply to working copy' })).toBeTruthy();
});
