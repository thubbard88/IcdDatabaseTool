import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Revisions } from '../../src/webview/components/instances/Revisions';
import { nextLabel } from '../../src/webview/lib/instances/labels';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import type { InstanceView } from '../../src/webview/lib/instances/view';
import { sampleProject } from '../../src/webview/model/sample';
import { ProjectProvider } from '../../src/webview/model/store';
import { threeAdcs } from './fixtures';
import { useLocalView } from './localView';

/* The list of revisions, for a message definition and for an interface alike: acceptance "revisions" of docs/design/redundancy.md, on screen. */

let view: InstanceView;
let chosen: string | undefined;
let gone = false;
function Host({ d, kind }: { d: InstanceDesign; kind: 'definitions' | 'interfaces' }) {
  view = useLocalView(d);
  const [selected, setSelected] = useState<string>();
  chosen = selected;
  const owner = view.design[kind][0];
  return owner ? <Revisions view={view} owner={owner} selected={selected} onSelect={setSelected} onEdit={setSelected} onGone={() => { gone = true; }} /> : null;
}
const open = (d: InstanceDesign, kind: 'definitions' | 'interfaces' = 'definitions') => { gone = false; return render(<ProjectProvider initial={sampleProject()}><Host d={d} kind={kind} /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const signed = (name = 'B. Engineer') => { const box = screen.getByLabelText('Released by') as HTMLInputElement; if (!box.readOnly) type('Released by', name); };
const revisions = (kind: 'definitions' | 'interfaces' = 'definitions') => view.design[kind][0].revisions;
afterEach(cleanup);

describe.each(['definitions', 'interfaces'] as const)('revisions of %s', (kind) => {
  it('makes a new one from a released one, which nothing uses, and removes it again', () => {
    open(threeAdcs().d, kind);
    expect(screen.getByText(/by A. Reviewer, 2026-12-24/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove 1.2' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit 1.2' })).toBeNull();
    press('New revision from 1.2');
    expect((screen.getByLabelText('Label of the new revision') as HTMLInputElement).value).toBe('1.3');
    press('Make revision');
    expect(revisions(kind).map((r) => [r.label, r.state, r.basedOn])).toEqual([['1.2', 'released', undefined], ['1.3', 'working', revisions(kind)[0].id]]);
    expect(chosen).toBe(revisions(kind)[1].id);
    expect(screen.getByText('Not used')).toBeTruthy();
    press('Remove 1.3');
    press('Remove');
    expect(revisions(kind)).toHaveLength(1);
    expect(chosen).toBe(revisions(kind)[0].id);
  });
  it('refuses a label that is taken, and says so', () => {
    open(threeAdcs().d, kind);
    press('New revision from 1.2');
    type('Label of the new revision', '1.2');
    press('Make revision');
    expect(screen.getByRole('alert').textContent).toContain('has a revision 1.2 already');
    expect(revisions(kind)).toHaveLength(1);
  });
  it('says what uses a working one that is to be removed', () => {
    const s = threeAdcs({ released: false });
    open(s.d, kind);
    press('Remove 1.2');
    const said = screen.getByRole('alert').textContent!;
    if (kind === 'definitions') s.messages.forEach((m) => expect(said).toContain(m));
    else ['ADC-L', 'ADC-C', 'ADC-R'].forEach((x) => expect(said).toContain(x));
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(revisions(kind)).toHaveLength(1);
  });
});

describe('releasing', () => {
  it('takes a name and a date, and ends the editing', () => {
    open(threeAdcs({ released: false }).d);
    press('Release revision 1.2');
    const form = within(screen.getByRole('form', { name: /^Release AirData_Status 1.2/ }));
    fireEvent.click(form.getByRole('button', { name: 'Confirm release' }));
    expect(revisions()[0].state).toBe('working');
    signed();
    fireEvent.click(form.getByRole('button', { name: 'Confirm release' }));
    expect(revisions()[0]).toMatchObject({ state: 'released', released: { by: 'B. Engineer' } });
    expect(revisions()[0].released!.date).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(screen.queryByRole('button', { name: 'Edit 1.2' })).toBeNull();
  });
  it('is refused for a retired signal, and for an interface with a working definition', () => {
    const s = threeAdcs({ released: false });
    s.d.signals[0].retiredBy = 'ICD-SIG-9999';
    open(s.d);
    press('Release revision 1.2');
    expect(screen.getByRole('alert').textContent).toContain('which is retired');
    expect(screen.queryByLabelText('Released by')).toBeNull();
    cleanup();
    open(threeAdcs({ released: false }).d, 'interfaces');
    press('Release revision 1.2');
    expect(screen.getByRole('alert').textContent).toContain('AirData_Status 1.2 is not released yet');
  });
});

it('tells the page when the last revision is gone', () => {
  const s = threeAdcs({ released: false });
  open({ ...s.d, interfaces: [], messages: [], realizations: [], subscriptions: [] });
  press('Remove 1.2');
  press('Remove');
  expect(view.design.definitions).toEqual([]);
  expect(gone).toBe(true);
});

it('counts labels on', () => {
  const have = ['1', '1.2', '1.3', 'B'].map((label) => ({ label }));
  expect(['1', '1.2', 'B', '1.9'].map((x) => nextLabel(have, x))).toEqual(['2', '1.4', 'B.2', '1.10']);
});
