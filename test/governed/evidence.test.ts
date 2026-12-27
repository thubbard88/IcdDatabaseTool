// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasReal } from '../postgresServer';
import { CHECKER, checking, type Checking } from './checking';
import { setting, type Setting } from './setting';

/** The second check of a governed project (docs/design/release-policy.md, section 4), and each way in which somebody could try to do without it. */
const ENGINES: [string, boolean][] = [['the embedded engine', true], ...(hasReal ? [['a real server', false] as [string, boolean]] : [])];
describe.each(ENGINES)('a second check on %s', (_, inside) => {
  let s: Setting;
  let c: Checking;
  beforeAll(async () => { s = await setting({ embedded: inside }); c = checking(s); await c.name('checker'); }, 60_000);
  afterAll(() => s?.stop());

  it('lets a project be released once the account of a checker found nothing that blocks', async () => {
    const { id: p, name } = await c.ready();
    expect(await c.lines('problems', p)).toEqual([]);
    const listed = (await s.rows('checker', 'select icd_governed.to_check() as x'))[0].x as { projects: object[] };
    expect(listed.projects).toContainEqual(expect.objectContaining({ project: p, name, revision: 'r2', evidence: null, recheck: CHECKER }));
    await c.approveAll(p);
    expect(await c.release(p, '1')).toMatchObject({ ok: false, why: expect.stringContaining('r2 has not been checked independently. The checker was last seen on ') });
    const made = await c.check(p);
    expect(made).toMatchObject({ ok: true, passed: true });
    expect(await c.fitting(p)).toBe(made.event);
    expect(await c.release(p, '1')).toMatchObject({ ok: true });
    expect(await c.lines('verify', p)).toEqual([]);
  });
});
