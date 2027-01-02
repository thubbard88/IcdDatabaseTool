// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project } from '../../src/core/model/types';
import { TABLES } from '../../src/storage/postgresTables';
import { instanceShapeProblems, shapeOf, type Shape } from '../../src/core/stored/validate';
import { withDiscreteName } from '../../src/core/discreteVariables';
import { withBlocks } from '../blocks/fixture';
import { withIntegration } from '../integrationFixture';
import { hasReal } from '../postgresServer';
import { releasable } from '../releaseFixture';
import { setting, type Setting } from './setting';

/** The server refuses in a governed project what the workbench could not open again. It goes by the same checks, so both have to say the same. */

type Path = (string | number)[];
const at = (v: any, path: Path): any => path.reduce((x, k) => x?.[k], v);
/** The value with something else at the end of a path, or with nothing there. */
const put = (v: unknown, path: Path, x: unknown): unknown => { const out = structuredClone(v); const end = at(out, path.slice(0, -1)); if (x === undefined && !Array.isArray(end)) delete end[path.at(-1)!]; else end[path.at(-1)!] = x ?? null; return out; };
/** Paths to one of each kind of place: the first two elements of every list. */
function places(v: unknown, path: Path = []): Path[] {
  if (typeof v !== 'object' || v === null) return [path];
  return [...(path.length ? [path] : []), ...Object.entries(v).slice(0, Array.isArray(v) ? 2 : undefined).flatMap(([k, x]) => places(x, [...path, Array.isArray(v) ? Number(k) : k]))];
}
const ODD: unknown[] = [undefined, null, '', 'odd', 'a|b', 7, true, [], {}, [null], [1], ['a', 'b'], { id: 'x' }, 'ICD-DEV-0001', 2];

describe.skipIf(!hasReal)('what the server takes', () => {
  let s: Setting;
  let project: Record<string, unknown>;
  beforeAll(async () => {
    s = await setting();
    const { kept } = await import('../../src/core/stored/records');
    project = JSON.parse(JSON.stringify(kept(withBlocks(withDiscreteName(withIntegration(releasable()), 'FCC-A', 'ICD-DSC-0001', { variable: 'dout.healthy', simulation: 'Sim/Healthy' }) as Project))));
  }, 60_000);
  afterAll(() => s?.stop());
  const takes = async (values: unknown[], key: string): Promise<boolean[]> => (await s.server.sql(
    `select icd_governed.readable(v.value, icd_governed.shapes() -> 'parts' -> $2) as x from json_array_elements($1::json) with ordinality v order by v.ordinality`, [JSON.stringify(values), key])).map((r) => r.x as boolean);

  it('is what the workbench opens, whatever single value is odd', async () => {
    const all = { ...project };
    expect(all.signalBindings).toBeTruthy();
    // The odd values are put into the first two of a list, so the variable of a discrete goes to the front.
    (all.mappings as { discreteId?: string }[]).sort((a, b) => Number(b.discreteId !== undefined) - Number(a.discreteId !== undefined));
    expect((all.mappings as { discreteId?: string }[])[0].discreteId).toBeTruthy();
    let refused = 0;
    let taken = 0;
    for (const [key, value] of Object.entries(all)) {
      if (['baselines', 'committed'].includes(key) || value === undefined || value === null) continue;
      const root = { v: value };
      const values = [value, ...places(root).slice(0, 400).flatMap((path) => ODD.map((x) => (put(root, path, x) as { v?: unknown }).v ?? null))];
      const answers = await takes(values, key);
      values.forEach((x, i) => {
        const opens = instanceShapeProblems(key, x).length === 0;
        if (answers[i] !== opens) expect({ key, x: JSON.stringify(x)?.slice(0, 500), server: answers[i], problems: instanceShapeProblems(key, x) }).toEqual('the same');
        if (opens) taken += 1; else refused += 1;
      });
      expect([key, answers[0]]).toEqual([key, true]);
    }
    expect(refused).toBeGreaterThan(2000);
    expect(taken).toBeGreaterThan(500);
  }, 120_000);

  it('knows every check the workbench has, and every table', async () => {
    const kinds = new Set<string>();
    const walk = (x: Shape) => {
      if (typeof x === 'string') { kinds.add(x); return; }
      kinds.add(Object.keys(x)[0]);
      if ('must' in x) [...Object.values(x.must), ...Object.values(x.may)].forEach(walk);
      if ('list' in x) walk(x.list); if ('map' in x) walk(x.map); if ('revised' in x) walk(x.revised); if ('all' in x) x.all.forEach(walk);
      if ('when' in x) { walk(x.then); walk(x.else); }
    };
    for (const k of ['committed', 'history', 'targets', 'signalBindings', 'configurations', 'lastChanged', 'requirementIds', 'blocks', 'blockTypes', 'blockPlaces', 'blockSettings']) walk(shapeOf(k));
    expect([...kinds].sort()).toEqual(['all', 'any', 'bool', 'is', 'key', 'like', 'list', 'map', 'must', 'number', 'oneOf', 'ownParts', 'path', 'revised', 'subject', 'text', 'tuple', 'when'].sort());
    const [{ x }] = await s.server.sql(`select icd_governed.shapes() -> 'tables' as x`);
    expect(x).toEqual(TABLES);
  });

  it('is nothing with a number the workbench cannot hold, a key that is there twice, or half a character', async () => {
    const one = async (text: string, shape = '"any"') => (await s.server.sql('select icd_governed.readable($1::json, $2::jsonb) as x', [text, shape]))[0].x;
    for (const good of ['1e308', '[1.5, -1e308, 1e-400]', '{"a":{"a":1},"b":"1e400"}', '"\\ud83d\\ude00"', '1.7976931348623157e308']) expect([good, await one(good)]).toEqual([good, true]);
    for (const bad of ['1e400', '[{"a":[-1e400]}]', '1e999999999', `1${'0'.repeat(400)}`, '{"a":1,"a":2}', '[{"b":{"a":1,"a":1}}]', '"\\ud83d"', '"\\u0000"']) expect([bad.slice(0, 30), await one(bad)]).toEqual([bad.slice(0, 30), false]);
  });
});
