import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { editRecords } from '../src/webview/lib/editRecords';
import { fullCode } from '../src/webview/lib/descriptions/entry';
import { neededOn } from '../src/webview/lib/expected/limits';
import { encodingOf } from '../src/webview/lib/fieldDetails';
import { frameItems } from '../src/webview/lib/frameSelection';
import { rateNote } from '../src/webview/lib/frames';
import { edit } from '../src/webview/lib/instances/edit';
import type { InterfaceInput } from '../src/webview/lib/instances/types';
import { busByName, signalById } from '../src/webview/lib/routing';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { CAS, twoPaths } from './lruFirstFixture';

/* A frame is judged on Messages by what its receivers need, as on Checks (issue #370). */

/** Only FCC-A is on CAN-A. Its input says what it needs, and the frame is sent at 5 Hz in steps of 1/8 kt. */
function start(limits: Partial<InterfaceInput>): Project {
  const { project, result } = editRecords(twoPaths(), (d) => edit(d, (next) => {
    const frame = next.definitions[0].revisions[0].encodings[1].frames[0];
    frame.rateHz = 5;
    const field = frame.layout!.fields.find((f) => f.signalId === CAS)!;
    field.code = { ...(field.code as object), scale: 0.125 } as never;
    Object.assign(next.interfaces.find((x) => x.revisions[0].name.startsWith('FCC'))!.revisions[0].inputs[0], limits);
  }));
  expect(result.problems).toEqual([]);
  return project;
}
const canOf = (p: Project) => p.realizations.find((r) => r.bus === 'CAN-A')!;
const fitOf = (p: Project) => {
  const r = canOf(p), l = r.frames[0].layout!, s = signalById(p, CAS)!;
  const item = frameItems(l, [CAS]).find((x) => 'field' in x && x.field.signalId === CAS)!;
  return encodingOf(l, item as never, s, busByName(p, r.bus), neededOn(p, r)(s)).fit!;
};
const rateFindings = (p: Project) => runChecks(p).findings.filter((f) => f.rule === 'rate' && f.item.includes('CAN-A') && f.item.includes('Calibrated'));

describe('a frame on Messages', () => {
  it('goes by the rate that its receiver needs, in the words of Checks', () => {
    const slow = start({ minRateHz: 10 });
    expect(rateNote(slow, canOf(slow))!.text).toContain('[Calibrated Airspeed] is sent at 5 Hz, slower than the 10 Hz that FCC-A needs by its own description');
    expect(rateFindings(slow)[0].text).toContain('slower than the 10 Hz that FCC-A needs by its own description');
    const enough = start({ minRateHz: 5 });
    expect(rateNote(enough, canOf(enough))!.ok).toBe(true);
    expect(rateFindings(enough)).toEqual([]);
  });
  it('goes by the step that its receiver needs', () => {
    expect(fitOf(start({ resolution: [{ signalId: CAS, value: 0.125 }] })).status).toBe('fits');
    expect(fitOf(start({ resolution: [{ signalId: CAS, value: 0.1 }] })).text).toBe('Steps of 0.125 kt; required is 0.1 kt, a step that FCC-A needs by its own description');
    expect(fitOf(start({})).text).toBe('Steps of 0.125 kt; required is 0.0625 kt');
  });
});

describe('small things that were said wrongly', () => {
  beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  it('completes the two bits of an SDI as those of an SSM', () => {
    expect([fullCode('sdi', '01', true), fullCode('sdi', '00', true), fullCode('sdi', '01 = left', true), fullCode('ssm', '11', true)]).toEqual(['01 = unit 1', '00 = all receivers', '01 = left', '11 = normal operation']);
  });
  it('does not say that a message can be chosen later where the input has one', () => {
    const p = twoPaths();
    const own = designOfStored(kept(p)).interfaces.find((x) => x.revisions[0].name.startsWith('FCC'))!;
    act(() => navigate('descriptions', undefined, { interface: own.id, tab: 'needs' }));
    render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Edit input Air data L' }));
    expect(within(screen.getByRole('form', { name: 'Edit an input' })).queryByText(/can be chosen later/)).toBeNull();
  });
});
