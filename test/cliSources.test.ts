// @vitest-environment node
import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import { EXIT } from '../src/cli/result';
import { rename } from '../src/core/rename';
import { emptyProject } from '../src/core/model/empty';
import { sourceLoss, type NeedResult } from '../src/core/sourceLoss';
import { setSourceNeed, type SourceNeedFields } from '../src/core/sourceNeeds';
import type { Project } from '../src/core/model/types';
import { open } from '../src/cli/project';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { folderOf, held, released } from './cliFolder';

/* Issue #406: `sources <folder>` prints what core/sourceLoss.ts says of the needs of the project, and nothing of its own. */

const base = redundantExample();
const lru = (name: string) => base.devices.find((d) => d.id === name)!.uid!;
const CAS = 'ICD-SIG-0611';
const ALT = 'ICD-SIG-0612';
const need = (p: Project, f: Partial<SourceNeedFields> = {}): Project => {
  const r = setSourceNeed(p, { signalId: CAS, receiver: lru('FCC-2'), nominal: 2, minimum: 1, ...f });
  if (r.refused !== undefined) throw new Error(r.refused);
  return r.project;
};
/** ADC-2 also receives what ADC-1 sends, so it may only pass it on. */
function forwarding(): Project {
  const can = base.buses[0];
  const names = ['ADC-1', 'ADC-2', 'FCC-1'];
  const sent = [{ from: 'ADC-1', to: ['ADC-2', 'FCC-1'] }, { from: 'ADC-2', to: ['FCC-1'] }];
  return {
    ...emptyProject(),
    signals: [{ id: CAS, name: 'Airspeed', type: 'float' }],
    buses: [can],
    devices: names.map((id, i) => ({ id, uid: `ICD-DEV-000${i + 1}`, title: id, ports: [{ id: 'P1', name: 'CAN1', bus: can.name }], diagram: { x: 0, y: 0 } })),
    messages: sent.map((_, i) => ({ id: `ICD-MSG-000${i + 1}`, name: `Air${i + 1}`, subsystemId: '', signalIds: [CAS], requirements: [] })),
    realizations: sent.map((_, i) => ({ id: `R${i + 1}`, messageId: `ICD-MSG-000${i + 1}`, bus: can.name, title: '', frames: [{ id: `R${i + 1}-F1`, address: `0x${i + 1}`, rateHz: 50, payloadBytes: 8 }] })),
    roles: Object.fromEntries(sent.map((x, i) => [`ICD-MSG-000${i + 1}`, Object.fromEntries([[x.from, 'P'], ...x.to.map((d) => [d, 'S'])])])),
  } as Project;
}

const made: string[] = [];
const folder = (p: Project) => { const f = folderOf(p); made.push(f); return f; };
afterAll(() => made.forEach((f) => rmSync(f, { recursive: true, force: true })));
const json = async (f: string, ...more: string[]) => { const r = await run(['sources', f, '--json', ...more]); return { code: r.code, ...JSON.parse(r.stdout) }; };

const MET = need(base);
const NOT_MET = need(base, { minimum: 2 });
const UNKNOWN = need(forwarding(), { receiver: 'ICD-DEV-0003', losses: [] });

describe('the exit code', () => {
  it('is 0 when every need is met', async () => {
    const r = await run(['sources', folder(MET)]);
    expect(r.code).toBe(EXIT.ok);
    expect(r.stdout).toContain('1 need: 1 met, 0 not met, 0 unknown.');
  });
  it('is 20 when a need is not met, and names what fails', async () => {
    const r = await run(['sources', folder(NOT_MET)]);
    expect(r.code).toBe(EXIT.failing);
    expect(r.stdout).toContain('[Calibrated Airspeed] at FCC-2: not met');
    expect(r.stdout).toContain('1 of 2 sources left after the loss of ADC-L, as modelled: not met.');
    expect(r.stdout).toContain('Goes by the modelled connections only. This is no safety analysis.');
  });
  it('is 21 when it is unknown, and says why', async () => {
    const r = await run(['sources', folder(UNKNOWN)]);
    expect(r.code).toBe(EXIT.unassessed);
    expect(r.stdout).toContain('Airspeed at FCC-1: unknown');
    expect(r.stdout).toContain('ADC-2 also receives this signal, from ADC-1. It may only pass it on.');
  });
  it('is 20 when one need is not met and another unknown, and follows --fail-on', async () => {
    const f = folder(need(UNKNOWN, { receiver: 'ICD-DEV-0002', nominal: 3 }));
    expect((await run(['sources', f])).code).toBe(EXIT.failing);
    expect((await run(['sources', f, '--fail-on', 'unassessed'])).code).toBe(EXIT.unassessed);
    expect((await run(['sources', f, '--fail-on', 'none'])).code).toBe(EXIT.ok);
    expect((await run(['sources', f, '--fail-on', 'warning'])).code).toBe(EXIT.usage);
  });
});

describe('the JSON', () => {
  it('says what the core says, with the IDs beside the names', async () => {
    const f = folder(need(need(base), { signalId: ALT, minimum: 2, separateBuses: true, own: [{ device: lru('ADC-L'), reason: 'Has its own probe.' }] }));
    const { project } = await open(f);
    const core = sourceLoss(project, project.sourceNeeds!);
    const r = await json(f);
    const names = (all: { name: string }[]) => all.map((x) => x.name);
    const standing = (x: NeedResult['nominal'] | { state: string; surviving: { name: string }[]; doubtful: { name: string }[]; sure: number; possible: number }) => ({
      state: x.state, sure: x.sure, possible: x.possible,
      surviving: x.surviving.map((s) => (typeof s === 'string' ? s : s.name)), doubtful: x.doubtful.map((s) => (typeof s === 'string' ? s : s.name)),
    });
    expect(r.needs.map((n: any) => n.id)).toEqual(core.map((n) => n.need.id));
    for (const [i, n] of r.needs.entries()) {
      const c = core[i];
      expect(n.state).toBe(c.state);
      expect(standing(n.nominal)).toEqual(standing(c.nominal));
      expect(n.receiver).toEqual({ id: lru('FCC-2'), name: 'FCC-2' });
      expect(n.signal.id).toBe(c.need.signalId);
      expect(n.nominal.surviving[0]).toEqual({ id: lru(c.nominal.surviving[0]), name: c.nominal.surviving[0] });
      for (const [list, of] of [[n.losses, c.losses], [n.shared, c.shared]] as const) {
        expect(list.map(standing)).toEqual(of.map(standing));
        expect(list.map((x: any) => x.loss.kind)).toEqual(of.map((x) => x.loss.kind));
        expect(list.map((x: any) => names(x.lost))).toEqual(of.map((x) => x.lost));
      }
    }
    expect(r.needs[1].asked.own).toEqual([{ id: lru('ADC-L'), name: 'ADC-L', reason: 'Has its own probe.' }]);
    const bus = r.needs[0].losses.find((x: any) => x.loss.kind === 'bus').loss;
    expect(bus.id).toBe(project.buses.find((b) => b.name === bus.name)!.id);
    const wire = r.needs[0].losses.find((x: any) => x.loss.kind === 'connection').loss;
    expect(wire.lru.id).toMatch(/^ICD-DEV-/);
    expect(wire.port.id).toBeTruthy();
    expect(r.summary).toEqual({ needs: 2, met: core.filter((x) => x.state === 'met').length, notMet: core.filter((x) => x.state === 'not met').length, unknown: core.filter((x) => x.state === 'unknown').length });
  });
});

describe('what is unknown in the JSON', () => {
  it('names the source and where it may have the value from', async () => {
    const r = await json(folder(UNKNOWN));
    expect(r.needs[0].unknown).toEqual([{ kind: 'forwards', source: { id: 'ICD-DEV-0002', name: 'ADC-2' }, from: [{ id: 'ICD-DEV-0001', name: 'ADC-1' }], text: expect.stringContaining('It may only pass it on.') }]);
    expect(r.summary).toEqual({ needs: 1, met: 0, notMet: 0, unknown: 1 });
  });
});

describe('a need of a baseline', () => {
  it('is read from the baseline with --baseline', async () => {
    const p = released();
    const signalId = p.messages.flatMap((m) => m.signalIds)[0];
    const receiver = p.devices[0].uid!;
    const f = folder(need(p, { signalId, receiver }));
    expect((await json(f)).needs).toHaveLength(1);
    expect((await json(f, '--baseline', '2.4')).needs).toEqual([]);
  });
});

describe('a project without needs', () => {
  it('says so, passes, and is not written to', async () => {
    const f = folder(base);
    const before = held(f);
    const r = await run(['sources', f]);
    expect(r.code).toBe(EXIT.ok);
    expect(r.stdout).toContain('This project has no needs for independent sources.');
    expect(await json(f)).toMatchObject({ code: EXIT.ok, needs: [], summary: { needs: 0 } });
    expect(held(f)).toEqual(before);
  });
});

describe('a renamed LRU', () => {
  it('goes by its new name, under the same IDs', async () => {
    const was = await json(folder(NOT_MET));
    const f = folder(rename(rename(NOT_MET, 'devices' as never, 'FCC-2', 'FLIGHT-B'), 'devices' as never, 'ADC-L', 'PROBE-1'));
    const now = await json(f);
    expect(now.needs[0].receiver).toEqual({ id: was.needs[0].receiver.id, name: 'FLIGHT-B' });
    expect(now.needs[0].id).toBe(was.needs[0].id);
    expect(now.needs[0].state).toBe(was.needs[0].state);
    const text = (await run(['sources', f])).stdout;
    expect(text).toContain('at FLIGHT-B: not met');
    expect(text).toContain('after the loss of PROBE-1');
    expect(text).not.toMatch(/FCC-2|ADC-L/);
  });
});
