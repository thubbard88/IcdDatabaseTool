import { describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { columnOfTarget } from '../src/webview/lib/bindings/columns';
import { endpointCountAt, endpointCounts } from '../src/webview/lib/bindings/counts';
import { designAlone } from '../src/webview/lib/bindings/designAlone';
import { addConfiguration, addTarget } from '../src/webview/lib/bindings/edit';
import { writeNames } from '../src/webview/lib/bindings/entry';
import { pathsOfLru } from '../src/webview/lib/bindings/paths';
import { resolve } from '../src/webview/lib/bindings/resolve';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { fromFiles, toFiles } from './present';

/* What makes a name quick to enter where there are many LRUs (issue 373): the design is not worked out anew for it. */

function start() {
  const p = named(fromFiles(toFiles(sampleProject())));
  const sil = addTarget(p, { key: 'sil', name: 'SIL', kind: 'software', names: 'lru' });
  const fti = addTarget(sil.project!, { key: 'fti', name: 'Recorder', kind: 'observer', names: 'target' });
  const c = addConfiguration(fti.project!, { name: 'Desktop SIL', default: sil.id!, lrus: {}, observers: [fti.id!] });
  return { p: c.project!, sil: sil.id!, fti: fti.id!, configuration: c.id! };
}
const put = (p: Project, target: string, device: string, at: number, field: string, value: string) =>
  writeNames(p, [pathRows(p, device)[at]], columnOfTarget(p, target)!, field, value, true).project!;
/** The same project in objects that nothing was worked out for. */
const anew = (p: Project): Project => structuredClone(p);

describe('the design without the names beside it', () => {
  it('stays the same object, with all its paths, when a name beside the ICD is entered, and is another after an edit of the ICD', () => {
    const { p, sil } = start();
    // The first name gives its port an ID where it had none.
    const a = put(p, sil, 'EICAS', 0, 'path', 'sil.a');
    const b = put(a, sil, 'EICAS', 1, 'path', 'sil.b');
    expect(designAlone(b)).toBe(designAlone(a));
    expect(pathsOfLru(b, 'EICAS')).toBe(pathsOfLru(a, 'EICAS'));
    expect(designAlone(b).signalBindings).toBeUndefined();
    const c = put(b, 'ICD-TGT-0001', 'EICAS', 1, 'variable', 'in.other');
    expect(designAlone(c)).not.toBe(designAlone(b));
    const d = { ...b, realizations: [] };
    expect(pathsOfLru(d, 'EICAS')).not.toEqual(pathsOfLru(b, 'EICAS'));
    // Undo comes back to the version of before.
    expect(designAlone({ ...b })).toBe(designAlone(b));
  });

  it('gives the resolver and the counts what they find in a project that is read anew, after edits of every kind', () => {
    const { p, sil, fti, configuration } = start();
    const edits: ((q: Project) => Project)[] = [
      (q) => put(q, sil, 'EICAS', 0, 'path', 'sil.a'),
      (q) => put(q, sil, 'EICAS', 1, 'path', 'sil.a'),
      (q) => put(q, fti, 'ADC-1', 0, 'path', 'CH1'),
      (q) => put(q, 'ICD-TGT-0001', 'EICAS', 0, 'variable', 'in.other'),
      (q) => put(q, sil, 'ADC-1', 2, 'path', 'sil.c'),
      (q) => ({ ...q, realizations: q.realizations.filter((r) => r.messageId !== 'ICD-MSG-0143') }),
      (q) => put(q, sil, 'ADC-1', 3, 'path', 'sil.d'),
      (q) => ({ ...q, configurations: q.configurations!.map((x) => ({ ...x, lrus: { ...x.lrus, [q.devices[0].uid!]: 'off' as const } })) }),
      (q) => put(q, sil, 'EICAS', 0, 'path', ''),
    ];
    let q = p;
    for (const edit of edits) {
      q = edit(q);
      const other = anew(q);
      expect(resolve(q, q, configuration)).toEqual(resolve(other, other, configuration));
      for (const t of [sil, fti, 'ICD-TGT-0001']) {
        const all = endpointCounts(q, t, configuration);
        expect(all).toEqual(endpointCounts(other, t, configuration));
        for (const [lru, own] of all.lrus) expect(endpointCountAt(q, t, lru, configuration)).toBe(own);
      }
    }
    expect(endpointCountAt(q, sil, 'ICD-DEV-GONE', configuration)).toBeUndefined();
  });
});
