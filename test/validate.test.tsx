import { cleanup, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { format2, format3 } from './folder';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { SCREENS } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import { fromFiles, toFiles } from './present';

const files = () => toFiles(sampleProject());
const altered = (name: string, change: (v: any) => unknown, f = files()) => { return { ...f, [name]: JSON.stringify(change(JSON.parse(f[name]))) }; };

describe('shape', () => {
  it.each([
    ['null collection', 'signals.json', () => null, /^signals\.json: expected (a|an) .*, found null\./],
    ['wrong container', 'realizations.json', () => ({}), /^realizations\.json: expected a.*list.*, found an object/],
    ['missing nested field', 'realizations.json', (v: any) => { delete v[0].frames; return v; }, /^realizations\.json at \[0\]\.frames: expected .*, found nothing/],
    ['wrong nested type', 'devices.json', (v: any) => { v[1].ports[0].bus = 7; return v; }, /^devices\.json at \[1\]\.ports\[0\]\.bus: expected .*text.*, found .*7/],
    ['wrong field in a shared file', 'messages.json', (v: any) => { v.messages[0].signalIds = 'x'; return v; }, /^messages\.json at messages\[0\]\.signalIds: expected .*list/],
  ])('%s is refused, naming the file and field', (_n, file, change, message) => {
    expect(() => fromFiles(altered(file, change as (v: any) => unknown, format3(sampleProject())))).toThrow(message);
  });
  it.each([
    ['null collection', 'signals.json', () => null, /^signals\.json: expected (a|an) .*, found null\./],
    ['missing nested field', 'messages/ICD-MSG-0142.json', (v: any) => { delete v.realizations[1].realization.frames; return v; }, /^messages\/ICD-MSG-0142\.json at realizations\[1\]\.realization\.frames: expected .*, found nothing/],
    ['wrong type in a device', 'devices/ICD-DEV-0004.json', (v: any) => { v.device.ports[0].bus = 7; return v; }, /^devices\/ICD-DEV-0004\.json at device\.ports\[0\]\.bus: expected .*text.*, found .*7/],
    ['wrong type in a definition', 'definitions/ICD-DEF-0142/R1.json', (v: any) => { v.revision.signalIds = 'x'; return v; }, /^definitions\/ICD-DEF-0142\/R1\.json at revision\.signalIds: expected .*list/],
    ['the same in the committed design', 'committed/definitions/ICD-DEF-0142/R1.json', (v: any) => { v.revision.signalIds = 'x'; return v; }, /^committed\/definitions\/ICD-DEF-0142\/R1\.json at revision\.signalIds: expected .*list/],
    ['missing place', 'messages/ICD-MSG-0142.json', (v: any) => { delete v.place; return v; }, /^messages\/ICD-MSG-0142\.json at place: expected a number/],
    ['missing record', 'devices/ICD-DEV-0004.json', () => ({ place: 1 }), /^devices\/ICD-DEV-0004\.json has no "device"/],
    ['a record under the name of another', 'devices/ICD-DEV-0004.json', (v: any) => { v.device.id = 'ICD-DEV-0005'; return v; }, /^devices\/ICD-DEV-0004\.json does not hold the record it is named after, but ICD-DEV-0005/],
    ['a release by hand', 'definitions/ICD-DEF-0142/R1.json', (v: any) => { v.revision.state = 'released'; return v; }, /^definitions\/ICD-DEF-0142\/R1\.json at revision\.state: .*has none/],
  ])('%s in a file of its own is refused, naming the file and field', (_n, file, change, message) => {
    expect(() => fromFiles(altered(file, change as (v: any) => unknown))).toThrow(message);
  });

  it('opens an older project that has no sampling methods or committed copy, with nothing pending', () => {
    const before = format2(sampleProject());
    const { committed: _c, ...v } = JSON.parse(before['changes.json']);
    const old = { ...before, 'changes.json': JSON.stringify({ ...v, changes: [{ id: 'x' }], compare: [] }) };
    const p = named(fromFiles(old));
    expect(p.samplingMethods).toBeUndefined();
    expect(p.committed.signals).toEqual(p.signals);
    expect(p).not.toHaveProperty('changes');
    expect(named(fromFiles(toFiles(p)))).toEqual(p);
  });
});

describe('references', () => {
  it('are reported as errors, in a project that still opens on every screen', () => {
    const p = fromFiles(toFiles((() => {
      const q = sampleProject();
      q.messages[0].signalIds.push('NO-SIGNAL');
      q.messages[1].subsystemId = 'NO-SUBSYSTEM';
      q.realizations[0].bus = 'NO-BUS';
      q.realizations[1].messageId = 'NO-MESSAGE';
      q.realizations[2].frames[0].rateHz = 0;
      q.devices[0].ports[0].bus = 'NO-BUS';
      q.mappings.push({ device: 'NO-DEVICE', signalId: 'NO-SIGNAL', variable: 'v', type: 't', requirement: '' });
      q.connectors[0].dev = 'NO-DEVICE';
      q.roles['NO-MESSAGE'] = { 'NO-DEVICE': 'P' };
      q.discreteLinks[0].to = 'NO-DEVICE';
      q.signals[0].rateHz = -1;
      q.signals.push({ ...q.signals[1] });
      return q;
    })()));
    const text = runChecks(p).findings.map((f) => `${f.level} ${f.item} ${f.text}`).join('\n');
    for (const x of [/signal NO-SIGNAL, which does not exist/, /subsystem NO-SUBSYSTEM/, /bus NO-BUS/, /message NO-MESSAGE/, /rate of 0 Hz/, /rate of -1 Hz/, /device NO-DEVICE/]) expect(text).toMatch(x);
    for (const s of SCREENS) {
      window.location.hash = `#/${s.id}`;
      expect(() => render(<ProjectProvider initial={p}><Shell /></ProjectProvider>), s.id).not.toThrow();
      cleanup();
    }
  });
});
