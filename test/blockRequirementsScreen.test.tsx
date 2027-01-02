import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blockById } from '../src/core/blocks/find';
import { readRequirements } from '../src/core/requirementsList/list';
import type { RequirementRead } from '../src/core/requirementsList/report';
import type { Project, SoftwareBlock } from '../src/core/model/types';
import { readRequirementFiles } from '../src/storage/requirementFiles';
import { Shell } from '../src/webview/App';
import { RequirementsLost } from '../src/webview/components/blocks/requirements/RequirementsLost';
import { keepRequirementFiles } from '../src/webview/model/requirementFiles';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { BLOCK, withBlocks } from './blocks/fixture';

/* Issue 443: the table of the requirements of blocks, the edits, and the setting of the requirement files. */

let store: ReturnType<typeof useProject>;
function Spy() {
  store = useProject();
  return null;
}
const open = (hash: string, project: Project = withBlocks()) => {
  act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  return render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
};
const main = () => within(screen.getByRole('main'));
const block = (id: string) => blockById(store.project, id)!;
const click = (name: string, within_ = main()) => fireEvent.click(within_.getByRole('button', { name }));
const choose = (label: string, value: string) => fireEvent.change(main().getByRole('combobox', { name: label }), { target: { value } });
const type = (label: string, value: string) => fireEvent.change(main().getByRole('textbox', { name: new RegExp(`^${label.replace(/[()]/g, '\\$&')}`) }), { target: { value } });
/** The form of the requirement files. The one of the folders beside it has its own Apply. */
const filesForm = () => within(main().getByRole('form', { name: 'Requirement files' }));
const row = (id: string) => within(main().getByRole('table', { name: 'Requirements of blocks' })).getByRole('button', { name: `Change who has ${id}` }).closest('tr')!;
const cells = (id: string) => [...row(id).querySelectorAll('td')].map((x) => x.textContent);
const ids = () => within(main().getByRole('table', { name: 'Requirements of blocks' })).queryAllByRole('button').map((x) => x.textContent);
const undo = () => act(() => store.undo());

const TEXT = 'ID,Title\nLLR-1,Filter it\nLLR-2,Watch it\nHLR-1,Know it\nSYS-9,Some other\n';
const listed = (more: Partial<RequirementRead> = {}): RequirementRead => {
  const list = readRequirements([{ file: 'requirements/all.csv', text: TEXT }], { level: { by: 'id', high: ['HLR-'], low: ['LLR-'] }, retired: [] });
  return { list, files: ['requirements/all.csv'], at: '2027-01-01T00:00:00.000Z', problems: list.problems, incomplete: false, ...more };
};
const files = (read: RequirementRead | undefined) => act(() => keepRequirementFiles(read));

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); files(undefined); vi.restoreAllMocks(); });

describe('Requirements in a project without blocks', () => {
  it('has no second table', () => {
    open('#/requirements?tab=blocks', sampleProject());
    expect(main().getByRole('heading', { name: 'Generated requirements' })).toBeTruthy();
    expect(main().queryByRole('group', { name: 'Requirements of' })).toBeNull();
  });
});

describe('the table of the requirements of blocks', () => {
  it('is chosen beside that of signals, and keeps the keyboard on the choice', () => {
    open('#/requirements');
    click('Of software blocks');
    expect(main().getByRole('heading', { name: 'Requirements of blocks', level: 1 })).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Of software blocks');
    click('Of signals (generated)');
    expect(main().getByRole('heading', { name: 'Generated requirements' })).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Of signals (generated)');
  });

  it('says not assessed, with the reason, while the files were not read, and never that all is covered', () => {
    open('#/requirements?tab=blocks');
    expect(main().getByText(/^Not assessed: The requirement files were not read\. The editor reads them/)).toBeTruthy();
    expect(cells('LLR-1')).toEqual(['Filter the altitude', 'low, as the blocks have it', 'exec.nav_filter', 'none', 'not assessed']);
    click('No owner');
    expect(main().getByText(/^What is missing is not assessed:/)).toBeTruthy();
    files({ files: [], problems: [], incomplete: true, missing: 'This project is kept in a database.' });
    expect(main().getByText('Not assessed: This project is kept in a database.')).toBeTruthy();
    expect(main().queryByText(/covered|all fits|Nothing found/i)).toBeNull();
  });

  it('shows what is missing against the files, and filters by it and by level', () => {
    open('#/requirements?tab=blocks');
    files(listed());
    expect(cells('LLR-2')).toEqual(['Watch it', 'low', 'none', 'none', 'an owner']);
    expect(cells('SYS-9')).toEqual(['Some other', 'not known', 'none', 'none', 'a block']);
    expect(cells('LLR-1')[4]).toBe('nothing');
    click('No owner');
    expect(ids()).toEqual(['LLR-2']);
    click('All');
    click('High level');
    expect(ids()).toEqual(['HLR-1']);
    click('Level not known');
    expect(ids()).toEqual(['SYS-9']);
    click('Every level');
    fireEvent.change(main().getByRole('searchbox'), { target: { value: 'nav_filter' } });
    expect(ids()).toEqual(['HLR-1', 'LLR-1']);
  });

  it('says that it is not sure where the files have problems', () => {
    open('#/requirements?tab=blocks');
    const read = listed();
    files({ ...read, list: { ...read.list!, problems: [{ file: 'requirements/all.csv', line: 7, text: 'A row has no ID.' }] }, problems: [{ file: 'requirements/all.csv', line: 7, text: 'A row has no ID.' }] });
    expect(main().getByText(/^Not sure: The requirement files have 1 problem\./)).toBeTruthy();
    expect(within(main().getByRole('list', { name: 'Problems of the requirement files' })).getByText(/line 7/)).toBeTruthy();
  });

  it('lists what does not fit the files, and leads from there to the requirement', () => {
    open('#/requirements?tab=blocks');
    files(listed());
    const list = within(main().getByRole('list', { name: 'Requirements that do not fit' }));
    expect(list.getAllByRole('listitem').map((x) => x.textContent)).toEqual([expect.stringMatching(/^LLR-2 is low level\. No block owns it\./), expect.stringMatching(/^No block has SYS-9\./)]);
    fireEvent.click(list.getByRole('button', { name: 'Change who has LLR-2' }));
    expect(main().getByRole('region', { name: 'Who has LLR-2' })).toBeTruthy();
  });

  it('gives an owner, hands over, allocates and takes away, one step of Undo each', () => {
    open('#/requirements?tab=blocks');
    files(listed());
    click('Change who has LLR-2', within(row('LLR-2')));
    expect(document.activeElement?.textContent).toBe('Who has LLR-2');
    choose('Block that owns LLR-2', BLOCK.monitor);
    click('Make it the owner');
    expect(block(BLOCK.monitor).lowLevel).toEqual([{ id: 'LLR-2' }]);
    choose('New owner of LLR-2', BLOCK.filter);
    click('Hand it over');
    expect(block(BLOCK.filter).lowLevel!.map((r) => r.id)).toEqual(['LLR-1', 'LLR-2']);
    expect(block(BLOCK.monitor).lowLevel).toBeUndefined();
    undo();
    expect(block(BLOCK.monitor).lowLevel).toEqual([{ id: 'LLR-2' }]);
    click('Take LLR-2 away from exec.monitor');
    expect(block(BLOCK.monitor).lowLevel).toBeUndefined();
    undo();
    expect(block(BLOCK.monitor).lowLevel).toEqual([{ id: 'LLR-2' }]);
    click('Close');

    click('Change who has HLR-1', within(row('HLR-1')));
    choose('Block to allocate HLR-1 to', BLOCK.monitor);
    click('Allocate');
    expect(block(BLOCK.monitor).highLevel).toEqual([{ id: 'HLR-1' }]);
    undo();
    expect(block(BLOCK.monitor).highLevel).toBeUndefined();
  });
});

describe('the requirements in the properties of a block', () => {
  const at = `#/blocks?block=${BLOCK.exec}&item=${BLOCK.monitor}`;
  const add = (id: string) => {
    click('Add a requirement');
    type('Requirement ID', id);
  };

  it('adds as owned and as allocated, and takes away', () => {
    open(at);
    add(' LLR-7 ');
    type('Title', 'Watch');
    click('Add as owned (low level)');
    expect(block(BLOCK.monitor).lowLevel).toEqual([{ id: 'LLR-7', title: 'Watch' }]);
    add('HLR-1');
    click('Add as allocated (high level)');
    expect(block(BLOCK.monitor).highLevel).toEqual([{ id: 'HLR-1' }]);
    click('Take LLR-7 away from monitor');
    expect(block(BLOCK.monitor).lowLevel).toBeUndefined();
    undo();
    expect(block(BLOCK.monitor).lowLevel).toHaveLength(1);
  });

  it('says why an ID cannot be owned, and keeps what was typed, also over another selection', () => {
    open(at);
    add('LLR-1');
    click('Add as owned (low level)');
    expect(main().getByText(/^Block exec\.nav_filter owns LLR-1 already\./)).toBeTruthy();
    expect(block(BLOCK.monitor).lowLevel).toBeUndefined();
    // In the diagram a button of a block says its values after its name.
    for (const name of [/^nav_filter, code block/, /^monitor, /]) fireEvent.click(main().getByRole('button', { name }));
    expect((main().getByRole('textbox', { name: 'Requirement ID' }) as HTMLInputElement).value).toBe('LLR-1');
  });

  it('hands over to another block, which is not chosen for the person', () => {
    open(`#/blocks?block=${BLOCK.exec}&item=${BLOCK.filter}`);
    click('Hand over LLR-1');
    click('Hand it over');
    expect(block(BLOCK.filter).lowLevel).toHaveLength(1);
    choose('New owner of LLR-1', BLOCK.monitor);
    click('Hand it over');
    expect(block(BLOCK.monitor).lowLevel!.map((r) => r.id)).toEqual(['LLR-1']);
    expect(block(BLOCK.filter).lowLevel).toBeUndefined();
  });
});

describe('the setting of the requirement files', () => {
  it('is applied in one step of Undo, and leaves the other settings', () => {
    open('#/requirements?tab=blocks');
    expect(main().getByText(/have to be inside the project folder/)).toBeTruthy();
    const before = store.project.blockSettings!;
    type('Files to read', 'requirements\nmore/*.csv\n\n');
    type('High level', 'SYS-');
    type('More StrictDoc blocks', '[LOW_LEVEL]');
    type('Statuses of a retired requirement', 'Deleted\nRejected');
    click('Apply', filesForm());
    expect(store.project.blockSettings).toEqual({ ...before, requirementFiles: ['requirements', 'more/*.csv'], requirementLevels: { by: 'id', high: ['SYS-'], low: ['LLR-'] }, requirementBlocks: ['LOW_LEVEL'], retiredStatuses: ['Deleted', 'Rejected'] });
    undo();
    expect(store.project.blockSettings).toEqual(before);
    expect((main().getByRole('textbox', { name: /^Files to read/ }) as HTMLTextAreaElement).value).toBe('requirements/low.sdoc');
  });
});

describe('what a removal takes from requirements', () => {
  const show = (blocks: string[], project: Project) => render(<ProjectProvider initial={project}><RequirementsLost blocks={blocks} /></ProjectProvider>);
  it('counts all that is removed together', () => {
    const p = withBlocks();
    // Two blocks have HLR-1. Neither removal alone loses it, both together do.
    const two: Project = { ...p, blocks: p.blocks!.map((b): SoftwareBlock => (b.id === BLOCK.monitor ? { ...b, highLevel: [{ id: 'HLR-1' }] } : b)) };
    show([BLOCK.filter, BLOCK.monitor], two);
    expect(screen.getAllByRole('listitem').map((x) => x.textContent)).toEqual(['The low-level requirement LLR-1 loses its owner.', 'The high-level requirement HLR-1 is allocated to no block any more.']);
    cleanup();
    expect(show([BLOCK.monitor], two).container.textContent).toBe('');
  });
});

describe('a setting that somebody else has a part in', () => {
  const OUT = ['/etc/all.csv', '../other/low.sdoc', 'C:\\data\\low.csv'];
  const field = () => main().getByRole('textbox', { name: /^Files to read/ }) as HTMLTextAreaElement;
  it('refuses a pattern outside the project folder at the field, in the words of the reader', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'icd-pattern-'));
    try {
      open('#/requirements?tab=blocks');
      const before = store.project;
      for (const bad of OUT) {
        const said = (await readRequirementFiles(folder, { requirementFiles: [bad] })).problems.map((x) => x.text);
        expect(said).toHaveLength(1);
        type('Files to read', `requirements/low.sdoc\n${bad}`);
        click('Apply', filesForm());
        expect(store.project).toBe(before);
        expect(field().getAttribute('aria-invalid')).toBe('true');
        expect(document.getElementById(field().getAttribute('aria-describedby')!.split(' ')[0])!.textContent).toBe(said[0]);
        expect(document.activeElement).toBe(field());
        expect(field().value).toContain(bad);
      }
      type('Files to read', 'requirements');
      expect(field().getAttribute('aria-invalid')).toBe('false');
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  it('says it also of a pattern that came with the project, as text, and lets the rest be changed', () => {
    const bad = '../<img src=x onerror=alert(1)>';
    const p = withBlocks();
    open('#/requirements?tab=blocks', { ...p, blockSettings: { ...p.blockSettings, requirementFiles: [bad] } });
    expect(main().getByText(`"${bad}" leads out of the project folder with "..". Nothing is read for it.`)).toBeTruthy();
    expect(document.querySelector('img[src="x"]')).toBeNull();
    type('High level', 'SYS-');
    click('Apply', filesForm());
    expect(store.project.blockSettings).toMatchObject({ requirementFiles: [bad], requirementLevels: { high: ['SYS-'] } });
  });

  it('applies only the boxes that were typed in, and leaves what another person changed meanwhile', () => {
    open('#/requirements?tab=blocks');
    type('Files to read', 'requirements');
    act(() => { store.update((p) => ({ ...p, blockSettings: { ...p.blockSettings, requirementLevels: { by: 'id', high: ['SYS-'], low: ['LLR-'] } } })); });
    click('Apply', filesForm());
    expect(store.project.blockSettings).toMatchObject({ requirementFiles: ['requirements'], requirementLevels: { high: ['SYS-'], low: ['LLR-'] } });
  });
});

describe('the address of the table of the requirements of blocks', () => {
  const many = (): RequirementRead => {
    const text = `ID,Title\n${Array.from({ length: 5000 }, (_, i) => `LLR-${String(i + 10000)},Number ${i}`).join('\n')}\n`;
    const list = readRequirements([{ file: 'r/many.csv', text }], { level: { by: 'id', high: [], low: ['LLR-'] }, retired: [] });
    return { ...listed(), list, files: ['r/many.csv'], problems: list.problems };
  };
  it('has the filters, the search and the page, and opens them again', () => {
    open('#/requirements?tab=blocks');
    files(many());
    expect(ids()).toHaveLength(200);
    click('No owner');
    click('Low level');
    fireEvent.change(main().getByRole('searchbox'), { target: { value: 'LLR-1' } });
    fireEvent.click(main().getAllByRole('button', { name: 'Next page of requirements' })[0]);
    const at = window.location.hash;
    expect(at).toBe('#/requirements?tab=blocks&level=low&missing=owner&search=LLR-1&page=2');
    const shown = ids();
    expect(shown).toHaveLength(200);
    cleanup();
    open(at);
    expect(ids()).toEqual(shown);
    expect((main().getByRole('searchbox') as HTMLInputElement).value).toBe('LLR-1');
    // A filter begins at the first page again.
    click('Every level');
    expect(window.location.hash).toBe('#/requirements?tab=blocks&missing=owner&search=LLR-1');
  });
  it('shows a page for an address that says nonsense', () => {
    open('#/requirements?tab=blocks&level=toString&missing=x&page=-3');
    files(listed());
    expect(ids()).toHaveLength(4);
  });
});

describe('where the keyboard is after an edit in the table', () => {
  const wait = () => act(() => new Promise((r) => setTimeout(r, 5)));
  it('stays at what was done when that took the last trace of an ID away', async () => {
    const p = withBlocks();
    const only: Project = { ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.monitor ? { ...b, lowLevel: [{ id: 'LLR-77' }] } : b)) };
    open('#/requirements?tab=blocks', only);
    click('Change who has LLR-77', within(row('LLR-77')));
    click('Take LLR-77 away from exec.monitor');
    await wait();
    expect(document.activeElement?.textContent).toBe('Took LLR-77 away from block exec.monitor. Undo takes this back.');
    // It can be given to another block from there.
    choose('Block that owns LLR-77', BLOCK.filter);
    click('Make it the owner');
    expect(block(BLOCK.filter).lowLevel!.map((r) => r.id)).toEqual(['LLR-1', 'LLR-77']);
  });
  it('goes to the requirement, or to the table, when the button that opened it is gone', async () => {
    open('#/requirements?tab=blocks');
    files(listed());
    fireEvent.click(within(main().getByRole('list', { name: 'Requirements that do not fit' })).getByRole('button', { name: 'Change who has LLR-2' }));
    choose('Block that owns LLR-2', BLOCK.monitor);
    click('Make it the owner');
    click('Close');
    await wait();
    expect(document.activeElement).toBe(within(row('LLR-2')).getByRole('button', { name: 'Change who has LLR-2' }));
    undo();
    click('No owner');
    click('Change who has LLR-2', within(row('LLR-2')));
    choose('Block that owns LLR-2', BLOCK.monitor);
    click('Make it the owner');
    click('Close');
    await wait();
    expect(document.activeElement?.textContent).toBe('Requirements');
  });
  it('goes to the requirement again when its ID is pressed while it is open', () => {
    open('#/requirements?tab=blocks');
    click('Change who has LLR-1', within(row('LLR-1')));
    const again = within(row('LLR-1')).getByRole('button', { name: 'Change who has LLR-1' });
    again.focus();
    fireEvent.click(again);
    expect(document.activeElement?.textContent).toBe('Who has LLR-1');
  });
});

describe('what the table does not know', () => {
  it('says "not in the files that were read", and that a filter without rows proves nothing', () => {
    open('#/requirements?tab=blocks');
    const read = listed();
    const problems = [{ file: 'requirements/low.sdoc', line: 0, text: 'requirements/low.sdoc is larger than 5242880 bytes. It is not read.' }];
    files({ ...read, list: { ...read.list!, requirements: read.list!.requirements.filter((r) => r.id === 'HLR-1'), problems }, problems, incomplete: true });
    expect(cells('LLR-1')[4]).toBe('not in the files that were read');
    click('No owner');
    expect(main().getByText('No requirement matches. The requirement files have 1 problem. Some requirements may be missing or read wrongly.')).toBeTruthy();
  });
  it('does not say that nothing is missing where the files give no level', () => {
    const p = withBlocks();
    const sys: Project = { ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.monitor ? { ...b, highLevel: [{ id: 'SYS-9' }] } : b)) };
    open('#/requirements?tab=blocks', sys);
    files(listed());
    expect(cells('SYS-9')).toEqual(['Some other', 'high, as the blocks have it', 'none', 'exec.monitor', 'not known, as the files do not say its level']);
  });
});

describe('what is typed for one project', () => {
  it('is not in the form of another one with the same block IDs', () => {
    const at = `#/blocks?block=${BLOCK.exec}&item=${BLOCK.monitor}`;
    open(at);
    click('Add a requirement');
    type('Requirement ID', 'LLR-55');
    cleanup();
    open(at);
    expect(main().queryByRole('textbox', { name: 'Requirement ID' })).toBeNull();
  });
});

describe('a requirement with two owners, after a Git merge', () => {
  it('is said above the table, also when all else fits the files', () => {
    const p = withBlocks();
    const two: Project = { ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.monitor ? { ...b, lowLevel: [{ id: 'LLR-1' }] } : b)) };
    open('#/requirements?tab=blocks', two);
    const read = listed();
    files({ ...read, list: { ...read.list!, requirements: read.list!.requirements.filter((r) => ['LLR-1', 'HLR-1'].includes(r.id)) } });
    expect(main().getByText('1 requirement has more than one owner: LLR-1. Hand it over to the right one.')).toBeTruthy();
    click('Change who has LLR-1', within(row('LLR-1')));
    choose('New owner of LLR-1', BLOCK.monitor);
    click('Hand it over');
    expect(block(BLOCK.filter).lowLevel).toBeUndefined();
    expect(block(BLOCK.monitor).lowLevel).toHaveLength(1);
    expect(main().queryByText(/more than one owner/)).toBeNull();
    undo();
    expect(block(BLOCK.filter).lowLevel).toHaveLength(1);
    expect(block(BLOCK.monitor).lowLevel).toHaveLength(1);
  });
});
