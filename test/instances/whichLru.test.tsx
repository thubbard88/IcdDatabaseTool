import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { keptDesign, withDesign } from '../../src/storage/records';
import { Shell } from '../../src/webview/App';
import type { ScreenId } from '../../src/webview/lib/checks';
import { wire } from '../../src/webview/lib/instances/installations';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { publishersOf } from '../../src/webview/lib/routing';
import { navigate, SCREENS } from '../../src/webview/lib/router';
import { findingsOfSignal } from '../../src/webview/lib/recordFindings';
import { checksOf, pendingOf } from '../../src/webview/lib/shared';
import { calledWithSource, messageText } from '../../src/webview/lib/sources';
import { useInstances } from '../../src/webview/model/instances';
import { sampleProject } from '../../src/webview/model/sample';
import { redundantExample } from '../../src/webview/model/sampleRedundant';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { toInstances } from '../../src/webview/lib/instances/form';
import { done, sampleDesign } from './fixtures';
import { projectOf } from './project';
import { threeCopies } from './threeCopies';
import { inStore } from './withView';


/* Wherever messages of several LRUs have one name, the screen says which LRU is meant. An ID alone does not say it to a reader. */

let now: { project: Project; design: InstanceDesign };
function Spy() { now = { project: useProject().project, design: useInstances().design }; return null; }
const open = (p: Project, at: ScreenId, param?: string) => { act(() => navigate(at, param)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const designOf = (p: Project) => { render(<ProjectProvider initial={p}><Spy /></ProjectProvider>); cleanup(); return now.design; };
/** With nothing wired to the first port of these LRUs, so that what they send arrives nowhere. */
function cut(p: Project, names: string[]): Project {
  let d = designOf(p);
  for (const x of p.devices) if (names.includes(x.id)) d = done(wire(d, x.uid!, d.devices.find((y) => y.id === x.uid)!.ports[0].id, ''));
  return withDesign(p, d);
}
afterEach(cleanup);

const example = redundantExample();
/** Three LRUs that were set up one by one: ADC-1 and ADC-3 send messages of the same names, which share no definition. */
const copies = inStore(toInstances(threeCopies()));

const sampleInstances = toInstances(sampleDesign());

const RECORD = /\(?ICD-(MSG|PHY|SUB)-[\w.-]+\)?/g;
const ROWS = 'tr, li, option, th, p, div, button, a, article';
/** What a reader sees of an element: its text, and what is typed or chosen in it. */
const seen = (el: Element) => [el.textContent, ...[...el.querySelectorAll('input, select')].map((x) => (x as HTMLInputElement).value)].join(' ').replace(RECORD, '').trim();

/** Rows side by side that name a message and read the same, and links to a message whose surroundings do not name its LRU. The page of an LRU names it at the top. */
function untold(p: Project, param?: string): string[] {
  const names = [...new Set(p.messages.filter((m) => p.messages.some((x) => x !== m && x.name === m.name)).map((m) => m.name))];
  const out: string[] = [];
  const sides = new Map<Element, Map<string, number>>();
  for (const el of document.querySelectorAll(ROWS)) {
    const text = seen(el);
    if (!names.some((n) => text.includes(n))) continue;
    const beside = sides.get(el.parentElement!) ?? new Map<string, number>();
    sides.set(el.parentElement!, beside);
    const key = `${el.tagName} ${text}`;
    beside.set(key, (beside.get(key) ?? 0) + 1);
    if (beside.get(key) === 2) out.push(`Twice: ${key}`);
  }
  for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const m = p.messages.find((x) => names.includes(x.name) && a.getAttribute('href')!.includes(x.id));
    if (!m || !a.textContent!.includes(m.name)) continue;
    const said = a.closest('tr, li, article, .callout, .sig-impl')?.textContent ?? a.textContent!;
    if (!publishersOf(p, m).every((d) => said.includes(d) || d === param)) out.push(`Without its LRU: ${said}`);
  }
  for (const el of document.querySelectorAll('[title], [aria-label]')) for (const said of [el.getAttribute('title'), el.getAttribute('aria-label')]) {
    const lines = said?.split('\n') ?? [];
    if (names.some((n) => lines.filter((x) => x === n).length > 1)) out.push(`Twice in a label: ${said}`);
  }
  return out;
}
const OF_MESSAGE: ScreenId[] = ['messages', 'routing', 'topology', 'checks', 'code'];
const visits = (p: Project): [ScreenId, string?][] => [
  ...SCREENS.map((x): [ScreenId] => [x.id]),
  ...OF_MESSAGE.flatMap((s) => p.messages.map((m): [ScreenId, string] => [s, m.id])),
  ...(['devices', 'topology', 'software'] as const).flatMap((s) => p.devices.map((d): [ScreenId, string] => [s, d.id])),
  ...(['signals', 'timing', 'requirements'] as const).flatMap((s) => [...new Set(p.messages.flatMap((m) => m.signalIds))].slice(0, 4).map((id): [ScreenId, string] => [s, id])),
  ...p.buses.map((b): [ScreenId, string] => ['buses', b.name]),
];

describe('messages with one name', () => {
  it.each([
    ['the redundant example', () => example],
    ['with ADC-C and ADC-R cut off', () => cut(example, ['ADC-C', 'ADC-R'])],
    ['LRUs that were set up one by one', () => copies],
    ['those with two of them cut off', () => cut(copies, ['ADC-1', 'ADC-3'])],
  ])('are told apart on every screen: %s', (_, project) => {
    const p = project();
    const found: string[] = [];
    for (const [at, param] of visits(p)) {
      open(p, at, param);
      found.push(...untold(p, param).map((x) => `${at} ${param ?? ''}: ${x.slice(0, 200)}`));
      cleanup();
    }
    expect([...new Set(found)]).toEqual([]);
  }, 120_000);

  it('go by their LRU, and by their ID where that does not tell them apart', () => {
    const [left] = example.messages;
    expect([calledWithSource(example, left), messageText(example, left)]).toEqual(['ADC-L.AirData_Status', 'AirData_Status from ADC-L']);
    const alone = { ...example, roles: { ...example.roles, [left.id]: {} } };
    expect([calledWithSource(alone, left), messageText(alone, left)]).toEqual([`AirData_Status (${left.id})`, `AirData_Status (${left.id})`]);
    const both = { ...copies, messages: copies.messages.map((m) => ({ ...m, name: m.id === 'ICD-MSG-0142' ? 'AirData_Rates' : m.name })) };
    expect(calledWithSource(both, both.messages.find((m) => m.id === 'ICD-MSG-0142')!)).toBe('ADC-1.AirData_Rates (ICD-MSG-0142)');
  });
  it('are the only ones that say more than their name', () => {
    const p = sampleProject();
    expect(p.messages.map((m) => [calledWithSource(p, m), messageText(p, m)])).toEqual(p.messages.map((m) => [m.name, m.name]));
  });
});

describe('what is not delivered', () => {
  const p = cut(example, ['ADC-C']);
  const [airspeed] = p.messages[1].signalIds;
  it('names the LRU under Required deliveries, on Checks', () => {
    open(p, 'checks');
    const rows = [...screen.getByText('Required deliveries').closest('section')!.querySelectorAll('div')].map((x) => x.textContent!).filter((x) => /disconnected$/.test(x) && x.startsWith('['));
    expect(rows).toHaveLength(p.messages[1].signalIds.length);
    for (const x of rows) expect(x).toContain('in AirData_Status from ADC-C: FCC-2 and FCC-3 disconnected');
  });
  it('names the LRU in the words for the lines on Topology', () => {
    open(p, 'topology');
    expect(screen.getByText('ADC-C to FCC-2: ADC-C.AirData_Status, not delivered by any wiring.')).toBeTruthy();
  });
  it('names the LRU in the findings of a signal', () => {
    const found = findingsOfSignal(p, airspeed).inherited.map((x) => x.message);
    expect(found).toContain('AirData_Status from ADC-C');
    expect(found).not.toContain('AirData_Status');
  });
});

describe('a link to a message', () => {
  // The row names the LRU as well, but a link is also read by itself in a list of links.
  it.each([
    ['of a bus', example, 'buses', 'CAN-A', 'th[scope=row] > a', ['ADC-L.AirData_Status']],
    ['of an LRU without an interface', copies, 'devices', 'FCC-A', 'th[scope=row] > div > a', ['ADC-1.AirData_Status', 'ADC-3.AirData_Status']],
    ['of a signal', example, 'signals', 'ICD-SIG-0611', '.sig-impl a', ['ADC-C.AirData_Status', 'ADC-L.AirData_Status', 'ADC-R.AirData_Status']],
  ] as const)('names its LRU on the page %s', (_, p, at, param, links, names) => {
    open(p, at, param);
    const read = [...document.querySelectorAll<HTMLElement>(links)].filter((a) => a.getAttribute('href')!.startsWith('#/messages/')).map((a) => a.textContent!).filter((x) => /AirData_Status$/.test(x));
    expect([...new Set(read)].sort()).toEqual(names);
  });
});

describe('the Changes list', () => {
  const names = (p: Project, to: (d: InstanceDesign) => InstanceDesign) => pendingOf(withDesign(p, to(keptDesign(p)))).map((i) => i.name).filter((x) => x.includes('AirData_Status'));
  const separate = projectOf(toInstances(threeCopies()));
  it.each([
    ['a transmission that went', (d: InstanceDesign) => ({ ...d, realizations: [] })],
    ['a subscription that went', (d: InstanceDesign) => ({ ...d, subscriptions: [] })],
    ['a path that was chosen', (d: InstanceDesign) => ({ ...d, subscriptions: d.subscriptions.map((s) => ({ ...s, bindings: [] })) })],
    ['a publisher that went', (d: InstanceDesign) => ({ ...d, messages: d.messages.map((m) => ({ ...m, publisher: undefined })) })],
  ])('tells them apart: %s', (_, to) => {
    for (const p of [example, separate]) expect(names(p, to).filter((x) => /^AirData_Status(?! \(ICD)/.test(x) && !x.startsWith('AirData_Status_2'))).toEqual([]);
  });
  it('names a message by the LRU that it was from, and one of its own as before', () => {
    expect(names(example, (d) => ({ ...d, messages: d.messages.map((m) => ({ ...m, publisher: undefined })) }))).toEqual(['ADC-L.AirData_Status', 'ADC-C.AirData_Status', 'ADC-R.AirData_Status']);
    expect(names(separate, (d) => ({ ...d, realizations: [] }))).toEqual(expect.arrayContaining(['ADC-1.AirData_Status on CAN-A', 'ADC-3.AirData_Status on CAN-C', 'AirData_Status_2 on CAN-A']));
    expect(new Set(names(projectOf(sampleInstances), (d) => ({ ...d, realizations: [] })).map((x) => x.replace(/ on .*/, '')))).toEqual(new Set(['AirData_Status']));
  });
});

describe('Sent by, on Messages', () => {
  const received = (p: Project) => { open(p, 'messages', p.messages[0].id); return within(screen.getByRole('table', { name: 'Installations' })).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').at(-2)!.textContent); };
  it('says who gets it, and to whom it is not delivered', () => {
    expect(received(example)).toEqual(['FCC-1FCC-2', 'FCC-2FCC-3', 'FCC-3FCC-4']);
    cleanup();
    expect(received(cut(example, ['ADC-C']))).toEqual(['FCC-1FCC-2', 'FCC-2 not deliveredFCC-3 not delivered', 'FCC-3FCC-4']);
  });
});

describe('a message that is gone, and is still subscribed to', () => {
  it('is reported with the LRUs that read it', () => {
    const d = designOf(example);
    const [gone] = d.messages;
    const p = withDesign(example, { ...d, messages: d.messages.slice(1), realizations: d.realizations.filter((r) => r.messageId !== gone.id) });
    const found = checksOf(p).findings.filter((f) => f.item === `Routing of ${gone.id}`);
    expect(found.map((f) => [f.text, f.devices, f.targets.map((t) => t.label)])).toEqual([[`Refers to message ${gone.id}, which does not exist. FCC-1 and FCC-2 are receivers of it.`, ['FCC-1', 'FCC-2'], [`Routing of ${gone.id}`, 'FCC-1', 'FCC-2']]]);
    // It is the same finding when one of them no longer does.
    const less = withDesign(p, { ...designOf(p), subscriptions: designOf(p).subscriptions.filter((s) => s.messageId !== gone.id || s.device !== example.devices.find((x) => x.id === 'FCC-1')!.uid) });
    expect(checksOf(less).findings.find((f) => f.item === `Routing of ${gone.id}`)).toMatchObject({ id: found[0].id, text: expect.stringContaining('FCC-2 is a receiver of it.') });
  });
});

describe('the frame ID of a released message', () => {
  const frame = example.realizations[0].frames[0].id;
  const type = (text: string) => { const box = screen.getByLabelText(new RegExp(`^ID on the bus of .*${frame}`)); fireEvent.change(box, { target: { value: text } }); fireEvent.blur(box); };
  const address = (i: number) => now.project.realizations[i].frames[0].address;
  it('can be set for the one LRU, where its interface lets it', () => {
    open(example, 'messages', example.messages[0].id);
    type('0x123');
    const box = within(screen.getByRole('dialog'));
    expect(box.getByText('The interface of ADC-L lets it have its own frame ID. The other LRUs then stay as they are.')).toBeTruthy();
    expect(box.getByRole('button', { name: 'Make revision 1.3 with this change' })).toBeTruthy();
    // It is set on the page of the LRU (issue 307), so the dialog leads there and sets nothing.
    fireEvent.click(box.getByRole('link', { name: 'Set it on ADC-L' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'ADC-L' })).toBeTruthy();
    expect([address(0), address(1), address(2)]).toEqual(['0x18F', '0x18F', '0x18F']);
    expect(now.design.definitions).toEqual(designOf(example).definitions);
  });
  it('is not offered where the interface does not', () => {
    const d = designOf(example);
    const p = withDesign(example, { ...d, interfaces: d.interfaces.map((x) => ({ ...x, revisions: x.revisions.map((r) => ({ ...r, outputs: r.outputs.map((o) => ({ ...o, configurable: [] })) })) })) });
    open(p, 'messages', p.messages[0].id);
    type('0x123');
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: /^Set for/ })).toBeNull();
    expect(within(screen.getByRole('dialog')).queryByRole('link', { name: /^Set it on/ })).toBeNull();
  });
});
