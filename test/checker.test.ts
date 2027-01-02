// @vitest-environment node
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { version } from '../package.json';
import { apart } from '../src/checker/apart';
import { KNOWN_FORM, NotChecked, read, type Reading } from '../src/checker/server';
import { reportOn, type Report } from '../src/checker/report';
import { EXIT, run, type World } from '../src/checker/run';
import { open } from '../src/cli/project';
import { candidateOf, release, sumOf } from '../src/core/baselines';
import { signalById } from '../src/core/lookup';
import { acceptWarning } from '../src/core/dispositions';
import { lostCoverage } from '../src/core/lostCoverage';
import type { Project } from '../src/core/model/types';
import { judgeContent, subjectOf } from '../src/core/releaseEvaluation';
import { effectivePolicy, policyChecksum, presetPolicy, type PresetName, type ReleasePolicy } from '../src/core/releasePolicy';
import { rename } from '../src/core/rename';
import { checksOf, pendingCount } from '../src/core/shared';
import { designOf } from '../src/core/stored/migrate';
import { named, stored } from '../src/core/stored/names';
import type { Connection } from '../src/storage/connection';
import { PROTECTION_FORMAT } from '../src/storage/postgresProtection';
import { RefusedError, UnreachableError } from '../src/storage/repository';
import { fromPlain } from './present';
import { PROJECTS, scratch } from './cliFolder';
import { releasable } from './releaseFixture';

/* Issue #405: the second check, on a stand-in for the server. On a real one it is in test/governed/checker.test.ts. */

const SHA = 'c'.repeat(64);
const ME = { version, sha256: SHA };
const PASSWORD = 'gehe!m-7';
const policyOf = (preset: PresetName = 'development', recheck: ReleasePolicy['recheck'] = ME): ReleasePolicy => ({ ...presetPolicy(preset, 1), recheck });
const committed = (p: Project): Project => ({ ...p, committed: designOf(stored(p)) });

interface Stored { policy?: unknown; form?: number; format?: number; needs?: string[]; evidence?: number; says?: string; due?: boolean; answer?: unknown; change?: (parts: Record<string, any>) => void }
/** Answers as the server does, from projects in memory, and keeps what it was asked. */
function server(projects: Record<string, [Project, Stored?]>) {
  const asked: { sql: string; values: unknown[] }[] = [];
  const all = Object.entries(projects).map(([name, [p, s = {}]], i) => {
    const { committed: design, oldNames, dispositions = [], baselines, history } = structuredClone(fromPlain(p));
    const parts: Record<string, any> = { committed: design, oldNames, needs: s.needs ?? ['release-policy'], dispositions, baselines, history };
    s.change?.(parts);
    return { id: i + 1, name, parts, policy: 'policy' in s ? s.policy : policyOf(), ...s, approvals: p.approvals };
  });
  const answer = (sql: string, values: unknown[]): Record<string, unknown>[] => {
    const mine = all.find((x) => x.id === values[0] || x.name === values[0]);
    const rows = (key: string) => (mine!.parts[key] as unknown[]).map((data) => ({ data, rev: (data as { rev?: string }).rev }));
    if (/^(begin|rollback)/.test(sql)) return [];
    if (sql.includes('to_regclass')) return [{ there: true }];
    if (sql.includes('icd_governed.meta')) return [{ format: Math.max(...all.map((x) => x.form ?? 4)) }];
    if (sql.includes('to_check()')) return [{ answer: { ok: true, projects: all.filter((x) => x.due !== false).map((x) => ({ name: x.name, revision: 'r9', evidence: x.evidence ?? null })) } }];
    if (sql.includes('standing(')) return [{ standing: mine ? { project: mine.id, commit: 3, policy: 5, decisions: 7, required: mine.approvals, selfApproval: false, releasePolicy: mine.policy ?? null, recheck: { says: mine.says ?? null } } : null }];
    if (sql.includes('record_check(')) return [{ answer: mine!.answer ?? { ok: true, event: 41, passed: true } }];
    if (sql.includes('icd_workbench.projects')) return [{ format: mine!.format ?? 1007 }];
    if (sql.includes('project_parts')) return ['committed', 'needs', 'oldNames'].filter((k) => mine!.parts[k] !== undefined).map((name) => ({ name, value: mine!.parts[name] }));
    if (sql.includes('dispositions')) return rows('dispositions');
    if (sql.includes('baselines')) return rows('baselines').slice(0, 1);
    if (sql.includes('history')) return rows('history').slice(0, 1);
    throw new Error(`Not asked of the server before: ${sql}`);
  };
  const connection: Connection & { closed: boolean } = { closed: false, lost: false, close() { this.closed = true; }, query: async (sql, values = []) => { asked.push({ sql, values }); return { rows: answer(sql, values) }; } };
  const reports = () => asked.filter((q) => q.sql.includes('record_check(')).map((q) => ({ values: q.values, report: JSON.parse(q.values[6] as string) as Report }));
  return { connection, asked, reports };
}
type Server = ReturnType<typeof server>;
const ARGS = ['--host', 'db.example.com', '--database', 'icd', '--user', 'checker'];
const world = (s: Server | (() => never), more: Partial<World> = {}): World => ({ env: { PGPASSWORD: PASSWORD }, sha256: SHA, connect: async () => (typeof s === 'function' ? s() : s.connection), ...more });
const check = (s: Server | (() => never), ...args: string[]) => run([...ARGS, ...args], world(s));
const json = async (s: Server | (() => never), ...args: string[]) => { const r = await check(s, ...args, '--json'); return { ...JSON.parse(r.stdout), code: r.code, stderr: r.stderr }; };

afterEach(() => { vi.restoreAllMocks(); });

/** What the workbench would judge, of a project whose working copy is what is committed. */
const inWorkbench = (p: Project, policy: ReleasePolicy) => judgeContent({ ...subjectOf(p), policy: effectivePolicy(policy, { approvals: p.approvals, selfApproval: false })! });

describe('the report', () => {
  it.each(Object.keys(PROJECTS))('has the reasons and the checksum of the workbench: %s', async (name) => {
    const { project: p } = await open(PROJECTS[name]());
    for (const preset of ['development', 'integration', 'controlled'] as const) {
      const s = server({ Demo: [p, { policy: policyOf(preset) }] });
      const r = await check(s);
      const [{ values, report }] = s.reports();
      const reasons = inWorkbench(p, policyOf(preset));
      if (name === 'sample') expect(reasons.length).toBeGreaterThan(5);
      expect(report.reasons).toEqual(JSON.parse(JSON.stringify(reasons)));
      expect(r.code).toBe(reasons.some((x) => x.effect === 'blocks') ? EXIT.blocked : EXIT.ok);
      expect(values.slice(0, 5)).toEqual([1, 3, candidateOf(p).checksum, 5, 7]);
      expect(report.candidate).toEqual(candidateOf(p));
      expect(report.base).toEqual(p.baselines[0] ? { label: p.baselines[0].label, checksum: p.baselines[0].checksum ?? '' } : null);
      expect(report.policy).toEqual({ number: 5, preset, checksum: policyChecksum(effectivePolicy(policyOf(preset), { approvals: p.approvals, selfApproval: false })!) });
    }
  });

  it('counts as a release does, and names accepted warnings as they are stored', async () => {
    const NOW = '2026-05-06T07:08:09Z';
    // A limit that is gone since the last release, and an LRU with another name, whose old name a decision still has in it on screen.
    let p = releasable();
    p = release(p, candidateOf(p), '2.4', 'someone', NOW).project;
    p = committed({ ...p, signals: p.signals.map((s) => (s.id === 'ICD-SIG-0611' ? { ...s, endToEndMs: undefined } : s)) });
    for (const f of [...checksOf(p).findings.filter((x) => x.level === 'Warning' && x.targets.length).slice(0, 3), ...lostCoverage(subjectOf(p).base!.design!, p).slice(0, 1)]) p = acceptWarning(p, f, 'Known', 'someone', NOW);
    p = named(stored(p));
    expect(signalById(p, 'ICD-SIG-0611')!.endToEndMs).toBeUndefined();
    const s = server({ Demo: [p] });
    await check(s);
    const { validation } = s.reports()[0].report;
    const [baseline] = release(p, candidateOf(p), '2.5', 'someone', NOW).project.baselines;
    expect({ ...validation, decisions: undefined }).toEqual({ ...baseline.validation, decisions: undefined });
    expect(validation.decisions!.map((d) => d.finding)).toEqual(fromPlain({ ...p, dispositions: baseline.validation!.decisions }).dispositions!.map((d) => d.finding));
    expect(validation.decisions).toHaveLength(4);
    expect(validation.decisions!.some((d) => d.finding.startsWith('coverage-'))).toBe(true);
  });

  it('is of the committed design alone, whatever the working copy and the bindings beside it say', async () => {
    const p = releasable();
    const edited = { ...rename(p, 'devices', p.devices[0].id, 'NEW-NAME'), signalBindings: [] };
    expect(pendingCount(edited)).toBeGreaterThan(0);
    const [a, b] = [server({ Demo: [p] }), server({ Demo: [edited] })];
    await check(a);
    await check(b);
    expect(a.reports()[0].report.reasons.length).toBeGreaterThan(5);
    expect(b.reports()[0].report).toEqual(a.reports()[0].report);
  });

  it('works the checksum out by itself, so that another design never goes under the old one', () => {
    const { committed: design } = fromPlain(releasable());
    const reading: Reading = { project: 1, commit: 1, policyNumber: 1, decisions: 1, revision: 'r1', design, dispositions: [], policy: policyOf(), approvals: ['A'], selfApproval: false };
    const was = reportOn(reading, ME)!;
    const other = { ...design, signals: design.signals.map((x, i) => (i ? x : { ...x, description: 'other' })) };
    const now = reportOn({ ...reading, design: other }, ME)!;
    expect(was.checksum).toBe(sumOf(design));
    expect(now.checksum).not.toBe(was.checksum);
    expect(now.report.candidate.checksum).toBe(now.checksum);
  });
});

describe('what it asks the server for', () => {
  it('is one reading in which nothing can be written, and then one report', async () => {
    const s = server({ Demo: [releasable()] });
    await check(s);
    const sql = s.asked.map((q) => q.sql);
    const [from, to] = [sql.findIndex((q) => q.startsWith('begin')), sql.indexOf('rollback')];
    expect(sql[from]).toContain('isolation level repeatable read read only');
    // Before the view: whether the protection is there, and which projects. After it: the report.
    expect(sql.slice(0, from).map((q) => /icd_governed\.(\w+)/.exec(q)![1])).toEqual(['meta', 'meta', 'to_check']);
    expect(sql.slice(to + 1).map((q) => /icd_governed\.(\w+)/.exec(q)![1])).toEqual(['record_check']);
    expect(sql.slice(from + 1, to).every((q) => q.startsWith('select'))).toBe(true);
    expect(sql.join('\n')).not.toMatch(/\b(insert|update|delete|create|alter|grant)\b/i);
    expect(s.connection.closed).toBe(true);
  });

  it('does not work a project through again that has a check that counts', async () => {
    const s = server({ Good: [releasable(), { evidence: 12 }], Bad: [releasable(), { evidence: 13, says: 'The independent check of r9 found 1 thing that blocks a release: X.' }] });
    const r = await check(s);
    expect(r).toEqual({ code: EXIT.blocked, stderr: '', stdout: 'Good: r9 was checked already, and nothing changed since. Nothing in it blocks a release.\nBad: r9 was checked already, and nothing changed since. The independent check of r9 found 1 thing that blocks a release: X.\n' });
    expect(s.reports()).toEqual([]);
    expect((await json(s, '--project', 'Good')).projects).toEqual([{ project: 'Good', outcome: 'passes', before: true, revision: 'r9', event: 12 }]);
  });
});

describe('the lines and the exit codes', () => {
  it('has one line for each project, whatever is in a name, and goes on after one that cannot be checked', async () => {
    const s = server({ 'A\nB': [releasable()], New: [releasable(), { needs: ['release-policy', 'time-travel'] }], Strict: [sampleWithFaults(), { policy: policyOf('controlled') }] });
    const r = await check(s);
    const lines = r.stdout.trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^A B: r\d+ was checked again, and nothing in it blocks a release\.$/);
    expect(lines[1]).toMatch(/^New has no new report\. This project holds time-travel/);
    expect(lines[2]).toMatch(/^Strict: \S+ was checked again, and \d+ things block a release\. The first: /);
    expect([r.code, s.reports().length]).toEqual([EXIT.notChecked, 2]);
  });

  it('gives all of it as JSON', async () => {
    const s = server({ Demo: [releasable()] });
    const r = await json(s);
    expect(r).toMatchObject({ code: 0, stderr: '', tool: 'icd-checker', jsonVersion: 1, checker: ME, outcome: 'ok', error: null, projects: [{ project: 'Demo', outcome: 'passes', event: 41 }] });
    expect(r.projects[0].report).toEqual(s.reports()[0].report);
  });

  it('says a refusal in the words of the server', async () => {
    const why = 'The committed design is not the one that was checked.';
    const r = await check(server({ Demo: [releasable(), { answer: { ok: false, why } }] }));
    expect([r.code, r.stdout]).toEqual([EXIT.notChecked, expect.stringContaining(`has no new report. The server refused the report: ${why}`)]);
  });

  it('looks at one project when it is named, and says why it does nothing', async () => {
    const s = server({ Demo: [releasable()], Other: [releasable()], Free: [releasable(), { policy: policyOf('development', null), due: false }], Old: [releasable(), { policy: undefined, due: false }] });
    expect((await json(s, '--project', 'Other')).projects.map((x: { project: string }) => x.project)).toEqual(['Other']);
    for (const name of ['Free', 'Old']) expect(await check(s, '--project', name)).toEqual({ code: EXIT.ok, stdout: `${name}: its release policy asks for no second check.\n`, stderr: '' });
    expect(await check(s, '--project', 'None')).toMatchObject({ code: EXIT.notChecked, stdout: expect.stringContaining('There is no such project for this account') });
    expect(s.reports()).toHaveLength(1);
    expect(await check(server({ Free: [releasable(), { due: false }] }))).toMatchObject({ code: EXIT.ok, stdout: 'No project asks this account for a second check.\n' });
  });

  it('hands in nothing where the policy names another checker, or cannot be read', async () => {
    const s = server({
      Version: [releasable(), { policy: policyOf('development', { version: '9.9.9', sha256: SHA }) }], File: [releasable(), { policy: policyOf('development', { version, sha256: 'd'.repeat(64) }) }],
      Odd: [releasable(), { policy: { ...policyOf(), surprise: 1 } }],
    });
    const r = await json(s);
    expect(r.projects.map((x: { why: string }) => x.why)).toEqual([
      `This project asks for checker 9.9.9, and this is ${version}.`, expect.stringContaining(`This project asks for another file of checker ${version}`), 'The release policy has "surprise", which this version does not know.',
    ]);
    expect([r.code, s.reports().length]).toEqual([EXIT.notChecked, 0]);
  });

  it('hands in nothing for data that it cannot read, or a last release that was altered', async () => {
    const p = release(releasable(), candidateOf(releasable()), '2.4', 'someone', '2026-05-06T07:08:09Z').project;
    const s = server({
      Newer: [p, { format: 1008 }], Broken: [p, { change: (x) => { x.committed.signals = 'none'; } }], Altered: [p, { change: (x) => { x.baselines[0].snapshot.signals[0].name = 'OTHER'; } }],
    });
    const why = (await json(s)).projects.map((x: { why: string }) => x.why);
    expect(why).toEqual([expect.stringContaining('in format 8, made by a newer version'), expect.stringContaining('The committed design cannot be read'), expect.stringContaining('The stored content of 2.4 no longer matches its checksum')]);
    expect(s.reports()).toEqual([]);
  });

  it('knows the form of the protection that this version has, and leaves others alone', async () => {
    for (const [form, says] of [[3, 'no second check yet'], [PROTECTION_FORMAT + 1, 'made by a newer version']] as const) {
      const s = server({ Demo: [releasable(), { form }] });
      expect(await check(s)).toMatchObject({ code: EXIT.notChecked, stdout: '', stderr: expect.stringContaining(says) });
      expect(s.reports()).toEqual([]);
    }
    expect(KNOWN_FORM).toBe(PROTECTION_FORMAT);
  });

  it('calls a fault of its own a fault, and still checks the others', async () => {
    const s = server({ One: [releasable()], Two: [releasable()] });
    const { query } = s.connection;
    s.connection.query = async (sql, values) => { if (sql.includes('dispositions') && values![0] === 1) throw new TypeError('x is undefined'); return query(sql, values); };
    const r = await json(s);
    expect([r.code, r.projects.map((x: { outcome: string }) => x.outcome), r.projects[0].why]).toEqual([EXIT.fault, ['not checked', 'passes'], 'This is a fault in the checker: x is undefined']);
  });
});

describe('the time that a project may take', () => {
  /** Stands for the program: it never comes to an end with the second project, needs too much memory with the third, and falls over with the fourth. */
  const thread = () => {
    const file = join(scratch(), 'thread.cjs');
    writeFileSync(file, `const { parentPort, workerData: { reading } } = require('node:worker_threads');
      if (reading.project === 2) for (;;);
      if (reading.project === 3) { const all = []; for (;;) all.push(new Array(1e6).fill({})); }
      if (reading.project === 4) process.exit(0);
      if (process.env.PGPASSWORD) throw new Error('It was given the password.');
      parentPort.postMessage(reading.project === 5 ? { fault: 'x is undefined' } : reading.project === 6 ? { not: 'It cannot be read.' } : { made: undefined });`);
    return apart(file);
  };
  const demo = releasable();
  const go = async (names: string[], limit: string) => JSON.parse((await run([...ARGS, '--json', '--time-limit', limit], world(server(Object.fromEntries(names.map((n) => [n, [demo]]))), { judge: thread() }))).stdout) as { outcome: string; projects: { project: string; outcome: string; why?: string }[] };

  it('is limited for each, and the others are still checked', async () => {
    const { outcome, projects } = await go(['One', 'Endless', 'Large', 'Gone', 'Faulty', 'Unread'], '3');
    expect(projects.map((x) => [x.project, x.outcome, x.why])).toEqual([
      ['One', 'not asked for', undefined], ['Endless', 'not checked', expect.stringContaining('The check took longer than 3 seconds, so it was ended.')], ['Large', 'not checked', expect.any(String)],
      ['Gone', 'not checked', 'This is a fault in the checker: The thread of the check ended without an answer.'],
      ['Faulty', 'not checked', 'This is a fault in the checker: x is undefined'], ['Unread', 'not checked', 'It cannot be read.'],
    ]);
    expect(outcome).toBe('fault');
  }, 60_000);

  it('ends with the code for a project that was not checked', async () => {
    expect(await go(['One', 'Endless'], '1')).toMatchObject({ outcome: 'not checked' });
    for (const limit of ['0', '-1', '1.5', 'x', '', '86401']) expect((await check(server({}), `--time-limit=${limit}`)).code, limit).toBe(EXIT.usage);
  }, 60_000);
});

describe('what a name holds', () => {
  const ODD = 'a\u001b[2J\u007f\u009b2J\u202eb\u2066c\u200f\u2028\u{e0041}\n';
  it('is an escape in the JSON where it does not show, and the same when it is read', async () => {
    const r = await check(server({ [ODD]: [releasable()] }), '--json');
    expect(r.stdout.replaceAll('\n', '')).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
    expect(r.stdout).toContain('a\\u001b[2J\\u007f\\u009b2J\\u202eb\\u2066c\\u200f\\u2028\\udb40\\udc41\\n');
    expect(JSON.parse(r.stdout).projects[0].project).toBe(ODD);
  });

  it('can be of any length, and is not repeated whole', async () => {
    const long = `L${'.x'.repeat(100_000)}`;
    const cut = long.slice(0, 2_000);
    const change = (parts: Record<string, any>) => { for (const x of [...parts.committed.devices, ...parts.committed.buses]) x.name = `${x.name}${long}`; };
    const s = server({ [long]: [sampleWithFaults(), { policy: policyOf('controlled'), change }], Shape: [releasable(), { change: (x) => { x.committed.signals = long; } }], Answer: [releasable(), { answer: { ok: false, why: long } }] });
    const lines = await check(s);
    expect([lines.code, lines.stdout.length < 5_000, lines.stdout.includes(cut)]).toEqual([EXIT.notChecked, true, false]);
    const [{ report }] = s.reports();
    expect(report.reasons.length).toBeGreaterThan(5);
    for (const r of report.reasons) expect([r.item, r.text, r.mend].every((x) => x.length <= 1000), r.key.slice(0, 80)).toBe(true);
    const { projects } = await json(s);
    expect(projects.map((x: { why?: string }) => (x.why ?? '').length <= 1000)).toEqual([true, true, true]);
  });
});

describe('the password', () => {
  const everything = (r: { stdout: string; stderr: string }) => r.stdout + r.stderr;

  it('is taken from PGPASSWORD or a file, and handed to the server only', async () => {
    const s = server({ Demo: [releasable()] });
    const connect = vi.fn(async () => s.connection);
    await run(ARGS, world(s, { connect }));
    const file = join(scratch(), 'password');
    writeFileSync(file, 'from a file\n', { mode: 0o600 });
    await run([...ARGS, '--password-file', file, '--port', '5433'], world(s, { connect, env: {} }));
    expect(connect.mock.calls).toEqual([[expect.objectContaining({ host: 'db.example.com', port: 5432, database: 'icd', user: 'checker' }), PASSWORD, undefined], [expect.objectContaining({ port: 5433 }), 'from a file', undefined]]);
  });

  it('is refused as an argument, without saying it again', async () => {
    const s = server({});
    for (const typed of [['--password', PASSWORD], [`--password=${PASSWORD}`], ['-p', PASSWORD], [PASSWORD], [`--json=${PASSWORD}`], [`--${PASSWORD}`], [`--host=${PASSWORD}`, `--pass=${PASSWORD}`]]) {
      const r = await run([...ARGS, ...typed], world(s));
      expect([r.code, everything(r)], typed[0]).toEqual([EXIT.usage, expect.not.stringContaining(PASSWORD)]);
    }
    expect(s.asked).toEqual([]);
  });

  it('is in no output, whatever the server says', async () => {
    for (const e of [new RefusedError(`no entry for ${PASSWORD}`), new UnreachableError(`lost ${PASSWORD}`), new Error(`fault ${PASSWORD}`), Object.assign(new Error(`denied ${PASSWORD}`), { code: '42501', severity: 'ERROR' })]) {
      for (const args of [[], ['--json']]) {
        const r = await check(() => { throw e; }, ...args);
        expect(everything(r)).toContain('[password]');
        expect(everything(r)).not.toContain(PASSWORD);
      }
    }
    const refused = await check(server({ Demo: [releasable(), { answer: { ok: false, why: `odd ${PASSWORD}` } }] }), '--json');
    expect(everything(refused)).not.toContain(PASSWORD);
  });

  it('is missed, and a file that everybody may read is refused', async () => {
    const s = server({});
    for (const PGPASSWORD of [undefined, '']) expect(await run(ARGS, world(s, { env: { PGPASSWORD } }))).toMatchObject({ code: EXIT.usage, stderr: expect.stringContaining('PGPASSWORD') });
    const file = join(scratch(), 'password');
    writeFileSync(file, 'two\nlines\n', { mode: 0o600 });
    expect(await check(s, '--password-file', file)).toMatchObject({ code: EXIT.usage, stderr: expect.stringContaining('in one line') });
    expect(await check(s, '--password-file', join(scratch(), 'none'))).toMatchObject({ code: EXIT.usage, stderr: expect.stringContaining('cannot be read') });
    if (process.platform === 'win32') return;
    writeFileSync(file, 'good');
    chmodSync(file, 0o644);
    expect(await check(s, '--password-file', file)).toMatchObject({ code: EXIT.usage, stderr: expect.stringContaining('chmod 600') });
  });

  it('sends whoever cannot get in to the options of this program', async () => {
    const e = new RefusedError('The database did not accept the password for "checker". Run "ICD Workbench: Connect to Database" to enter it again.');
    expect(await check(() => { throw e; })).toEqual({ code: EXIT.notChecked, stdout: '', stderr: 'The database did not accept the password for "checker". Look at PGPASSWORD or the file of --password-file.\n' });
  });
});

it('says what a command line lacks', async () => {
  const s = server({});
  for (const args of [[], ['--host', 'x', '--database', 'y'], [...ARGS, '--port', '0'], [...ARGS, '--port', 'x'], [...ARGS, '--project', ''], [...ARGS, '--ca', '/no/such/file'], [...ARGS, '--nonsense']]) expect((await run(args, world(s))).code, args.join(' ')).toBe(EXIT.usage);
  expect(await run(['--version'], world(s))).toEqual({ code: 0, stdout: `${version}\nsha256 ${SHA}\n`, stderr: '' });
  expect((await run(['--help'], world(s))).stdout).toContain('The password is never an argument');
});

it('reads nothing of a project that this account may not see', async () => {
  await expect(read(server({}).connection, 'None')).rejects.toBeInstanceOf(NotChecked);
});

/** The sample as it comes, whose checks find errors. */
function sampleWithFaults(): Project { const p = releasable(); return committed({ ...p, signals: p.signals.map((s) => (s.endToEndMs === undefined ? s : { ...s, latencyMs: 1000, endToEndMs: 1 })) }); }
