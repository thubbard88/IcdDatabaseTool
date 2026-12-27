import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { showHelp } from '../src/extension/helpTab';
import { Shell } from '../src/webview/App';
import { ComparedItems } from '../src/webview/components/ComparedItems';
import { Name } from '../src/webview/components/Name';
import { busGuide } from '../src/webview/lib/addBusSession';
import { endDraft } from '../src/webview/lib/addSignalSession';
import { arranged } from '../src/webview/lib/arrange';
import { endpointCounts, variablesAmong } from '../src/webview/lib/bindings/counts';
import { copyPlan, startSources, variablesShown } from '../src/webview/lib/bindings/endpoints';
import { runChecks } from '../src/webview/lib/checks';
import { compareDesigns } from '../src/webview/lib/changes';
import { href, navigate } from '../src/webview/lib/router';
import { unedited } from '../src/webview/lib/savedAs';
import { HELP_PAGES } from '../src/webview/lib/help';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { hardware } from './addSignalFixture';
import { fromFiles, toFiles } from './present';

/* Issue #385, "Counts and words". */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const sample = () => named(fromFiles(toFiles(sampleProject())));
const open = (p: Project, at: Parameters<typeof navigate>) => {
  act(() => navigate(...at));
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const end = () => { busGuide.end(); endDraft(); };
beforeEach(() => { window.location.hash = ''; localStorage.clear(); sessionStorage.clear(); end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); end(); vi.restoreAllMocks(); });

describe('the warning about variables that are missing', () => {
  it('names Flight software, and opens Fill many at its column', () => {
    const p = sample();
    const found = runChecks(p).findings.find((f) => f.rule === 'unmapped')!;
    expect(found.text).toMatch(/ are not mapped to Flight software\.$/);
    const [to] = found.targets;
    expect(to).toMatchObject({ screen: 'software', target: { show: 'fill' } });
    expect(href(to.screen, to.param, to.target)).toContain('show=fill');
    open(p, [to.screen, to.param, to.target]);
    const form = screen.getByRole('region', { name: `Fill many variables of ${to.param}` });
    expect((within(form).getByRole('combobox', { name: /For the software endpoint/ }) as HTMLSelectElement).value).toBe('ICD-TGT-0001');
  });
});

describe('the variables of an endpoint', () => {
  it('are counted one way where they are copied from and on its page', () => {
    for (const p of [sample(), redundantExample()]) {
      for (const source of startSources(p)) {
        expect(source.count, source.name).toBe(endpointCounts(p, source.id).totals.variables);
        expect(source.count).toBe(variablesShown(p, source.id).count);
        expect(variablesAmong(copyPlan(p, source.id, 'lru').names), source.name).toBe(source.count);
      }
    }
  });
  it('count one name on two paths of a sent signal as one, and each received path as one', () => {
    const sent = { device: 'ADC-1', signalId: 'S', path: 'a' };
    expect(variablesAmong([{ ...sent, frameId: 'F1' }, { ...sent, frameId: 'F2' }])).toBe(1);
    expect(variablesAmong([{ ...sent, subscriptionId: 'X', frameId: 'F1' }, { ...sent, subscriptionId: 'X', frameId: 'F2' }])).toBe(2);
  });
});

describe('a save', () => {
  it('is no edit: not to a draft that is being reviewed, nor to one that was applied', () => {
    open(hardware({ without: ['ADC-1', 'FCC-A', 'FCC-B'] }), ['buses']);
    press('Add bus');
    type('Name', 'CAN-H'); press('Continue');
    for (const device of ['ADC-1', 'FCC-A']) fireEvent.click(within(screen.getByRole('group', { name: device })).getByRole('checkbox', { name: /^CAN2/ }));
    press('Continue'); press('Continue to review');
    // An edit, and a save of it: the draft is checked against what was saved, and another save asks for no new check.
    act(() => now.update((q) => ({ ...q, commitDraft: 'x' })));
    press('Check against the project now');

    act(() => now.setName('Ada'));
    const before = now.project;
    act(() => now.save());
    expect(now.project === before).toBe(false);
    expect(screen.queryByRole('button', { name: 'Check against the project now' })).toBeNull();
    const accept = screen.queryByRole('checkbox', { name: /^Apply with th/ });
    if (accept) fireEvent.click(accept);
    press('Apply to working copy');
    const applied = now.project;
    act(() => now.save());
    expect(unedited(applied, now.project)).toBe(true);
    expect(screen.queryByText(/edited since/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo this bus' })).toBeNull();
    act(() => now.update((q) => ({ ...q, commitDraft: 'y' })));
    expect(unedited(applied, now.project)).toBe(false);
    expect(screen.getByText(/The project has been edited since/)).toBeTruthy();
  });
});

describe('a comparison', () => {
  it('shows a record by the names of its fields, and no JSON', () => {
    const need = { id: 'ICD-IFC-1-I1', name: 'Standby attitude', ports: ['A429-RX2'], accepts: [], required: true };
    const items = compareDesigns(sample(), sample());
    const row = { key: '0', path: ['interfaces', 'ICD-IFC-1', 'revisions', 'R1', 'inputs', need.id], field: '1.0 · needs · Standby attitude', nature: 'Added or removed' as const, after: need, ids: [], shared: true };
    const { container } = render(<ComparedItems items={[...items, { key: 'interfaces/1', collection: 'interfaces', id: 'ICD-IFC-1', label: 'ICD-IFC-1', name: 'PFD-9', kind: 'modified', changes: [], rows: [row] }]} />);
    expect(container.textContent).toContain('Before: (none)');
    expect(container.textContent).toContain('Name: Standby attitude');
    expect(container.textContent).toContain('Required: Yes');
    expect(container.textContent).not.toMatch(/[{}"]/);
  });
});

describe('a name in a table', () => {
  it('goes on to the next line only after a dot, an underscore or a hyphen', () => {
    const { container } = render(<Name of="A429-AHRS_2.left" />);
    expect(container.querySelector('.name')!.innerHTML).toBe('A429-<wbr>AHRS_<wbr>2.<wbr>left');
  });
});

describe('the drawing of every LRU', () => {
  const two = (): Project => {
    const p = sampleProject();
    const [a, b] = p.subsystems;
    // One LRU of the first subsystem, then two of the second: the two begin where the first row is nearly full.
    return { ...p, messages: [], roles: {}, realizations: [], discreteLinks: [], devices: p.devices.slice(0, 6).map((d, i) => ({ ...d, redundancy: undefined, subsystemId: i < 1 || i > 2 ? a.id : b.id })) };
  };
  it('keeps the LRUs of a subsystem in one row where a row can hold them, and else says that its name goes on', () => {
    const p = two();
    const second = p.subsystems[1].id;
    expect(arranged(p, 700).captions.filter((c) => c.subsystem === second)).toHaveLength(1);
    const narrow = arranged(p, 300).captions.filter((c) => c.subsystem === second);
    expect(narrow.map((c) => !!c.more).sort()).toEqual([false, true]);
  });
});

describe('help that is open', () => {
  const preview = (label: string, viewColumn: number) => ({ viewColumn, tabs: [{ label, input: { viewType: 'mainThreadWebview-markdown.preview' } }] });
  it('is shown in its column, and in no further one', () => {
    expect(showHelp([preview('Preview start.md', 2)], HELP_PAGES, true)).toEqual(['workbench.action.focusSecondEditorGroup', 'markdown.showPreview']);
    expect(showHelp([preview('Preview README.md', 2)], HELP_PAGES, true)).toEqual(['markdown.showPreviewToSide']);
    expect(showHelp([], HELP_PAGES, false)).toEqual(['markdown.showPreview']);
  });
});
