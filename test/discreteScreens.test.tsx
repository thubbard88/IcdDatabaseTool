import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { variablesShown } from '../src/webview/lib/bindings/endpoints';
import { withDiscreteName } from '../src/webview/lib/discreteVariables';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

/** Issue #338: the flight software variable of a discrete on the page of the endpoint and on the page of the LRU. */

const FSW = 'ICD-TGT-0001';
const HEALTHY = 'ICD-DSC-0001';
let now: Project;
let history: { undo: () => void };
function Watch() { const at = useProject(); now = at.project; history = at; return null; }
const open = (p: Project, hash: string) => { window.location.hash = hash; return render(<ProjectProvider initial={p}><Watch /><Shell /></ProjectProvider>); };
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(cleanup);

it.each([['the page of the endpoint', `#/endpoints/${FSW}`], ['the page of the LRU', '#/devices/FCC-A']])('%s shows the name, takes another one, and Undo takes that back', (_, hash) => {
  const p = withDiscreteName(sampleProject(), 'FCC-A', HEALTHY, { variable: 'dout.healthy' });
  open(p, hash);
  fireEvent.click(screen.getByRole('button', { name: /dout\.healthy.*Flight software for \[Channel A Healthy\]/ }));
  const box = document.activeElement as HTMLInputElement;
  fireEvent.change(box, { target: { value: 'dout.other' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(now.mappings.filter((m) => m.discreteId)).toEqual([{ device: 'FCC-A', discreteId: HEALTHY, variable: 'dout.other' }]);
  act(() => history.undo());
  expect(now.mappings).toEqual(p.mappings);
  expect(document.body.textContent).not.toContain('cannot be stored');
});

it('the count of an endpoint has the names of discretes', () => {
  const p = sampleProject();
  const q = withDiscreteName(p, 'FCC-A', HEALTHY, { variable: 'dout.healthy' });
  expect(variablesShown(q, FSW).count).toBe(variablesShown(p, FSW).count + 1);
  expect(variablesShown({ ...q, discreteLinks: [] }, FSW).kept).toBe(variablesShown(p, FSW).kept + 1);
});
