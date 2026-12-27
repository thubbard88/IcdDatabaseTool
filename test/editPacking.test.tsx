import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { editRecords } from '../src/webview/lib/editRecords';
import { edit } from '../src/webview/lib/instances/edit';
import { addDefinition, editInterface } from '../src/webview/lib/instances/revisions';
import type { Edited, InstanceDesign, NewId } from '../src/webview/lib/instances/types';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { ADAHRS, described, twoPaths } from './lruFirstFixture';

/* "Edit" beside "Duplicate": the packing of a word or frame that exists, changed by the screens (issue #370). */

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const design = (p = store.project) => designOfStored(kept(p));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { cleanup(); act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const change = (p: Project, f: (d: InstanceDesign, newId: NewId) => Edited): Project => { const x = editRecords(p, f); expect(x.result.problems).toEqual([]); return x.project; };

/** Every click and choice of a job. Figures that are typed are not counted. */
let clicks = 0;
const click = (box: ReturnType<typeof within>, name: string | RegExp) => { clicks++; fireEvent.click(box.getByRole('button', { name })); };
const form = () => within(screen.getByRole('form', { name: /^Edit / }));
const type = (label: string | RegExp, value: string) => fireEvent.change(form().getByLabelText(label), { target: { value } });
const choose = (label: string | RegExp, value: string) => { clicks++; type(label, value); };
const apply = async () => {
  const ask = within(screen.getByRole('region', { name: 'Preview of the change' }));
  await waitFor(() => expect((ask.getByRole('button', { name: /^Change( all \d+)?$/ }) as HTMLButtonElement).disabled).toBe(false));
  click(ask, /^Change( all \d+)?$/);
};

beforeEach(() => { clicks = 0; vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const airOf = (d: InstanceDesign) => d.definitions.find((x) => x.revisions[0].name === 'AirData')!.revisions[0];
const SENDS = ['descriptions', undefined, { type: ADAHRS, tab: 'sends' }] as const;

/** ADAHRS-L sends to FCC-A over a word and a frame, and the FCC has a specification of its own that says the same. */
function agreed(): Project {
  const stated = change(twoPaths(), (d) => edit(d, (next) => {
    for (const f of airOf(next).encodings.flatMap((e) => e.frames)) {
      if (f.address === '0x18F') Object.assign(f.layout!, { byteOrder: 'little', bitNumbering: 'lsb0' });
      else f.layout!.fields.push({ tag: 'SDI', name: 'SDI', start: 8, len: 2, color: '#888', detail: 'bits 9–10 · 01 = unit 1' });
    }
  }));
  const { id: _i, label: _l, state: _s, ...content } = structuredClone(airOf(design(stated)));
  for (const e of content.encodings) { e.id = ''; for (const f of e.frames) f.id = ''; }
  const both = change(stated, (d, newId) => addDefinition(d, content, '1.0', newId));
  const own = design(both).definitions.at(-1)!.revisions[0].id;
  const fcc = design(both).interfaces.find((x) => x.revisions[0].name.startsWith('FCC'))!.revisions[0].id;
  return change(both, (d, newId) => editInterface(d, fcc, (c) => ({ ...c, inputs: c.inputs.map((i) => ({ ...i, accepts: [own] })) }), newId));
}
const wire = () => runChecks(store.project).findings.filter((f) => /^instance-input:.*\/(revision|wire)$/.test(f.id));

describe('what a sender sends differently from what is expected', () => {
  const break_ = async (what: string, work: () => void) => {
    const p = agreed();
    show(p, ...SENDS);
    expect(wire()).toEqual([]);
    click(screen as never, what);
    work();
    click(form(), 'Apply');
    await apply();
    expect(screen.queryByRole('form', { name: /^Edit / })).toBeNull();
    const after = store.project;
    const text = wire().map((f) => f.text).join(' ');
    show(after, 'devices', 'FCC-A', { show: 'receives' });
    return { text, receives: document.body.textContent!, before: p };
  };
  it.each([
    ['scale', 'Edit label 206', () => type('Scale, per count', '0.125'), 'Scale 0.125 kt per count, expected 0.0625 kt per count', '0.125 kt per count', 3],
    ['first bit', 'Edit label 206', () => type('First data bit', '12'), 'bits 12–29, expected bits 11–29', 'bits 12–29', 3],
    ['SDI', 'Edit label 206', () => type('SDI, bits 9–10', '10 = unit 2'), 'SDI 10, expected 01', 'SDI', 3],
    ['byte order', 'Edit frame 0x18F', () => {
      choose('Byte order', 'big');
      ['7', '9', '27', '45', '63', '62'].forEach((n, i) => fireEvent.change(form().getAllByLabelText('Start bit (highest bit of the value)')[i], { target: { value: n } }));
    }, 'Byte order big-endian, expected little-endian', 'big-endian', 4],
  ])('%s is told by Receives and by Checks', async (_name, button, work, told, received, n) => {
    const { text, receives } = await break_(button, work);
    expect(text).toContain(told);
    expect(receives).toContain(received);
    expect(clicks).toBe(n);
  });
  it('one Undo takes it back', async () => {
    const { before } = await break_('Edit label 206', () => type('Scale, per count', '0.125'));
    show(before, ...SENDS);
    click(screen as never, 'Edit label 206'); type('Scale, per count', '0.125'); click(form(), 'Apply'); await apply();
    act(() => store.undo());
    expect(design()).toEqual(design(before));
  });
});

/** Issue #385: the two links under what differs lead to the Edit of the word, and the page stays there. */
describe('from what differs to the word', () => {
  it('Open the sender ends on the Edit of the word, and the focus is there again after the change', async () => {
    show(agreed(), ...SENDS);
    click(screen as never, 'Edit label 206'); type('Scale, per count', '0.125'); click(form(), 'Apply'); await apply();
    show(store.project, 'devices', 'FCC-A', { show: 'receives' });
    fireEvent.click(screen.getAllByRole('link', { name: /^Open the sender/ })[0]);
    const edit = () => screen.getByRole('button', { name: /^Edit label 206 of / });
    expect(document.activeElement).toBe(edit());
    fireEvent.click(edit()); type('Scale, per count', '0.0625'); click(form(), 'Apply'); await apply();
    expect(document.activeElement).toBe(edit());
    expect(screen.getByText(/^Changed label 206 on .*Undo takes it back\./).textContent).toBeTruthy();
  });
  it('Open what is expected ends on the Edit of the word that is expected', async () => {
    show(agreed(), ...SENDS);
    click(screen as never, 'Edit label 206'); type('Scale, per count', '0.125'); click(form(), 'Apply'); await apply();
    show(store.project, 'devices', 'FCC-A', { show: 'receives' });
    fireEvent.click(screen.getAllByRole('link', { name: /^Open what is expected/ })[0]);
    expect((document.activeElement as HTMLElement).dataset.word).toBeTruthy();
    expect(document.activeElement!.getAttribute('aria-label')).toMatch(/^Edit .*206 of /);
  });
});

describe('a description that nobody has installed', () => {
  it('takes the change at once: Edit, the figure, Save', () => {
    show(described(), ...SENDS);
    click(screen as never, 'Edit label 206');
    expect(form().queryByRole('region', { name: 'What will be created' })).toBeNull();
    type('Scale, per count', '0.125');
    click(form(), 'Apply');
    expect(JSON.stringify(airOf(design()).encodings[0].frames[0].layout)).toContain('0.125');
    expect(screen.getByText('Changed label 206 on A429-TX1. Undo takes it back.')).toBeTruthy();
    expect(clicks).toBe(2);
  });
  it('has a new revision where it is released, and opens that', () => {
    const p = change(described(), (d) => edit(d, (next) => { for (const o of [...next.definitions, ...next.interfaces]) for (const r of o.revisions) r.state = 'released'; }));
    const before = design(p);
    show(p, ...SENDS);
    click(screen as never, 'Edit label 206');
    type('Scale, per count', '0.125');
    click(form(), 'Apply as a new revision');
    const after = design();
    expect(after.interfaces[0].revisions[0]).toEqual(before.interfaces[0].revisions[0]);
    expect(after.interfaces[0].revisions).toHaveLength(2);
    expect(screen.getByText(/It is in the new revision 1\.1\./)).toBeTruthy();
    expect(screen.getByText('ADAHRS interface 1.1, working')).toBeTruthy();
    expect(clicks).toBe(2);
  });
  it('says what is wrong at its box, and changes nothing', () => {
    show(described(), ...SENDS);
    click(screen as never, 'Edit label 206');
    type('Label, octal', '205');
    const before = design();
    click(form(), 'Apply');
    expect(form().getAllByRole('alert').length).toBeGreaterThan(0);
    expect(design()).toEqual(before);
  });
});

describe('a message of an LRU, on Messages', () => {
  it('is edited in its table of frames, by the same form', async () => {
    const p = agreed();
    show(p, 'messages', undefined, { definition: design(p).definitions[0].id });
    click(within(screen.getByRole('table', { name: 'Frames' })), 'Edit label 206 of ARINC 429');
    type('Scale, per count', '0.125');
    click(form(), 'Apply');
    await apply();
    expect(wire().map((f) => f.text).join(' ')).toContain('Scale 0.125 kt per count, expected 0.0625 kt per count');
    expect(clicks).toBe(3);
  });
});

it('“Add a need” of an LRU opens the form of a need at once', () => {
  show(agreed(), 'devices', 'FCC-A', { show: 'receives' });
  fireEvent.click(screen.getByRole('link', { name: 'Add a need' }));
  const at = document.activeElement as HTMLElement;
  expect(at.closest('form')!.getAttribute('aria-label')).toMatch(/^(Enter what it expects on |New need$)/);
});
