import { describe, expect, it } from 'vitest';
import { codesOf, conversionOf, readings, scalingLine } from '../src/webview/lib/analog';
import { analogCode } from '../src/webview/lib/analogCode';
import type { Integration } from '../src/webview/lib/bindings/data';
import { connectionPlan } from '../src/webview/lib/bindings/plan/build';
import { sampleProject } from '../src/webview/model/sample';
import type { AnalogChannel, Project } from '../src/webview/model/types';
import { A, analogProject, B, channelOf, editChannel } from './analogFixture';
import { FSW } from './bindingsResolverFixture';

const software: Integration = { configurations: [{ id: 'ICD-CFG-9', name: 'All software', default: FSW, lrus: {} }] };
const planOf = (p: Project) => connectionPlan({ ...p, ...software }, 'ICD-CFG-9').plan;
const of = (p: Project, id: string) => { const x = planOf(p); return [...x.frames, ...x.deliveries].filter((f) => f.frame === id); };
const unscaled = (p: Project) => planOf(p).diagnostics.filter((d) => d.code === 'analog-not-encoded');

describe('an analog channel in the connection plan', () => {
  it('has its ID, its quantity and its scaling in place of a frame, at both ends', () => {
    const p = sampleProject();
    for (const [id, scaling] of [[A, { engLow: -30, engHigh: 30, elecLow: 0.5, elecHigh: 4.5 }], [B, { engLow: -2, engHigh: 2, elecLow: -8, elecHigh: 8 }]] as const) {
      const found = of(p, id);
      expect(found.map((f) => 'subscription' in f).sort()).toEqual([false, true]);
      for (const f of found) expect(f).toMatchObject({ channel: true, quantity: 'voltage', scaling });
    }
    expect(unscaled(p)).toEqual([]);
    expect(planOf(p).formatVersion).toBe(2);
  });

  it('keeps the note, and has no scaling, where the design states no line', () => {
    const cases: AnalogChannel['scaling'][] = [undefined, { engLow: 1, engHigh: 1, elecLow: 0, elecHigh: 5 }, { engLow: 0, engHigh: 1, elecLow: 2, elecHigh: 2 }];
    for (const scaling of cases) {
      const p = editChannel(analogProject(), A, ({ scaling: _, ...c }) => ({ ...c, ...(scaling ? { scaling } : {}) }));
      expect(of(p, A).length).toBe(2);
      for (const f of of(p, A)) {
        expect(f).toMatchObject({ channel: true, quantity: 'voltage' });
        expect(f).not.toHaveProperty('scaling');
      }
      expect(unscaled(p).map((d) => [d.record, d.level])).toEqual([[A, 'warning'], [A, 'warning']]);
      expect(unscaled(p)[0].message).toContain('Analog I/O');
      expect(of(p, B)[0]).toHaveProperty('scaling');
    }
  });

  it('converts as the analog screens and the generated code do', () => {
    const p = analogProject();
    let ends = 0;
    for (const [id, bus] of [[A, 'ANA-SPL'], [B, 'ANA-TRIM']] as const) {
      const c = channelOf(p, id);
      const s = of(p, id)[0].scaling!;
      const slope = (s.elecHigh - s.elecLow) / (s.engHigh - s.engLow);
      const eng = (elec: number) => s.engLow + (elec - s.elecLow) / slope;
      const code = analogCode(p, bus, 'c', 'values', () => true).messages.flatMap((m) => m.ends);
      for (const e of [c.source, ...c.receivers].filter((x) => x.kind === 'converter')) {
        const codes = codesOf(e)!;
        const generated = code.find((x) => x.device === e.device)!;
        for (const raw of [codes.min, 0, 410, codes.max]) {
          expect(Number(generated.scale) * raw + Number(generated.offset)).toBeCloseTo(eng(codes.elec(raw)), 9);
          expect(conversionOf(c, e)!.scale * raw + conversionOf(c, e)!.offset).toBeCloseTo(eng(codes.elec(raw)), 9);
        }
        ends++;
      }
      expect(scalingLine(c)!.toEng(1)).toBeCloseTo(eng(1), 12);
      for (const r of c.receivers) for (const x of readings(c, r, p.signals.find((y) => y.id === c.signalId))) if (x.eng !== undefined) expect(x.eng).toBeCloseTo(eng(codesOf(r)?.elec(x.code!) ?? x.elec!), 9);
    }
    expect(ends).toBe(2);
    // By hand: code 410 of 12 bits over 0 to 5 V is 0.50048828 V, and 15 degrees to the volt from -30 at 0.5 V.
    const [surface] = of(p, A);
    expect(surface.scaling!.engLow + (410 * 5 / 4096 - 0.5) * 15).toBeCloseTo(-29.99267578, 8);
  });

  it('has the discretes apart, and names as not in the plan only those it has no entry for', () => {
    const p = sampleProject();
    const ids = p.discreteLinks.flatMap((l) => l.discretes.map((d) => d.id)).sort();
    expect(ids.length).toBeGreaterThan(0);
    expect(planOf(p).discretes!.map((d) => d.discrete)).toEqual(ids);
    expect(planOf(p)).not.toHaveProperty('notInPlan');
    const open = { ...p, discreteLinks: p.discreteLinks.map((l) => ({ ...l, to: '' })) };
    expect(planOf(open).notInPlan).toEqual({ discretes: ids });
    expect(planOf({ ...p, discreteLinks: [] })).not.toHaveProperty('discretes');
  });
});
