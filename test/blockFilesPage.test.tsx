import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlocksCompared } from '../src/core/blocks/compared';
import type { Project } from '../src/core/model/types';
import { toSend } from '../src/core/stored/records';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { BLOCK, withBlocks } from './blocks/fixture';

/* Issue #436: the signs on a block, the part "Blocks" of the Code screen and the folders, with a host that the test plays. */

let sent: ToHost[];
beforeEach(() => { sent = []; vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const say = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) })));
async function open(hash: string, project: Project = withBlocks(), readOnly?: string) {
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void sent.push(m) }));
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const { Shell } = await import('../src/webview/App');
  let store!: ReturnType<typeof useProject>;
  const Spy = () => { store = useProject(); return null; };
  act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  render(<ProjectProvider><Spy /><Shell /></ProjectProvider>);
  say({ type: 'project', reason: 'load', session: 3, revision: 'r', project: toSend(project), folder: '/a', ...(readOnly ? { readOnly } : {}) });
  return { store: () => store, go: (to: string) => act(() => { window.location.hash = to; window.dispatchEvent(new HashChangeEvent('hashchange')); }) };
}
const main = () => within(screen.getByRole('main'));
const compared = (more: Partial<BlocksCompared> = {}): ToWebview => ({
  type: 'blocksCompared',
  compared: { session: 3, folder: '../code/generated', place: '/repo/code/generated', differences: [], foreign: [], left: [], leftOut: [], notRun: [], older: [], ...more },
});
const stale: Partial<BlocksCompared> = { differences: [{ path: 'icd_blocks/exec/nav_filter.hpp', state: 'different', byHand: false }], older: [BLOCK.filter] };
const button = (name: string) => main().queryByRole('button', { name });
const box = () => document.querySelector(`[data-key="block ${BLOCK.filter}"]`)!;
const asked = () => sent.filter((m) => m.type === 'blocks');

describe('the signs of a block', () => {
  const at = `#/blocks?block=${BLOCK.exec}&item=${BLOCK.filter}`;

  it('say that nothing was compared, then what differs, in words, and go away', async () => {
    await open(at);
    expect(box().textContent).toContain('not compared');
    expect(main().getByText(/Nothing was compared yet/)).toBeTruthy();
    expect(main().queryByText(/as generated/)).toBeNull();
    say(compared(stale));
    expect(box().querySelector('.bk-files')!.textContent).toBe('stale header, source older than header');
    expect(box().getAttribute('aria-label')).toContain('Files: stale header');
    expect(main().getByText(/Generated files: stale header/)).toBeTruthy();
    expect(main().getByText(/This is a hint from file times, not a proof/)).toBeTruthy();
    fireEvent.click(main().getByRole('button', { name: 'List' }));
    expect(within(main().getByRole('table', { name: /Blocks inside exec/ })).getByText('stale header, source older than header')).toBeTruthy();
    say(compared());
    expect(main().queryByText(/stale header/)).toBeNull();
    expect(main().getByText(/Generated files: as generated from the saved project/)).toBeTruthy();
  });

  it('are said on a chart and a logic block that is open', async () => {
    const { go } = await open(`#/blocks?block=${BLOCK.monitor}`);
    say(compared({ differences: [{ path: 'icd_blocks/exec/monitor.hpp', state: 'different', byHand: false }, { path: 'icd_blocks/exec/modes.hpp', state: 'missing', byHand: false }] }));
    expect(main().getByText('Files: stale header')).toBeTruthy();
    go(`#/blocks?block=${BLOCK.modes}`);
    expect(main().getByText(/^Files: (stale header|not generated)$/)).toBeTruthy();
  });

  it('offers Open source in the menu of a code block', async () => {
    await open(`#/blocks?block=${BLOCK.exec}&item=${BLOCK.filter}`);
    fireEvent.contextMenu(box());
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open source' }));
    expect(asked()).toEqual([{ type: 'blocks', session: 3, ask: 'open', block: BLOCK.filter }]);
  });

  it('never say up to date where it could not be compared, and not of another opening', async () => {
    const { store } = await open(at);
    say({ type: 'blocksCompared', compared: { session: 2, folder: 'x', differences: [], foreign: [], left: [], leftOut: [], notRun: [], older: [] } });
    expect(box().textContent).toContain('not compared');
    say(compared({ folder: undefined, place: undefined, why: 'This project is kept in a database.' }));
    expect(box().textContent).toContain('not compared');
    expect(main().getByText(/not compared. This project is kept in a database/)).toBeTruthy();
    say(compared());
    act(() => void store().update((p) => ({ ...p, name: 'Edited' })));
    expect(main().getByText(/Changes that are not saved are not compared/)).toBeTruthy();
  });

  it('do not say that all is as generated from the time of a save until it was compared again', async () => {
    const { store } = await open(at);
    say(compared());
    expect(main().getByText(/as generated from the saved project/)).toBeTruthy();
    act(() => void store().update((p) => ({ ...p, name: 'Edited' })));
    act(() => void store().save());
    const save = sent.find((m) => m.type === 'save') as Extract<ToHost, { type: 'save' }>;
    say({ type: 'saved', session: 3, version: save.version, revision: 'r2' } as ToWebview);
    expect(main().queryByText(/as generated from the saved project/)).toBeNull();
    expect(main().getByText(/being compared again/)).toBeTruthy();
    say(compared());
    expect(main().getByText(/as generated from the saved project/)).toBeTruthy();
  });

  it('say that the types are stale on a block that uses them, and on no other', async () => {
    await open(at);
    say(compared({ differences: [{ path: 'icd_blocks/types.hpp', state: 'different', byHand: false }] }));
    expect(box().querySelector('.bk-files')!.textContent).toBe('stale types');
    expect(main().queryByText(/as generated from the saved project/)).toBeNull();
    expect(document.querySelector(`[data-key="block ${BLOCK.monitor}"] .bk-files`)).toBeNull();
  });

  it('say that the test of a block is stale, and which cases no test uses any more', async () => {
    await open(at);
    say(compared({ differences: [{ path: 'icd_blocks_test/exec/nav_filter_test.cpp', state: 'different', byHand: false }] }));
    expect(box().querySelector('.bk-files')!.textContent).toBe('stale test');
    say(compared({ differences: [{ path: 'icd_blocks_cases/exec/nav_filter/LLR-1.hpp', state: 'missing', byHand: false }] }));
    expect(box().querySelector('.bk-files')!.textContent).toBe('missing cases');
    const why = 'It was for a block that has another name now.';
    say(compared({ differences: [{ path: 'icd_blocks_cases/exec/old_name/LLR-1.hpp', state: 'no longer used', byHand: false, block: BLOCK.filter, why }] }));
    expect(box().querySelector('.bk-files')!.textContent).toBe('old cases');
    expect(main().getByText(new RegExp(why))).toBeTruthy();
    say(compared({ differences: [{ path: 'icd_blocks_test/harness.hpp', state: 'different', byHand: false }] }));
    expect(box().querySelector('.bk-files')!.textContent).toBe('stale test');
  });

  it('say that a file was changed by hand, and that a block that is left out has old files', async () => {
    await open(at);
    say(compared({ differences: [{ path: 'icd_blocks/exec/nav_filter.hpp', state: 'different', byHand: true }] }));
    expect(box().querySelector('.bk-files')!.textContent).toBe('stale header, changed by hand');
    say(compared({ differences: [{ path: 'icd_blocks/exec/nav_filter.hpp', state: 'no longer generated', byHand: false }], leftOut: [{ block: BLOCK.filter, reason: 'No.' }] }));
    expect(box().querySelector('.bk-files')!.textContent).toBe('not generated, old files on disk');
  });

  it('asks the host to open the source, also when read only, and says what came of it', async () => {
    await open(at, withBlocks(), 'A newer version made it.');
    fireEvent.click(main().getByRole('button', { name: 'Open source' }));
    expect(asked()).toEqual([{ type: 'blocks', session: 3, ask: 'open', block: BLOCK.filter }]);
    say({ type: 'blocksSaid', session: 3, text: 'The file src/nav/nav_filter.cpp is not in ../code.', bad: true });
    expect(main().getByText('The file src/nav/nav_filter.cpp is not in ../code.')).toBeTruthy();
  });
});

describe('the part Blocks of the Code screen', () => {
  it('shows the text of the chosen block, of the code that calls it and BUILD.bazel, read only', async () => {
    const p = withBlocks();
    // At one rate no line joins two, and then the parent is generated too.
    await open(`#/code?show=blocks&block=${BLOCK.filter}`, { ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.monitor ? { ...b, rateHz: undefined, startStep: undefined, ports: b.ports.map((x) => ({ ...x, rateChange: undefined })) } : b)) });
    const code = () => main().getByLabelText('Generated code').textContent;
    const pick = (file: string) => fireEvent.click(main().getByRole('button', { name: file }));
    expect((main().getByLabelText('Block') as HTMLSelectElement).value).toBe(BLOCK.filter);
    expect(code()).toContain('namespace icd_blocks::exec::nav_filter');
    pick('icd_blocks/exec.cpp');
    expect(code()).toContain('#include "icd_blocks/exec.hpp"');
    pick('BUILD.bazel');
    expect(code()).toContain('cc_library');
  });

  it('says above the text what was left out and why', async () => {
    const p = withBlocks();
    await open('#/code', { ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.filter ? { ...b, ports: b.ports.map((x) => (x.name === 'pitch' ? { ...x, from: undefined } : x)) } : b)) });
    expect(within(main().getByRole('group', { name: 'Left out' })).getAllByRole('listitem')[0].textContent).toMatch(/nav_filter|exec/);
  });

  it('writes on a click only, and asks before a new folder and before a file that was changed by hand', async () => {
    await open('#/code');
    expect(button('Write generated files')).toBeNull();
    say(compared({ differences: [{ path: 'icd_blocks/exec.hpp', state: 'missing', byHand: false }] }));
    expect(asked()).toEqual([]);
    fireEvent.click(button('Write generated files')!);
    say({ type: 'blocksSaid', session: 3, text: 'Nothing was written yet.', place: '/repo/code/generated' });
    fireEvent.click(button('Write into this folder')!);
    // That button has gone. The focus is where the answer comes.
    expect(document.activeElement).toBe(main().getAllByRole('status').find((x) => x.matches('div[tabindex]')));
    const ask = [{ path: 'icd_blocks/exec.hpp', sha256: 'abc' }];
    say({ type: 'blocksSaid', session: 3, text: 'Nothing was written yet. A file was changed by hand.', ask });
    expect(within(main().getByRole('list', { name: 'Files that were changed by hand' })).getByText('icd_blocks/exec.hpp')).toBeTruthy();
    fireEvent.click(button('Write over these changes')!);
    expect(asked().map((m) => m.type === 'blocks' && m.ask === 'write' && [m.agreed, m.place])).toEqual([[[], undefined], [[], '/repo/code/generated'], [ask, undefined]]);
    fireEvent.click(button('Compare again')!);
    expect(asked().at(-1)).toEqual({ type: 'blocks', session: 3, ask: 'compare' });
  });

  it('does not write with unsaved changes, and offers nothing that writes when read only', async () => {
    const one = compared({ differences: [{ path: 'icd_blocks/exec.hpp', state: 'missing', byHand: false }] });
    const { store } = await open('#/code');
    act(() => void store().update((p) => ({ ...p, name: 'Edited' })));
    say(one);
    fireEvent.click(button('Write generated files')!);
    expect(asked()).toEqual([]);
    cleanup();
    await open('#/code', withBlocks(), 'A newer version made it.');
    say(one);
    expect(main().getByText(/missing: icd_blocks\/exec.hpp/)).toBeTruthy();
    expect(button('Write generated files')).toBeNull();
  });

  it('can write again once the edits were taken back', async () => {
    const { store } = await open('#/code');
    act(() => void store().update((p) => ({ ...p, name: 'Edited' })));
    say(compared({ differences: [{ path: 'icd_blocks/exec.hpp', state: 'missing', byHand: false }] }));
    act(() => void store().undo());
    fireEvent.click(button('Write generated files')!);
    expect(asked()).toHaveLength(1);
  });

  it('names cases that no test uses, and offers no write for them alone', async () => {
    await open('#/code');
    say(compared({ differences: [{ path: 'icd_blocks_cases/exec/x/LLR-1.hpp', state: 'no longer used', byHand: false, why: 'Remove it.' }] }));
    expect(main().getByText('no longer used: icd_blocks_cases/exec/x/LLR-1.hpp. Remove it.')).toBeTruthy();
    expect(main().getByText(/One file of cases is used by no test any more/)).toBeTruthy();
    expect(button('Write generated files')).toBeNull();
  });

  it('names the blocks whose test runs nothing yet, and says when the settings leave all tests out', async () => {
    const { store } = await open('#/code?show=blocks');
    say(compared({ notRun: [{ block: BLOCK.filter, reason: 'exec/nav_filter: not written yet.' }] }));
    expect(main().getByText('The test of one block runs nothing yet. So it is not tested.')).toBeTruthy();
    expect(within(main().getByRole('list', { name: 'Blocks that are not tested' })).getByText('exec/nav_filter: not written yet.')).toBeTruthy();
    expect(main().queryByText(/No block is tested/)).toBeNull();
    act(() => void store().update((p) => ({ ...p, blockSettings: { ...p.blockSettings, tests: false } })));
    expect(main().getByText(/No block is tested/)).toBeTruthy();
  });

  it('is not there for a project without blocks', async () => {
    const { blocks: _b, blockTypes: _t, blockPlaces: _p, blockSettings: _s, ...plain } = withBlocks();
    await open('#/code', plain);
    expect(main().queryByText('The C++ of the software blocks. It is read only here.')).toBeNull();
  });
});

describe('the folders of the code', () => {
  const field = (name: string) => main().getByLabelText(name) as HTMLInputElement;

  it('refuses a folder at the field, and leaves what somebody else changed in the other', async () => {
    const { store } = await open('#/requirements?tab=blocks');
    fireEvent.change(field('Folder for generated files'), { target: { value: '/tmp/gen' } });
    expect(main().getByText(/\/tmp\/gen is a whole path/)).toBeTruthy();
    fireEvent.click(within(main().getByRole('form', { name: 'Folders of the code' })).getByRole('button', { name: 'Apply' }));
    expect(store().project.blockSettings!.generatedFolder).toBe('../code/generated');
    fireEvent.change(field('Folder for generated files'), { target: { value: '../gen' } });
    // Somebody else changed the other one meanwhile.
    act(() => void store().update((p) => ({ ...p, blockSettings: { ...p.blockSettings, sourceRoot: '../theirs' } })));
    fireEvent.click(within(main().getByRole('form', { name: 'Folders of the code' })).getByRole('button', { name: 'Apply' }));
    expect(store().project.blockSettings).toMatchObject({ sourceRoot: '../theirs', generatedFolder: '../gen' });
    expect(main().getByText('Files that were generated into ../code/generated stay there. Remove that folder yourself.')).toBeTruthy();
  });

  it('sets who may use the libraries, and whether tests are written, and refuses a value that is no label', async () => {
    const { store } = await open('#/requirements?tab=blocks');
    const form = () => within(main().getByRole('form', { name: 'Folders of the code' }));
    const labels = () => field('Who may use the libraries, one label on each line');
    const apply = () => fireEvent.click(form().getByRole('button', { name: 'Apply' }));
    const before = store().project.blockSettings;
    fireEvent.change(labels(), { target: { value: '//src/app' + '"]' } });
    expect(labels().getAttribute('aria-invalid')).toBe('true');
    expect(form().getByText(/is not a visibility of Bazel/)).toBeTruthy();
    apply();
    expect(store().project.blockSettings).toEqual(before);
    fireEvent.change(labels(), { target: { value: '//src/app:__pkg__\n\n //src/b:__subpackages__ ' } });
    fireEvent.click(field('Write the test programs of the blocks'));
    expect(form().getByText(/Then no block is tested/)).toBeTruthy();
    apply();
    expect(store().project.blockSettings).toEqual({ ...before, bazelVisibility: ['//src/app:__pkg__', '//src/b:__subpackages__'], tests: false });
    fireEvent.change(labels(), { target: { value: '' } });
    fireEvent.click(field('Write the test programs of the blocks'));
    apply();
    expect(store().project.blockSettings).toEqual(before);
  });

  it('says at the field what the host found of a saved folder', async () => {
    await open('#/requirements?tab=blocks');
    say(compared({ folder: undefined, why: 'It leads outside the Git repository.', sourceWhy: 'So does this one.' }));
    expect(main().getByText('It leads outside the Git repository.')).toBeTruthy();
    expect(field('Source folder').getAttribute('aria-invalid')).toBe('true');
  });
});
