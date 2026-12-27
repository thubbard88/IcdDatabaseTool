// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { database } from '../../src/cli/history';
import { run } from '../../src/cli/run';
import { csvRows } from '../../src/core/csv';
import { sha256 } from '../../src/core/sha256';
import { sampleProject } from '../../src/webview/model/sample';
import { hasReal } from '../postgresServer';
import { setting, type Setting, type Who } from './setting';

/*
 * Issue #182: the audit history of a governed project is exported, and the file can be checked. On a real server each account signs
 * in by itself. The embedded engine has no accounts to sign in to, so there the command is given the session of the account.
 */

const folder = mkdtempSync(join(tmpdir(), 'icd-audit-'));
const at = (name: string) => join(folder, name);
const read = (name: string) => readFileSync(at(name), 'utf8');
let s: Setting;
let p: { id: number; name: string };
/** Governed, and nobody has a right in it but the project manager. */
let other: { id: number; name: string };

const url = (who: Who) => { const to = s.server.at(''); return `postgresql://${s.as(who)}@${to.host}:${to.port}/${to.database}`; };
const cli = async (...args: string[]) => { const r = await run([...args, '--json']); return { code: r.code, ...JSON.parse(r.stdout) }; };
const out = (who: Who, name: string, ...more: string[]) => cli('govern', 'history', p.name, '--database', url(who), '--out', at(name), ...more);
const look = (name: string, ...more: string[]) => cli('govern', 'verify', at(name), ...more);
const against = (name: string, ...more: string[]) => look(name, '--database', url('eve'), ...more);
/** As somebody would who changes a file and works its control number out again. */
const forged = (name: string, change: (body: string) => string) => {
  const text = read(name);
  const body = change(text.slice(0, text.lastIndexOf('"control": ')));
  writeFileSync(at(`forged-${name}`), `${body}"control": "${sha256(body)}"\n}\n`);
  return `forged-${name}`;
};

const DECIDED = 'finding-from-before';

beforeAll(async () => {
  s = await setting({ embedded: !hasReal });
  const sample = sampleProject();
  p = await s.governed({
    ...sample,
    approvalRecords: [{ role: 'Systems', name: '=Rita', date: '2026-01-01', revision: 'r1', checksum: 'x' }],
    dispositions: [{ finding: DECIDED, item: 'An item', text: 'A warning', evidence: '', reason: '+cmd|calc', reviewer: 'Somebody', date: '2026-01-02T00:00:00Z' }],
  });
  await s.usualRights(p.id);
  await s.commit(p.id, 'ann', 'first');
  await s.approve(p.id, 'rita', 'Systems');
  await s.call('manager', 'set_right', p.id, s.as('eve'), 'read', '', true, '=1+1, "quoted"\nsecond line');
  await s.call('ann', 'decide', p.id, DECIDED, null, 'no longer accepted');
  await s.release(p.id, 'ann', '9.9'); // refused: ann may not release
  other = await s.governed();
}, 120_000);
afterAll(async () => { await s?.stop(); rmSync(folder, { recursive: true, force: true }); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

/** Before each use of the command: the password, and on the embedded engine the session. */
const signIn = () => {
  vi.stubEnv('ICD_WORKBENCH_PASSWORD', s.password);
  if (!hasReal) vi.spyOn(database, 'connect').mockImplementation(async (where) => {
    const who = (Object.keys(s.at) as Who[]).find((x) => s.as(x) === where.user)!;
    return { query: (sql, values) => s.at[who].query(sql, values), close: () => {}, lost: false };
  });
};

describe('the export of the audit history', () => {
  it('holds every entry with the account of the server, and marks what is from before', async () => {
    signIn();
    const r = await out('eve', 'a.json');
    expect([r.code, r.error]).toEqual([0, undefined]);
    const file = JSON.parse(read('a.json'));
    expect(file).toMatchObject({ format: 'icd-workbench-audit', formatVersion: 1, project: p.name, range: null });
    expect(r.control).toBe(file.control);
    expect(file.events.map((e: any) => e.action)).toEqual(['governed', 'right', 'right', 'right', 'right', 'right', 'right', 'commit', 'approve', 'right', 'decide']);
    expect(file.events.every((e: any, i: number) => e.number === i + 1 && e.verified && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(e.time))).toBe(true);
    expect(file.events[7]).toMatchObject({ account: s.as('ann'), ids: { id: 'first', revision: 'first' }, reason: 'first' });
    expect(file.events[7].after).toMatch(/^[0-9a-f]{64}$/);
    expect(file.events[7].before).not.toBe(file.events[7].after);
    expect(file.last).toEqual({ number: 11, sum: file.events[10].sum });
    const accepted = file.earlier.find((e: any) => e.action === 'accepted warning');
    // Taken back since, so what it said comes from the event that took it back.
    expect(accepted).toMatchObject({ verified: false, account: null, recordedName: 'Somebody', reason: '+cmd|calc', asSealed: true });
    expect(file.earlier.find((e: any) => e.action === 'approval')).toMatchObject({ verified: false, account: null, recordedName: '=Rita' });
    expect(file.earlier.filter((e: any) => e.action === 'commit').length).toBe(sampleProject().history.length);
    expect(file.earlier.every((e: any) => !e.verified && e.account === null && e.asSealed)).toBe(true);
    expect(file.refused).toMatchObject([{ account: s.as('ann'), action: 'release', reason: 'This account may not release.' }]);
  });

  it('is the same bytes each time, for whoever makes it', async () => {
    signIn();
    await out('eve', 'b.json');
    await out('manager', 'c.json');
    expect(read('b.json')).toBe(read('a.json'));
    expect(read('c.json')).toBe(read('a.json'));
  });

  it('is CSV for a spreadsheet, with no cell that starts a formula', async () => {
    signIn();
    expect((await out('eve', 'a.csv', '--format', 'csv')).code).toBe(0);
    const { rows } = csvRows(read('a.csv'));
    expect(rows.at(-1)![0]).toBe('control');
    const raw = read('a.csv');
    expect(raw).toContain("'=Rita");
    expect(raw).toContain("'+cmd|calc");
    expect(raw).toContain('"\'=1+1, ""quoted""\nsecond line"');
    expect(await against('a.csv')).toMatchObject({ code: 0, database: { newer: 0 } });
    writeFileSync(at('changed.csv'), raw.replace('second line', 'other line'));
    const r = await against('changed.csv');
    expect(r.code).toBe(20);
    expect(r.findings.join()).toMatch(/control number does not fit.*is not the same/);
  });

  it('is refused to an account without the right to read, and writes nothing', async () => {
    signIn();
    for (const name of [other.name, (await s.project()).name, 'no such project']) {
      const r = await cli('govern', 'history', name, '--database', url('eve'), '--out', at('denied.json'));
      expect([r.code, r.error]).toEqual([30, expect.stringContaining('no such project for this account, or it is not governed')]);
    }
    expect(existsSync(at('denied.json'))).toBe(false);
    expect((await cli('govern', 'verify', at('a.json'), '--database', url('manager'))).code).toBe(0);
  });

  it('leaves a file that is there with other content, as the other exports do', async () => {
    signIn();
    expect((await out('eve', 'a.json')).files[0].state).toBe('unchanged');
    writeFileSync(at('there.json'), 'mine');
    const r = await out('eve', 'there.json');
    expect([r.code, read('there.json')]).toEqual([1, 'mine']);
    expect(r.error).toContain('There is already a file with this name');
    expect((await out('eve', 'there.json', '--replace')).files[0].state).toBe('written');
    expect(read('there.json')).toBe(read('a.json'));
  });

  it('can hold a range, or nothing', async () => {
    signIn();
    await out('eve', 'range.json', '--from', '8', '--to', '9');
    const some = JSON.parse(read('range.json'));
    expect([some.events.map((e: any) => e.number), some.earlier, some.refused]).toEqual([[8, 9], [], []]);
    expect(await against('range.json')).toMatchObject({ code: 0, database: { newer: 0 } });
    expect((await out('eve', 'empty.json', '--from', '500')).entries).toEqual({ events: 0, earlier: 0, refused: 0 });
    expect(JSON.parse(read('empty.json'))).toMatchObject({ last: null, events: [] });
    expect(await against('empty.json')).toMatchObject({ code: 0 });
    await out('eve', 'empty.csv', '--from', '500', '--format', 'csv');
    expect((await against('empty.csv')).code).toBe(0);
    expect((await out('eve', 'x.json', '--from', '3', '--to', '2')).code).toBe(2);
  });

  it('never takes a password from the command line, and says where it comes from', async () => {
    signIn();
    const r = await cli('govern', 'history', p.name, '--database', url('eve').replace('@', ':topsecret@'), '--out', at('no.json'));
    expect(r.code).toBe(2);
    expect(JSON.stringify(r)).not.toContain('topsecret');
    const odd = await cli('govern', 'history', p.name, '--database', 'postgresql://%zz@db.example.org/icd', '--out', at('no.json'));
    expect([odd.code, odd.error]).toEqual([2, expect.stringContaining('Name the database as')]);
    vi.unstubAllEnvs();
    delete process.env.ICD_WORKBENCH_PASSWORD;
    expect((await out('eve', 'no.json')).error).toContain('ICD_WORKBENCH_PASSWORD');
  });
});

describe('checking an export', () => {
  it('needs no database for the file itself', async () => {
    const r = await look('a.json');
    expect(r).toMatchObject({ code: 0, unchanged: true, database: null, findings: [] });
    expect((await look('a.json', '--control', r.control)).code).toBe(0);
    expect((await look('a.json', '--control', 'f'.repeat(64))).code).toBe(20);
    writeFileSync(at('not.json'), '{"a":1}');
    expect((await look('not.json')).code).toBe(30);
  });

  it('finds a changed file, also when the control number was worked out again', async () => {
    signIn();
    writeFileSync(at('plain.json'), read('a.json').replace('no longer accepted', 'never accepted'));
    expect((await look('plain.json')).findings.join()).toContain('control number does not fit');
    // Only the field that is shown, not the stored text.
    const name = forged('a.json', (body) => body.replace('"reason":"no longer accepted"', '"reason":"never accepted"'));
    const r = await against(name);
    expect([r.code, r.unchanged]).toEqual([20, true]);
    expect(r.findings).toEqual(['Event 11 was changed.', '"event 11" is not the same in the file and in the database.']);
    expect((await look(name, '--control', JSON.parse(read('a.json')).control)).code).toBe(20);
  });

  it('finds an entry that is missing from the file', async () => {
    signIn();
    const without = forged('a.json', (body) => body.split('\n').filter((l) => !l.startsWith('{"number":9,"time"')).join('\n'));
    const r = await against(without);
    expect(r.code).toBe(20);
    expect(r.findings).toContain('Event 10 does not follow the one before.');
    expect(r.database.missingFromFile).toEqual(['event 9']);
  });

  /** The control number of a CSV file is over its rows and what its last row names. */
  const forgedCsv = (change: (rows: string[]) => string[]) => {
    const raw = read('a.csv');
    const at0 = raw.lastIndexOf('\ncontrol,') + 1;
    const body = change(raw.slice(0, at0).split(/(?<=\r\n)/)).join('');
    const about = `${raw.slice(at0).split(',').slice(2).join(',')}`;
    writeFileSync(at('forged.csv'), `${body}control,${sha256(body + about)},${about}`);
    return 'forged.csv';
  };

  it('finds an entry that is there twice, moved or left out in a CSV file whose control number was worked out again', async () => {
    signIn();
    expect(await against(forgedCsv((rows) => rows))).toMatchObject({ code: 0, unchanged: true });
    const nine = (l: string) => l.startsWith('event,9,');
    // The true row comes last, so that it is the one that stands for event 9.
    const twice = await against(forgedCsv((rows) => rows.flatMap((l) => (nine(l) ? [l.replace('approve', 'revoke'), l] : [l]))));
    expect([twice.code, twice.unchanged, twice.findings]).toEqual([20, true, ['"event 9" is there twice, or out of its place.']]);
    const moved = await against(forgedCsv((rows) => [...rows.filter((l) => !nine(l)), ...rows.filter(nine)]));
    expect([moved.code, moved.findings.join()]).toEqual([20, expect.stringContaining('out of its place')]);
    expect((await look(forgedCsv((rows) => rows.filter((l) => !nine(l))))).findings).toEqual(['Event 10 does not follow the one before.']);
  });

  it('finds a second value under one name, and what does not belong in the file', async () => {
    signIn();
    for (const change of [
      (body: string) => body.replace('"reason":"no longer accepted"', '"reason":"never accepted","reason":"no longer accepted"'),
      (body: string) => `${body}"note": "all of it was checked",\n`,
      (body: string) => body.replace('"range": null', '"range": null,\n"approved": true'),
    ]) {
      const r = await against(forged('a.json', change));
      expect([r.code, r.unchanged, r.findings]).toEqual([20, true, [expect.stringContaining('there twice, or does not belong there')]]);
    }
  });

  it('refuses a file of a newer version and one that is no text, and says which project and events a file is about', async () => {
    const newer = await look(forged('a.json', (body) => body.replace('"formatVersion": 1', '"formatVersion": 2')));
    expect([newer.code, newer.error]).toEqual([30, expect.stringContaining('newer version')]);
    writeFileSync(at('bytes.json'), Buffer.concat([Buffer.from(read('a.json')), Buffer.from([0xff])]));
    expect((await look('bytes.json')).code).toBe(30);
    // Asked of the database it would be an error of the server.
    expect((await look(forged('a.json', (body) => body.replace(/"last": \{"number":\d+/, '"last": {"number":1.5')))).code).toBe(30);
    const said = (await run(['govern', 'verify', at('range.json')])).stdout;
    expect(said).toContain(`Project ${JSON.stringify(p.name)}, only events from 8 to 9`);
  });

  it('says that a file whose end was cut off looks like an older one, and finds it with the number that was kept', async () => {
    signIn();
    const whole = JSON.parse(read('a.json'));
    const cut = forged('a.json', (body) => body.split('\n').filter((l) => !l.startsWith('{"number":11,')).join('\n')
      .replace(/(\{"number":10,.*\}),\n/, '$1\n').replace(/"last": .*/, `"last": ${JSON.stringify({ number: 10, sum: whole.events[9].sum })},`));
    expect(await against(cut)).toMatchObject({ code: 0, findings: [], database: { newer: 1 } });
    expect((await run(['govern', 'verify', at(cut), '--database', url('eve')])).stdout).toContain('looks like an older one');
    expect((await against(cut, '--control', whole.control)).code).toBe(20);
  });

  it('counts what is newer, and that is no fault', async () => {
    signIn();
    await s.commit(p.id, 'bob', 'second');
    await s.release(p.id, 'eve', '9.9');
    const r = await against('a.json');
    expect([r.code, r.findings, r.database.newer]).toEqual([0, [], 2]);
    expect((await against('a.csv')).database.newer).toBe(2);
  });

  it('finds what the administrator of the database changed or removed', async () => {
    signIn();
    await s.server.sql('alter table icd_governed.refused disable trigger user');
    await s.server.sql('delete from icd_governed.refused where project_id = $1 and login = $2', [p.id, s.as('ann')]);
    const r = await against('a.json');
    expect(r.code).toBe(20);
    expect(r.database.missingFromDatabase).toEqual([expect.stringMatching(/^refused \d+$/)]);
    await s.server.sql('alter table icd_governed.events disable trigger user');
    await s.server.sql(`update icd_governed.events set data = replace(data::text, 'no longer accepted', 'never')::json where project_id = $1 and number = 11`, [p.id]);
    const t = await against('a.json');
    expect(t.database.different).toContain('event 11');
    expect(t.findings).toContain('In the database: Event 11 was changed.');
    // An export made now says so too.
    expect(await out('eve', 'late.json')).toMatchObject({ code: 0, findings: ['Event 11 was changed.'] });
    // What the event says the warning was is not what was sealed.
    await s.server.sql(`update icd_governed.events set data = replace(data::text, 'Somebody', 'Nobody')::json where project_id = $1 and number = 11`, [p.id]);
    await out('eve', 'later.json');
    expect(JSON.parse(read('later.json')).earlier.find((e: any) => e.action === 'accepted warning')).toMatchObject({ asSealed: false, recordedName: null });
  });

  it('leaves a project alone that newer rules govern', async () => {
    signIn();
    await s.server.sql('update icd_governed.meta set format = 99');
    const r = await out('eve', 'newer.json');
    expect([r.code, r.error, existsSync(at('newer.json'))]).toEqual([30, expect.stringContaining('newer version'), false]);
  });
});
