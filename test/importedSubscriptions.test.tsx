import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { checksOf } from '../src/webview/lib/shared';
import { planImport } from '../src/webview/lib/dbc/import';
import { parseDbc } from '../src/webview/lib/dbc/parse';
import { dbcGuide } from '../src/webview/lib/dbc/session';
import { choicesOf, valueRowsOf, verdictOf } from '../src/webview/lib/endToEndPath';
import { release, reviseFrom } from '../src/webview/lib/instances/revisions';
import { upgradeWith } from '../src/webview/lib/instances/upgrade';
import { unsubscribe } from '../src/webview/lib/instances/subscriptions';
import { navigate } from '../src/webview/lib/router';
import { subscribersOf } from '../src/webview/lib/routing';
import { sheetsOf, csvFiles } from '../src/webview/lib/sheets/workbook';
import { NOT_SUBSCRIBED } from '../src/webview/lib/subscribeGuard';
import { emptyProject } from '../src/webview/model/empty';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { named } from '../src/storage/names';
import { designOfStored, kept } from '../src/storage/records';
import { canProject, CHOICES, dbcText } from './dbcFixture';
import { entered } from './enteredFixture';
import { done, giver } from './instances/fixtures';
import { fromFiles, toFiles } from './present';

/* Issue 361 on what an import or an upgrade may subscribe: one rule for a complete definition, wherever it comes from. */

const file = (cycle: number, factor: string) => `BU_: TX_1 RX_1\nBO_ 80 Extra: 2 TX_1\n SG_ Flow : 0|12@1+ (${factor},0) [0|10] "kg" RX_1\nBA_DEF_ BO_ "GenMsgCycleTime" INT 0 1000;\nBA_DEF_DEF_ "GenMsgCycleTime" ${cycle};\n`;
const plan = (text: string) => planImport(canProject(), 'BUS', parseDbc(text), CHOICES);
const extra = (p: Project) => p.messages.find((m) => m.name === 'Extra');
const notes = (x: { notes: { what: string; text: string }[] }) => x.notes.filter((n) => n.what === NOT_SUBSCRIBED).map((n) => n.text);

describe('a DBC file', () => {
  it.each(['0.25', '1'])('subscribes the receivers of a message with a cycle time and a factor of %s, and lists them before anything is applied', (factor) => {
    const got = plan(file(100, factor));
    expect(subscribersOf(got.project, extra(got.project)!)).toEqual(['RX_1']);
    expect(notes(got)).toEqual([]);
    expect(got.rows.find((r) => r.name === 'Extra')!.details.map((d) => d.text)).toContain('RX_1 receives it.');
  });
  it('writes no requirement, and what is subscribed is unassessed, never met', () => {
    const p = named(fromFiles(toFiles(plan(file(100, '0.25')).project)));
    const [s] = p.signals;
    expect(s).not.toHaveProperty('rateHz');
    expect(s).not.toHaveProperty('resolution');
    const [path, ...more] = choicesOf(p, 'RX_1', s.id).filter((c) => c.receiver === 'RX_1');
    expect(more).toEqual([]);
    const values = valueRowsOf(p, path);
    expect(verdictOf(path, values, false)).toBe('Unassessed');
    expect(values.filter((v) => v.key === 'rate' || v.key === 'resolution').map((v) => [v.key, v.verdict])).toEqual([['rate', 'unknown'], ['resolution', 'unknown']]);
    expect(checksOf(p).unassessed.map((x) => x.text).join('\n')).toMatch(/no required resolution[\s\S]*No required rate is stated/);
    expect(checksOf(p).passing).not.toContain('Every periodic signal is sent at least as fast as it needs');
  });
  it('leaves the receivers out, with the note, where the frame has no cycle time', () => {
    const got = plan(file(0, '0.25'));
    expect(subscribersOf(got.project, extra(got.project)!)).toEqual([]);
    expect(notes(got)).toEqual([expect.stringMatching(/^RX_1 cannot be a receiver of Extra\. It is not completely defined\. .*rate/)]);
    expect(got.rows.find((r) => r.name === 'Extra')!.details.map((d) => d.text)).not.toContain('RX_1 receives it.');
  });
  it('leaves the whole message out where the factor of a number is zero, the one way a DBC file can lack a scale', () => {
    const got = plan(file(100, '0'));
    expect(got.rows.find((r) => r.name === 'Extra')).toMatchObject({ state: 'out', details: [{ text: expect.stringContaining('factor of zero') }] });
    expect(extra(got.project)).toBeUndefined();
  });
});

describe('the preview on the screen', () => {
  let now: ReturnType<typeof useProject>;
  const Grab = () => { now = useProject(); return null; };
  beforeEach(() => { dbcGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
  afterEach(() => { cleanup(); dbcGuide.end(); vi.restoreAllMocks(); });
  it('lists the subscriptions before Apply, and notes only the receivers that are left out', async () => {
    const p = canProject();
    act(() => navigate('buses'));
    render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    press('Import DBC');
    const bytes = new TextEncoder().encode(dbcText('classic.dbc'));
    fireEvent.change(screen.getByLabelText('DBC file to import'), { target: { files: [Object.assign(new File([bytes], 'engine.dbc'), { arrayBuffer: () => Promise.resolve(bytes.buffer) })] } });
    await screen.findByText('engine.dbc');
    press('Continue');
    fireEvent.change(screen.getByLabelText(/^Pump_State has different named values/), { target: { value: 'apart' } });
    const row = within(screen.getByRole('table', { name: 'Messages and nodes of the file' })).getByRole('rowheader', { name: 'Engine_Speeds' }).closest('tr')!;
    expect(row.textContent).toContain('DISPLAY_1 and LOGGER receive it.');
    const page = screen.getByRole('main').textContent!;
    expect(page).not.toContain('cannot be a receiver of Engine_Speeds');
    expect(page).toContain('LOGGER cannot be a receiver of Orphan');
    expect(now.project).toBe(p);
  });
});

describe('the same rule elsewhere', () => {
  /** The rate of every frame, in the definition and as sent. */
  const at = (p: Project, rateHz: number): Project => JSON.parse(JSON.stringify(p, (k, v: unknown) => (k === 'frames' && Array.isArray(v) ? v.map((f: object) => ({ ...f, rateHz })) : v))) as Project;

  it('a spreadsheet subscribes to a message whose word gives rate and step, and not to one that is never sent', async () => {
    const { planCsv } = await import('./sheetFixture');
    const sheets = (p: Project) => Object.fromEntries(csvFiles(sheetsOf(p)).map((f) => [f.name.replace(/\.csv$/, ''), String(f.bytes)]));
    const got = await planCsv(emptyProject(), sheets(entered()));
    expect(notes(got)).toEqual([]);
    expect(got.project.messages.filter((m) => subscribersOf(got.project, m).includes('FCC-A'))).toHaveLength(2);
    const not = await planCsv(emptyProject(), sheets(at(entered(), 0)));
    expect(not.project.messages.filter((m) => subscribersOf(not.project, m).includes('FCC-A'))).toEqual([]);
  });

  it('an upgrade offers such a message as a source, and not one that is never sent', () => {
    const label = (p: Project) => {
      const newId = giver(20000);
      let d = designOfStored(kept(p));
      const fcc = d.devices.find((x) => x.name === 'FCC-A')!;
      const gone = d.subscriptions.find((s) => s.device === fcc.id)!;
      d = done(unsubscribe(d, gone.id));
      for (const id of [...d.definitions, ...d.interfaces].flatMap((x) => x.revisions.map((r) => r.id))) d = done(release(d, id, 'A. Reviewer', '2026-12-25'));
      d = done(reviseFrom(d, fcc.interfaceRevision!, '1.1', newId));
      const next = d.interfaces.flatMap((x) => x.revisions).find((r) => r.basedOn === fcc.interfaceRevision)!;
      const { choices } = upgradeWith(d, [fcc.id], next.id, {}, newId);
      return choices.find((c) => c.key.startsWith('needs:'))!.options.map((o) => o.label).join('\n');
    };
    expect(label(entered())).not.toContain('cannot be chosen');
    expect(label(at(entered(), 0))).toContain('cannot be chosen. It is not completely defined.');
  });
});
