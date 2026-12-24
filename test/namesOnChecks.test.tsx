import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { validate } from '../src/cli/assess';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { reportCsv, sortFindings } from '../src/webview/lib/dispositions';
import { newlyOpen } from '../src/webview/lib/guided/review';
import { navigate } from '../src/webview/lib/router';
import { setBusSetting } from '../src/webview/lib/busEdit';
import { realizationText } from '../src/webview/lib/sources';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { oneDiffers, onOneBus } from './codec/sources';

/* Issue #252: a row, a link and the second row of tabs say the message and the bus. The ID stands small beside it. */

const ONLY_ID = /^(Open |Open in Messages: |Open frame: |Show in Checks: )?ICD-PHY-/;
/** Every rule about a realization has something to say. */
function faulty(): Project {
  const p = sampleProject();
  const [can, words] = p.realizations;
  Object.assign(can.frames[0], { priority: 3 });
  const fields = can.frames[0].layout!.fields;
  fields[1].start = fields[0].start;
  words.unassignedLayout = structuredClone(can.frames[0].layout);
  p.realizations[2].frames[0] = { ...p.realizations[2].frames[0], address: '0x18F', payloadBytes: 9, rateHz: 1 };
  p.realizations[3].frames[0] = { ...p.realizations[3].frames[0], address: '0xFFFF' };
  return p;
}

describe('what a realization is called', () => {
  it('says the message and the bus, and the LRU where several send it', () => {
    const p = sampleProject();
    expect(p.realizations.slice(0, 3).map((r) => realizationText(p, r))).toEqual(['AirData_Status on CAN-A', 'AirData_Status on A429-TX3', 'AirData_Rates on CAN-A']);
    const q = redundantExample();
    expect(q.realizations.map((r) => realizationText(q, r))).toEqual(['AirData_Status from ADC-L on CAN-A', 'AirData_Status from ADC-C on CAN-B', 'AirData_Status from ADC-R on CAN-C']);
    expect(realizationText(p, { messageId: 'ICD-MSG-9999', bus: 'CAN-A' })).toBe('ICD-MSG-9999 on CAN-A');
  });
  it('is so in every row and every place a row leads to', () => {
    const rules = new Set<string>();
    for (const p of [sampleProject(), faulty(), redundantExample(), onOneBus(['0x18F', '0x18F', '0x191']), oneDiffers()]) {
      const report = runChecks(p);
      for (const f of report.findings) { if (f.record) rules.add(f.rule); expect([f.item, ...f.targets.map((t) => t.label)].filter((x) => ONLY_ID.test(x)), f.rule).toEqual([]); }
      for (const u of report.unassessed) expect(u.item, u.text).not.toMatch(ONLY_ID);
      for (const x of [...report.findings, ...report.unassessed]) if (x.record) expect(p.realizations.map((r) => [r.id, realizationText(p, r)])).toContainEqual([x.record, x.item]);
    }
    expect([...rules].sort()).toEqual(expect.arrayContaining(['address', 'address-reused', 'not-carried', 'overlap', 'payload', 'priority', 'rate-faster', 'unassigned-layout']));
  });
  it('keeps the keys of the command line tool, which go by the ID', () => {
    const p = sampleProject();
    const rows = (q: Project) => (validate({ p: q, mark: (x: string) => x } as never).data as { unassessed: { key: string; item: string }[] }).unassessed;
    const unassessed = rows(p);
    const at = unassessed.find((u) => u.item === 'FCC_ModeCmd on CAN-A')!;
    expect(at.key).toMatch(/^unassessed:messages\/ICD-PHY-0304 on CAN-A\/[0-9a-f]{8}$/);
    expect(new Set(unassessed.map((u) => u.key)).size).toBe(unassessed.length);
    // A row for what is not timed for one reason goes by the IDs of all of them.
    const late = setBusSetting(sampleProject(), 'A429-TX3', 'Minimum word gap', 'four');
    expect(rows(late).find((u) => /^AirData_Status on A429-TX3$/.test(u.item) && /ICD-PHY-0302\//.test(u.key))!.key).toMatch(/^unassessed:messages\/ICD-PHY-0302\/[0-9a-f]{8}$/);
  });
  it('tells two on one bus apart in the report, and by what is newly open', () => {
    const p = sampleProject();
    const twin = { ...structuredClone(p.realizations[3]), id: 'ICD-PHY-0999', frames: [{ ...structuredClone(p.realizations[3].frames[0]), id: 'ICD-PHY-0999-F1' }] };
    const q = { ...p, realizations: [...p.realizations, twin] };
    const [was, now] = [runChecks(p), runChecks(q)];
    const csv = reportCsv(now, sortFindings(now, undefined));
    for (const id of ['ICD-PHY-0304', 'ICD-PHY-0999']) expect(csv).toContain(`"FCC_ModeCmd on CAN-A (${id})"`);
    expect(newlyOpen(was.unassessed, now.unassessed, undefined).some((u) => u.record === 'ICD-PHY-0999')).toBe(true);
  });
});

it('no row, button or link on Checks is an ID alone', () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  navigate('checks');
  render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>);
  const named = () => [...document.querySelectorAll('main a, main button, main th[scope=row]')].flatMap((x) => [x.getAttribute('aria-label'), x.textContent]).filter((x) => x && ONLY_ID.test(x));
  expect(named()).toEqual([]);
  const row = screen.getByText('No frame carries [Air Data Valid] and [Source Select].').closest('tr')!;
  fireEvent.click(within(row).getByRole('button', { name: 'AirData_Status on A429-TX3' }));
  expect(within(screen.getByRole('region', { name: 'Finding details' })).getByText('ICD-PHY-0302')).toBeTruthy();
  expect(named()).toEqual([]);
  expect(document.querySelector('.studio-tabs p')!.textContent).toBe('AirData_Status on A429-TX3 ICD-PHY-0302');
});
