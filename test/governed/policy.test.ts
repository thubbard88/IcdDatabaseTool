// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { effectivePolicy, FILE_KINDS, LEVELS, policyChecksum, PRESETS, presetPolicy, readReleasePolicy, RULES, type PresetName } from '../../src/core/releasePolicy';
import { sampleProject } from '../../src/webview/model/sample';
import { CHECKER, checking, policyWith, reason, RECHECKED, WEAKER, type Checking } from './checking';
import { codeOf, setting, type Setting, type Who } from './setting';
import { hasReal } from '../postgresServer';

/** The release policy of a governed project (docs/design/release-policy.md, sections 1 and 3): the server reads it as the program does, and only a project manager changes it. */
const presets = Object.keys(PRESETS) as PresetName[];
const good = policyWith();
const without = (o: object, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
const ODD_VALUES = [null, 0, 1, 2, -1, 1.5, 1e300, 2 ** 53, true, false, '', 'own', 'Block', 'block ', 'é"\\\n\u2028\u007f', [], [null], ['block'], {}, { x: 1 }, { form: 1 }];
/** Policies that are right, and many that are not, one thing wrong in each. */
const policies: unknown[] = [
  ...ODD_VALUES, ...presets.map((x) => presetPolicy(x, 7)), good, RECHECKED, WEAKER,
  ...['form', 'number', 'preset', 'rules', 'files', 'recheck'].flatMap((k) => [without(good, k), ...ODD_VALUES.map((v) => ({ ...good, [k]: v }))]),
  ...Object.keys(RULES).flatMap((k) => [{ ...good, rules: without(good.rules, k) }, ...[...ODD_VALUES, ...LEVELS].flatMap((v) => [{ ...good, rules: { ...good.rules, [k]: v } }, { ...good, preset: 'own', rules: { ...good.rules, [k]: v } }])]),
  ...presets.flatMap((a) => presets.map((b) => ({ ...presetPolicy(a, 1), preset: b }))),
  { ...good, more: 1 }, { more: 1, ...good, form: 2 }, { ...without(good, 'files'), more: 1, other: 2 }, { ...good, 'a "key"\n': 1 }, { ...good, Form: 1 }, { ...good, rules: { ...good.rules, more: 'block' } }, { ...good, rules: { ...good.rules, constructor: 'block' } },
  { ...good, files: [...good.files].reverse() }, { ...good, files: [...good.files, ...good.files] }, { ...good, files: good.files.slice(1) }, { ...good, files: FILE_KINDS }, { ...good, preset: 'own', files: FILE_KINDS }, { ...good, files: ['pins', 'Pins', 7] }, { ...good, files: ['pins', null] },
  ...['version', 'sha256'].flatMap((k) => [{ ...good, recheck: without(CHECKER, k) }, ...ODD_VALUES.map((v) => ({ ...good, recheck: { ...CHECKER, [k]: v } }))]),
  ...['0.0.40\u202e', '0.0.40\n', ' ', ' 0.0.40', '0.0\u200b.40', 'x'.repeat(200), 'x'.repeat(201)].map((version) => ({ ...good, recheck: { ...CHECKER, version } })),
  { ...good, recheck: { ...CHECKER, sha256: 'A'.repeat(64) } }, { ...good, recheck: { ...CHECKER, sha256: `${'a'.repeat(64)}\n` } }, { ...good, recheck: { ...CHECKER, more: 1 } },
  // Two things wrong: the same one is said first.
  { ...good, number: 0, preset: 'x' }, { ...good, rules: { ...good.rules, warnings: 'x', approvals: 'x' } }, { ...good, files: 7, recheck: 7 }, { ...presetPolicy('development', 1), preset: 'controlled', files: [] },
];

describe('the release policy on the server', () => {
  let s: Setting;
  beforeAll(async () => { s = await setting({ embedded: true }); }, 60_000);
  afterAll(() => s?.stop());

  it('is refused for the same reason as in the program, or taken by both', async () => {
    const said = await s.server.sql('select icd_governed.policy_error(x.value) as error from json_array_elements($1) with ordinality x (value, n) order by n', [JSON.stringify(policies)]);
    expect(policies.length).toBeGreaterThan(600);
    const here = policies.map((x) => readReleasePolicy(JSON.parse(JSON.stringify(x))).error ?? null);
    expect(here.filter((x) => x === null).length).toBeGreaterThan(20);
    expect(said.map((r, i) => [JSON.stringify(policies[i]), r.error])).toEqual(here.map((e, i) => [JSON.stringify(policies[i]), e]));
  });

  it('knows each rule with its levels, and the rule for what was taken out as a whole in each preset', async () => {
    expect(Object.keys(RULES)).toContain('retired');
    for (const [preset, level, other] of [['development', 'report', 'settle'], ['integration', 'report', 'settle'], ['controlled', 'settle', 'report']] as const) {
      const of = (retired: string) => { const p = presetPolicy(preset, 1); return JSON.stringify({ ...p, rules: { ...p.rules, retired } }); };
      const [row] = await s.server.sql('select icd_governed.policy_error($1) as own, icd_governed.policy_error($2) as other, icd_governed.policy_error($3) as none', [of(level), of(other), of('block')]);
      expect(row).toEqual({ own: null, other: `The release policy names the preset "${preset}" but has other values in "retired".`, none: 'The release policy has "block" for "retired". It can only be "report" or "settle".' });
    }
  });

  it('is kept in one order with the number of the rules, and has the checksum that the program works out', async () => {
    for (const x of policies) {
      const { policy } = readReleasePolicy(JSON.parse(JSON.stringify(x)));
      if (!policy) continue;
      for (const [approvals, selfApproval] of [[['Systems', 'Safety'], false], [['Prüfung "A"'], true]] as const) {
        const [row] = await s.server.sql('with r as (select icd_governed.policy_record($1, 12) as v) select v as record, icd_governed.checksum(icd_governed.effective_policy(v, $2, $3)) as sum from r', [JSON.stringify(x), approvals, selfApproval]);
        expect(JSON.stringify(row.record)).toBe(JSON.stringify({ ...policy, number: 12 }));
        expect(row.sum).toBe(policyChecksum(effectivePolicy(policy, { approvals: [...approvals], selfApproval })!));
      }
    }
  });

  it('is not taken with a key that is there twice, or when it is too long, which the program cannot see', async () => {
    const text = JSON.stringify(good);
    const error = async (x: string) => (await s.server.sql('select icd_governed.policy_error($1) as e', [x]))[0].e;
    expect(await error(text.replace('"approvals":"block"', '"approvals":"block","approvals":"report"'))).toContain('a key that is there twice');
    expect(await error(text.replace('{', `{"${'x'.repeat(10_000)}":1,`))).toBe('The release policy is longer than a governed project takes.');
    expect((await s.server.sql('select icd_governed.policy_error(null) as e'))[0].e).toBe('The release policy is not a record.');
  });
});

describe.each([['the embedded engine', true], ...(hasReal ? [['a real server', false] as const] : [])] as const)('the release policy of a governed project on %s', (_, inside) => {
  let s: Setting;
  let c: Checking;
  beforeAll(async () => { s = await setting({ embedded: inside }); c = checking(s); }, 60_000);
  afterAll(() => s?.stop());
  const part = async (p: number, name: string) => (await s.server.sql('select value from icd_workbench.project_parts where project_id = $1 and name = $2', [p, name]))[0]?.value;
  const formOf = async (p: number) => (await s.server.sql('select format from icd_workbench.projects where id = $1', [p]))[0].format;
  const governed = async () => { const made = await s.governed(); await s.usualRights(made.id); return made; };

  it('goes on without one as before: no event, release or answer says anything of it', async () => {
    const { id: p, name } = await governed();
    const format = await formOf(p);
    expect(await s.commit(p, 'ann', 'r2')).toMatchObject({ ok: true });
    // Without a word about a release policy.
    expect(await s.call('manager', 'set_policy', p, ['Systems', 'Safety'], false, 'as before')).toMatchObject({ ok: true });
    await c.approveAll(p);
    // What is said of an evaluation is not looked at, as nothing asks for one.
    expect(await c.release(p, '1', { evaluation: { result: 'blocked' } })).toMatchObject({ ok: true });
    expect(Object.keys((await s.events(p, 'policy'))[0])).toEqual(['project', 'number', 'at', 'login', 'loginId', 'signedIn', 'action', 'policy', 'required', 'selfApproval', 'before', 'reason']);
    expect(Object.keys((await s.events(p, 'policy'))[0].before)).toEqual(['required', 'selfApproval']);
    expect(Object.keys((await s.events(p, 'governed'))[0])).not.toContain('releasePolicy');
    expect(Object.keys((await s.events(p, 'release'))[0]).at(-1)).toBe('seal');
    expect(Object.keys((await s.server.sql('select data from icd_workbench.baselines where project_id = $1', [p]))[0].data as object)).toEqual(['label', 'format', 'state', 'date', 'id', 'revision', 'actor', 'checksum', 'generator', 'validation', 'approvals', 'snapshot']);
    expect([await part(p, 'releasePolicy'), await part(p, 'needs'), await formOf(p)]).toEqual([undefined, undefined, format]);
    expect(await c.standing(name)).toMatchObject({ releasePolicy: null, policySum: null, recheck: null });
    expect([await c.lines('problems', p), await c.lines('verify', p)]).toEqual([[], []]);
  });

  it('is set by a project manager with a reason, is numbered by the server, and is in the event before and after', async () => {
    const { id: p, name } = await governed();
    await s.commit(p, 'ann', 'r2');
    await c.approveAll(p);
    expect(await c.setPolicy(p, { ...good, number: 99 })).toMatchObject({ ok: true });
    const now = await c.row(p);
    expect(now).toMatchObject({ policy_no: 2, release_policy: { ...good, number: 2 }, policy_sum: policyChecksum(effectivePolicy(good, { approvals: ['Systems', 'Safety'], selfApproval: false })!) });
    expect([await part(p, 'releasePolicy'), await part(p, 'needs'), await formOf(p)]).toEqual([{ ...good, number: 2 }, ['release-policy'], 1007]);
    expect(await c.standing(name)).toMatchObject({ releasePolicy: { ...good, number: 2 }, policySum: now.policy_sum, recheck: null });
    // Every change ends the approvals.
    expect(await s.rows('eve', 'select * from icd_governed.counting($1)', [p])).toEqual([]);
    // The rules for approvals alone: the policy stays, with the new number, and its checksum goes with the approvals.
    expect(await s.call('manager', 'set_policy', p, ['Systems'], true, 'fewer')).toMatchObject({ ok: true });
    expect(await c.row(p)).toMatchObject({ release_policy: { ...good, number: 3 }, policy_sum: policyChecksum(effectivePolicy(good, { approvals: ['Systems'], selfApproval: true })!) });
    expect(await c.setPolicy(p, null, { why: 'no more' })).toMatchObject({ ok: true });
    expect(await c.row(p)).toMatchObject({ policy_no: 4, release_policy: null, policy_sum: null });
    expect([await part(p, 'releasePolicy'), await part(p, 'needs'), await formOf(p)]).toEqual([undefined, ['release-policy'], 1007]);
    const [first, second, third] = await s.events(p, 'policy');
    expect([first.releasePolicy.number, first.before.releasePolicy, second.releasePolicy.number, second.before.releasePolicy.number, third.releasePolicy, third.before.releasePolicy.number, third.reason]).toEqual([2, undefined, 3, 2, undefined, 3, 'no more']);
    expect([await c.lines('problems', p), await c.lines('verify', p)]).toEqual([[], []]);
  });

  it('is refused where it cannot be read, lets a release go without approvals, or was looked at in another state', async () => {
    const { id: p } = await governed();
    const before = await c.row(p);
    const refused: [unknown, object, string][] = [
      [{ ...good, rules: { ...good.rules, more: 'block' } }, {}, 'The release policy has "more", which this version does not know.'],
      [presetPolicy('development', 1), {}, 'A governed project is not released without its approvals. "approvals" in its release policy can only be "block".'],
      [good, { why: ' ' }, 'and give a reason.'], [good, { roles: [] }, 'Name at least one approval'],
      [good, { seen: null }, 'Say which rules were looked at, by their number, in "seen_policy".'],
      [good, { seen: 7 }, 'The rules were changed by somebody else meanwhile. Look at them, and change them again.'],
    ];
    for (const [policy, more, why] of refused) expect(await c.setPolicy(p, policy, more)).toMatchObject({ ok: false, why: expect.stringContaining(why) });
    for (const who of ['ann', 'bob', 'rita', 'max', 'eve'] as Who[]) expect(await c.setPolicy(p, good, { by: who })).toEqual({ ok: false, why: 'This account may not change the rules.' });
    expect(await c.setPolicy(p, good, { by: 'spare' })).toEqual({ ok: false, why: 'There is no such project for this account.' });
    expect(await c.row(p)).toEqual(before);
    expect(await c.setPolicy(p, good, { seen: 1 })).toMatchObject({ ok: true });
  });

  it('is written by nobody but the server, and the project does not lose what says that it is there', async () => {
    const { id: p } = await governed();
    await c.setPolicy(p, good);
    const weak = JSON.stringify(presetPolicy('development', 2));
    const ways = [
      `update icd_workbench.project_parts set value = '${weak}' where project_id = ${p} and name = 'releasePolicy'`, `delete from icd_workbench.project_parts where project_id = ${p} and name = 'releasePolicy'`,
      `update icd_workbench.project_parts set name = 'x' where project_id = ${p} and name = 'releasePolicy'`, `insert into icd_workbench.project_parts (project_id, name, kind, value) values (${p}, 'releasePolicy', 'value', '${weak}') on conflict (project_id, name) do update set value = excluded.value`,
      `update icd_governed.projects set release_policy = null, policy_sum = null where project_id = ${p}`,
    ];
    const before = await c.row(p);
    for (const who of ['ann', 'manager', 'max', 'eve'] as Who[]) for (const sql of ways) expect([who, sql, ['done', '42501']]).toEqual([who, sql, expect.arrayContaining([await codeOf(s.at[who].query(sql))])]);
    expect(await c.row(p)).toEqual(before);
    expect(await part(p, 'releasePolicy')).toEqual({ ...good, number: 2 });
    for (const sql of [`delete from icd_workbench.project_parts where project_id = ${p} and name = 'needs'`, `update icd_workbench.project_parts set value = '[]' where project_id = ${p} and name = 'needs'`, `update icd_workbench.project_parts set value = '"release-policy"' where project_id = ${p} and name = 'needs'`]) expect([sql, await codeOf(s.at.ann.query(sql))]).toEqual([sql, '22023']);
    // More names are for later versions, whose records this server takes as they are.
    expect(await codeOf(s.at.ann.query(`update icd_workbench.project_parts set value = '["release-policy", "later"]' where project_id = ${p} and name = 'needs'`))).toBe('22023');
    // A project that has none does not get one by a save either.
    const { id: q } = await governed();
    expect(await codeOf(s.at.ann.query(`insert into icd_workbench.project_parts (project_id, name, kind, value) values (${q}, 'releasePolicy', 'value', '${weak}')`))).toBe('42501');
    expect([await c.lines('verify', p), await c.lines('verify', q)]).toEqual([[], []]);
  });

  it('without a second check, is released by what the workbench found, which has to be about this project and hold nothing that blocks', async () => {
    const { id: p } = await governed();
    await s.commit(p, 'ann', 'r2');
    await c.setPolicy(p, good);
    await c.approveAll(p);
    const fine = await c.report(p, [reason('a', 'reported')]);
    const refused: [unknown, string][] = [
      [undefined, 'Say what the checks found by the release policy of this project.'], [null, 'Say what the checks found'], [{ result: 'passes' }, 'not one that ICD Workbench can read'],
      [await c.report(p, [reason('Bus A'), reason('Bus B')]), 'By the release policy r2 has 2 things that block a release: Bus A, Bus B.'],
      [{ ...await c.report(p, [reason('a')]), result: 'passes' }, 'another result than its reasons give'], [{ ...fine, policy: { ...fine.policy, number: 1 } }, 'by another release policy'],
      [{ ...fine, policy: { ...fine.policy, checksum: 'x' } }, 'by another release policy'], [{ ...fine, policy: null }, 'not one that ICD Workbench can read'], [{ ...fine, candidate: { revision: 'r2', checksum: 'x' } }, 'about another design'],
      [{ ...fine, base: { label: '0', checksum: '' } }, 'against another last release'],
    ];
    for (const [evaluation, why] of refused) expect(await c.release(p, '1', { evaluation })).toMatchObject({ ok: false, why: expect.stringContaining(why) });
    expect(await c.release(p, '1', { evaluation: fine })).toMatchObject({ ok: true });
    const [{ data }] = await s.server.sql('select data from icd_workbench.baselines where project_id = $1', [p]) as { data: Record<string, any> }[];
    const { validation: _v, ...evaluation } = fine;
    expect(data).toMatchObject({ policy: { number: 2, checksum: (await c.row(p)).policy_sum, effective: effectivePolicy(good, { approvals: ['Systems', 'Safety'], selfApproval: false }) }, checked: null });
    expect(data.evaluation).toEqual(evaluation);
    expect(await c.lines('verify', p)).toEqual([]);
  });

  it('comes along when a project with one is governed, and stops that where it is not one', async () => {
    const put = (p: number, v: unknown) => s.server.sql(`insert into icd_workbench.project_parts (project_id, name, kind, value) values ($1, 'releasePolicy', 'value', $2) on conflict (project_id, name) do update set value = excluded.value`, [p, JSON.stringify(v)]);
    const { id: p } = await s.project(sampleProject());
    const govern = () => s.server.sql(`select icd_governed.govern($1, $2, array['Systems'], false, 'test')`, [p, s.as('manager')]).then(() => 'done', (e) => (e as Error).message);
    await s.server.sql(`update icd_workbench.projects set format = 7 where id = $1`, [p]);
    await s.server.sql(`insert into icd_workbench.project_parts (project_id, name, kind, value) values ($1, 'needs', 'value', '["later", "release-policy"]')`, [p]);
    expect(await govern()).toBe('The project says that it needs "later", made by a newer version of ICD Workbench. The protection of this database does not know what that is. Nothing was changed.');
    await s.server.sql(`update icd_workbench.project_parts set value = '["release-policy"]' where project_id = $1 and name = 'needs'`, [p]);
    await put(p, { ...good, form: 2 });
    expect(await govern()).toBe('The release policy has form 2, which this version does not know. Change the release policy of the project first. Nothing was changed.');
    await put(p, presetPolicy('development', 4));
    expect(await govern()).toContain('can only be "block". Change the release policy');
    await put(p, { ...good, number: 4 });
    expect(await govern()).toBe('done');
    expect(await c.row(p)).toMatchObject({ policy_no: 1, release_policy: { ...good, number: 1 } });
    expect([await part(p, 'needs'), await formOf(p), (await s.events(p, 'governed'))[0].releasePolicy]).toEqual([['release-policy'], 1007, { ...good, number: 1 }]);
    expect(await c.lines('verify', p)).toEqual([]);
  });

  it('shows when somebody with all rights changed it in the row, or what the project shows', async () => {
    const { id: p } = await governed();
    await c.setPolicy(p, good);
    const own = JSON.stringify({ ...good, number: 2 });
    const [was] = await s.server.sql('select release_policy::text as r, policy_sum as s from icd_governed.projects where project_id = $1', [p]);
    await s.server.sql('update icd_governed.projects set release_policy = $2, policy_sum = $3 where project_id = $1', [p, JSON.stringify(presetPolicy('development', 2)), was.s]);
    expect(await c.lines('verify', p)).toEqual(['What the project shows as its release policy is not the one that holds.', 'The release policy is not the one that was last set.']);
    await s.server.sql('update icd_governed.projects set release_policy = $2, policy_sum = $3 where project_id = $1', [p, was.r, 'x']);
    expect(await c.lines('verify', p)).toEqual(['The release policy is not the one that was last set.']);
    await s.server.sql('update icd_governed.projects set policy_sum = $2 where project_id = $1', [p, was.s]);
    expect(await c.lines('verify', p)).toEqual([]);
    await s.server.sql('alter table icd_workbench.project_parts disable trigger user');
    await s.server.sql(`delete from icd_workbench.project_parts where project_id = $1 and name = 'releasePolicy'`, [p]);
    expect(await c.lines('verify', p)).toEqual(['What the project shows as its release policy is not the one that holds.']);
    await s.server.sql(`insert into icd_workbench.project_parts (project_id, name, kind, value) values ($1, 'releasePolicy', 'value', $2)`, [p, own]);
    await s.server.sql('alter table icd_workbench.project_parts enable trigger user');
    expect(await c.lines('problems', p)).toEqual([]);
  });
});
