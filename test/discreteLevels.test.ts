// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { judge } from '../src/core/checks';
import { analyse } from '../src/core/checks/analysis';
import { discreteLevels } from '../src/core/checks/discretes';
import type { Project } from '../src/core/model/types';
import { sampleProject } from '../src/webview/model/sample';

/* Issue 408: the levels of a discrete are compared in Checks too, and not only in the form. */

const base = sampleProject();
const link = base.discreteLinks[0];
/** The sample with these values on its first discrete link, and no other link. */
const withLevels = (closed: string, ground: string, open: string): Project => ({
  ...base, discreteLinks: [{ ...link, source: [['Voltage when closed', closed]], receiver: [['Reads ground below', ground], ['Reads open above', open]] }],
});
const report = (p: Project) => judge(analyse(p), [discreteLevels]);
const about = base.buses.find((b) => b.name === link.bus)!.id;

describe('the levels of a discrete in Checks', () => {
  it('says nothing and passes where they fit, also with other units', () => {
    expect(report(withLevels('500 mV', '<1.5 V', '1.5 V'))).toEqual({ findings: [], unassessed: [], passing: ['Every discrete level fits its receiver'] });
  });

  it('warns when the closed output does not read as ground, with both values and both LRUs', () => {
    for (const closed of ['2 V', '1.5 V']) {
      const { findings, passing } = report(withLevels(closed, '1.5 V', '3.5 V'));
      expect(findings).toEqual([{
        id: `discrete-ground:${about}`, rule: 'discrete-ground', level: 'Warning', item: link.bus, where: 'discretes', devices: [link.from, link.to],
        text: `${link.from} gives ${closed} when closed, but ${link.to} reads ground only below 1.5 V.`,
        actual: closed, expected: 'below 1.5 V', evidence: `${closed} | 1.5 V`,
        targets: [{ label: link.bus, action: 'Open', screen: 'discretes', param: link.discretes[0].id }],
      }]);
      expect(passing).toEqual([]);
    }
  });

  it('warns when ground and open overlap', () => {
    expect(report(withLevels('0.5 V', '4 V', '3.5 V')).findings).toMatchObject([{
      id: `discrete-overlap:${about}`, level: 'Warning', devices: [link.from, link.to], evidence: '4 V | 3.5 V',
      text: `${link.to} reads ground below 4 V, which overlaps open above 3.5 V, on the link from ${link.from}.`,
    }]);
  });

  it('does not assess a value that is missing or cannot be read, and warns of none', () => {
    const r = report(withLevels('about half', '1.5 V', ''));
    expect(r.findings).toEqual([]);
    expect(r.passing).toEqual([]);
    expect(r.unassessed).toEqual([
      { item: link.bus, where: 'discretes', param: link.discretes[0].id, text: `The voltage when closed of ${link.from}, "about half", cannot be read, so it is not checked against what ${link.to} reads as ground.` },
      { item: link.bus, where: 'discretes', param: link.discretes[0].id, text: `"Reads open above" of ${link.to} is not stated, so it is not checked for an overlap with what it reads as ground.` },
    ]);
  });

  it('names each value that is missing', () => {
    expect(report(withLevels('', '', '3.5 V')).unassessed.map((u) => u.text)).toEqual([
      `The voltage when closed of ${link.from} is not stated, and "Reads ground below" of ${link.to} is not stated, so it is not checked against what ${link.to} reads as ground.`,
      `"Reads ground below" of ${link.to} is not stated, so it is not checked for an overlap with what it reads as ground.`,
    ]);
  });

  it('tells two links of one bus apart', () => {
    const one = withLevels('2 V', '1.5 V', '3.5 V');
    const back = { ...one.discreteLinks[0], from: link.to, to: link.from, discretes: [{ ...link.discretes[0], id: 'ICD-DSC-0009' }] };
    expect(report({ ...one, discreteLinks: [...one.discreteLinks, back] }).findings.map((f) => f.id)).toEqual([`discrete-ground:${about}/${link.discretes[0].id}`, `discrete-ground:${about}/ICD-DSC-0009`]);
  });

  it('says nothing of a link without a discrete, or of a project without one', () => {
    const empty = { ...base, discreteLinks: [{ ...link, discretes: [] }] };
    for (const p of [empty, { ...base, discreteLinks: [] }]) expect(report(p)).toEqual({ findings: [], unassessed: [], passing: [] });
  });
});
