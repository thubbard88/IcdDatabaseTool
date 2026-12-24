// @vitest-environment node
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMMANDS, HELP, run } from '../src/cli/run';
import { EXIT } from '../src/cli/result';
import { markText, named, namesOf, stored } from '../src/storage/names';
import { loadReadOnly } from '../src/storage/readOnly';
import { baselineDesign, exportProblem } from '../src/webview/lib/baselines';
import { compareDesigns, pendingItems } from '../src/webview/lib/changes';
import { DELIVERY_VERDICT } from '../src/webview/lib/verdict';
import { reportCsv, sortFindings, tally } from '../src/webview/lib/dispositions';
import { impactOf } from '../src/webview/lib/impact';
import { packageFolder, releaseFiles, writeRelease } from '../src/webview/lib/releaseFiles';
import { requirementsCsv } from '../src/webview/lib/requirements';
import { checksum, sha256 } from '../src/webview/lib/sha256';
import { checksOf, deliveriesOf, requirementsOf } from '../src/webview/lib/shared';
import type { Project } from '../src/webview/model/types';
import { fixture, folderOf, held, link, PROJECTS, put, released, scratch } from './cliFolder';

/* Issue #183: the command line tool says what the workbench says, and leaves the data alone. */

const json = async (...args: string[]) => { const r = await run([...args, '--json']); return { ...r, out: JSON.parse(r.stdout) }; };
const projectIn = async (folder: string): Promise<Project> => named((await loadReadOnly(folder))!.project);
const keyed = (p: Project) => { const names = namesOf(p, stored(p)); return (text: string) => markText(names, text); };
const edit = (folder: string, name: string, how: (v: any) => void) => { const v = JSON.parse(readFileSync(join(folder, name), 'utf8')); how(v); writeFileSync(join(folder, name), JSON.stringify(v)); };

afterEach(() => { vi.useRealTimers(); });

describe.each(Object.entries(PROJECTS))('the results for the project "%s"', (_name, make) => {
  it('are those of Checks, Health, Timing, Changes and Requirements', async () => {
    const folder = make();
    const p = await projectIn(folder);
    const key = keyed(p);
    const report = checksOf(p);
    const sorted = sortFindings(report, p.dispositions);

    const v = (await json('validate', folder)).out;
    expect(v.findings.map((f: any) => [f.key, f.level, f.item, f.text]).sort()).toEqual(report.findings.map((f) => [key(f.id), f.level, f.item, f.text]).sort());
    expect(v.unassessed.map((u: any) => [u.item, u.text]).sort()).toEqual(report.unassessed.map((u) => [u.item, u.text]).sort());
    expect(v.passing).toEqual([...report.passing].sort());
    expect(v.summary).toMatchObject(tally(sorted) as object);

    const t = (await json('timing', folder)).out;
    const ds = deliveriesOf(p).signals;
    const mine = t.paths.filter((x: any) => x.receiver);
    expect(mine.map((x: any) => [x.message.id, x.signal.id, x.receiver.name, x.state]).sort()).toEqual(ds.map((d) => [d.message.id, d.signal.id, d.receiver, d.state]).sort());
    for (const x of mine) expect(x.verdict).toBe(x.critical ? DELIVERY_VERDICT[x.state as keyof typeof DELIVERY_VERDICT] : 'N/A');

    const pending = pendingItems(p);
    const d = (await json('diff', folder)).out;
    expect(d.items.map((i: any) => [i.key, i.kind, i.changes.length]).sort()).toEqual(pending.map((i) => [i.key, i.kind, i.changes.length]).sort());
    const reach = impactOf(p, pending);
    const i = (await json('impact', folder)).out;
    expect(i.rows.map((r: any) => [r.device.name, r.signal.id, r.message.id, r.action, r.why]).sort()).toEqual(reach.rows.map((r) => [r.device, r.signalId, r.messageId, r.action, r.why]).sort());

    const files = Object.fromEntries((await json('export', folder)).out.files.map((f: any) => [f.path, f.sha256]));
    expect(files['icd-checks-report.csv']).toBe(sha256(reportCsv(report, sorted)));
    expect(files['generated-requirements.csv']).toBe(sha256(requirementsCsv(p, requirementsOf(p))));
  });

  it('come in one order whatever the order in the files, under keys that a rename leaves alone', async () => {
    const folder = make();
    const before = (await json('validate', folder)).out;
    const p = (await loadReadOnly(folder))!.project;
    const turned = folderOf({ ...p, messages: [...p.messages].reverse(), signals: [...p.signals].reverse(), realizations: [...p.realizations].reverse() });
    const after = (await json('validate', turned)).out;
    // The history has a finding of its own about files that were changed by hand.
    const keys = (x: any) => x.findings.map((f: any) => f.key).filter((k: string) => !k.startsWith('history:'));
    expect(keys(after)).toEqual(keys(before));
    expect(after.paths.map((x: any) => x.key)).toEqual(before.paths.map((x: any) => x.key));
  });
});

describe('keys', () => {
  it('hold permanent IDs, so that they stay when a device and a bus are renamed', async () => {
    const folder = PROJECTS.sample();
    const keys = async () => { const { out } = await json('validate', folder); return [out.findings, out.unassessed, out.paths].map((xs) => xs.map((x: any) => x.key)); };
    const before = await keys();
    for (const list of before) expect(new Set(list).size).toBe(list.length);
    edit(folder, 'devices.json', (v) => { v.find((d: any) => d.name === 'EICAS').name = 'CAS-9'; });
    edit(folder, 'buses.json', (v) => { v.find((b: any) => b.name === 'RS422-M1').name = 'SERIAL-7'; });
    expect(await keys()).toEqual(before);
    const { out } = await json('validate', folder);
    const f = out.findings.find((x: any) => x.rule === 'routing-undelivered');
    expect(f.text).toContain('CAS-9');
    expect(f.records).toContainEqual({ kind: 'device', id: 'ICD-DEV-0003' });
  });

  it('are the ones a decision is stored under', async () => {
    const folder = PROJECTS.sample();
    const { out } = await json('validate', folder);
    const f = out.findings.find((x: any) => x.key === 'lone-device:{ICD-BUS-0004}');
    const p = await projectIn(folder);
    const mark = keyed(p);
    const own = checksOf(p).findings.find((x) => x.rule === 'lone-device')!;
    edit(folder, 'project.json', (v) => { v.dispositions = [{ finding: f.key, item: mark(own.item), text: mark(own.text), evidence: mark(own.evidence), reason: 'A test bench', reviewer: 'Somebody Else', date: '2026-01-01' }]; });
    const r = await json('validate', folder);
    expect(r.out.findings.find((x: any) => x.key === f.key)).toMatchObject({ status: 'accepted', reason: 'A test bench' });
    expect(r.stdout).not.toContain('Somebody Else');
  });
});

describe('the exit code', () => {
  it('tells failing checks from critical paths that nobody can judge, and goes by --fail-on', async () => {
    const folder = PROJECTS.sample();
    const code = async (at: string, failOn?: string, command = 'validate') => (await run([command, at, ...(failOn ? ['--fail-on', failOn] : [])])).code;
    expect(await code(folder)).toBe(EXIT.failing);
    expect(await code(folder, 'unassessed')).toBe(EXIT.unassessed);
    expect(await code(folder, 'unassessed', 'timing')).toBe(EXIT.unassessed);
    expect(await code(folder, 'estimated')).toBe(EXIT.unassessed);
    expect(await code(folder, 'unassessed,error')).toBe(EXIT.failing);
    expect(await code(folder, 'rule:lone-device')).toBe(EXIT.failing);
    expect(await code(folder, 'rule:overlap')).toBe(EXIT.ok);
    expect(await code(folder, 'none')).toBe(EXIT.ok);
    expect(await code(folder, 'change', 'diff')).toBe(EXIT.failing);
    expect(await code(folder, undefined, 'diff')).toBe(EXIT.ok);
    expect(await code(folder, 'eror')).toBe(EXIT.usage);
    expect(await code(folder, 'none,error')).toBe(EXIT.usage);
  });

  it('is that of a critical path when a signal with a limit goes to nobody', async () => {
    const p = PROJECTS.released();
    edit(p, 'routing.json', (v) => { for (const roles of Object.values<any>(v)) for (const [d, r] of Object.entries(roles)) if (r === 'S') delete roles[d]; });
    const r = await json('timing', p);
    expect(r.code).toBe(EXIT.unassessed);
    expect(r.out.paths[0]).toMatchObject({ receiver: null, verdict: 'Unassessed' });
  });

  it('is another one for a command that is not written correctly', async () => {
    const folder = PROJECTS.sample();
    for (const args of [[], ['check', folder], ['toString', folder], ['validate'], ['validate', folder, folder], ['validate', folder, '--frm', 'x'], ['validate', folder, '--baseline', '9.9'], ['release', 'verify', folder], ['generate', folder, '--lang', 'rust'], ['generate', folder, '--bus', 'CAN-Z'], ['export', folder, '--without', 'pin'], ['export', folder, '--replace']]) expect((await run(args)).code, args.join(' ')).toBe(EXIT.usage);
    const { out } = await json('validate', folder, '--baseline', '9.9');
    expect(out).toMatchObject({ exitCode: 2, outcome: 'usage', command: 'validate', error: expect.stringContaining('"2.3"') });
  });

  it('is that of a fault when the tool itself breaks', async () => {
    const before = COMMANDS.validate.run;
    COMMANDS.validate.run = async () => { throw new TypeError('broken'); };
    try {
      expect(await json('validate', 'x')).toMatchObject({ code: EXIT.fault, out: { outcome: 'fault', error: expect.stringContaining('broken') } });
    } finally { COMMANDS.validate.run = before; }
  });
});

describe('data that cannot be used', () => {
  const refused = async (folder: string, why: RegExp) => {
    const before = existsSync(folder) ? held(folder) : undefined;
    for (const args of [['validate', folder], ['timing', folder], ['diff', folder], ['impact', folder], ['generate', folder], ['export', folder], ['release', 'verify', folder, '--project', folder], ['diff', PROJECTS.sample(), '--against', folder]]) {
      const r = await json(...args);
      expect([r.code, r.out.outcome], args.join(' ')).toEqual([EXIT.invalid, 'invalid']);
      expect(r.out.error).toMatch(why);
    }
    expect(existsSync(folder) ? held(folder) : undefined).toEqual(before);
  };
  it('is refused when it is missing', async () => {
    await refused(join(scratch(), 'nowhere'), /holds no ICD project/);
    await refused(scratch(), /holds no ICD project/);
    const folder = PROJECTS.sample();
    rmSync(join(folder, 'buses.json'));
    await refused(folder, /buses\.json is missing/);
  });
  it('is refused when it is damaged', async () => {
    const folder = PROJECTS.sample();
    edit(folder, 'signals.json', (v) => { v[0].rateHz = 'fast'; });
    await refused(folder, /signals\.json at \[0\]\.rateHz/);
    writeFileSync(join(folder, 'signals.json'), '[{');
    await refused(folder, /signals\.json is not valid JSON/);
  });
  it('is refused when a newer version wrote it', async () => {
    const folder = PROJECTS.sample();
    edit(folder, 'project.json', (v) => { v.formatVersion = 99; });
    await refused(folder, /format 99, written by a newer version/);
  });
  it('is refused, and not repaired, when a save was interrupted', async () => {
    const folder = PROJECTS.sample();
    const text = readFileSync(join(folder, 'signals.json'), 'utf8');
    put(folder, { '.icd-journal.json': JSON.stringify({ format: 1, direction: 'forward', files: { 'signals.json': { before: 'x', after: text } } }) });
    const before = held(folder);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    let answered = false;
    const asked = json('validate', folder).finally(() => { answered = true; });
    // Until it answers and not a number of times: how long the reading takes depends on the machine.
    while (!answered) { await new Promise((done) => setImmediate(done)); await vi.advanceTimersByTimeAsync(100); }
    expect(await asked).toMatchObject({ code: EXIT.invalid, out: { error: expect.stringContaining('interrupted') } });
    expect(held(folder)).toEqual(before);
  });
  it('is waited for while a save is under way', async () => {
    const folder = PROJECTS.sample();
    put(folder, { '.icd-journal.json': '{"format":1,"files":{}}' });
    setTimeout(() => rmSync(join(folder, '.icd-journal.json')), 150);
    expect((await run(['validate', folder, '--fail-on', 'none'])).code).toBe(EXIT.ok);
  });
});

describe('a baseline', () => {
  it('is another version than the working copy, and nothing of that gets into it', async () => {
    const folder = PROJECTS.released();
    const [work, base] = [(await json('timing', folder)).out, (await json('timing', folder, '--baseline', '2.4')).out];
    const limit = (x: any) => x.paths.find((y: any) => y.signal.id === 'ICD-SIG-0611').limitMs;
    expect([limit(work), limit(base)]).toEqual([5, 40]);
    expect(base.project.version).toMatch(/^baseline 2\.4/);
    const b = (await projectIn(folder)).baselines[0];
    const v = (await json('validate', folder, '--baseline', '2.4')).out;
    expect(v.summary).toMatchObject({ errors: b.validation!.errors, warnings: b.validation!.warnings, unassessed: b.validation!.unassessed });
  });

  it('is compared by name with the working copy and another baseline', async () => {
    const folder = PROJECTS.released();
    const p = await projectIn(folder);
    const now = (await json('diff', folder, '--from', '2.4')).out;
    expect(now.items.map((i: any) => i.key)).toEqual(['signals/ICD-SIG-0611']);
    expect(now.items.map((i: any) => i.key)).toEqual(compareDesigns(baselineDesign(p, '2.4')!, p).map((i) => i.key));
    expect(now.items[0].changes).toEqual([{ path: ['signals', 'ICD-SIG-0611', 'endToEndMs'], nature: 'Rate and timing', before: 40, after: 5 }]);
    expect((await json('diff', folder, '--from', '2.4', '--to', '2.4')).out.items).toEqual([]);
  });

  it('that was altered, or whose content was not kept, is refused', async () => {
    const folder = PROJECTS.released();
    expect((await json('export', folder, '--baseline', '2.3')).code).toBe(EXIT.invalid);
    expect((await json('validate', folder, '--baseline', '2.2'))).toMatchObject({ code: EXIT.invalid, out: { error: expect.stringContaining('before baselines kept their content') } });
    const p = released();
    const spoilt = folderOf({ ...p, baselines: p.baselines.map((b, i) => (i ? b : { ...b, snapshot: { ...b.snapshot!, connectors: [] } })) });
    for (const args of [['validate', spoilt, '--baseline', '2.4'], ['diff', spoilt, '--from', '2.4'], ['generate', spoilt, '--baseline', '2.4'], ['export', spoilt, '--baseline', '2.4']]) expect(await json(...args)).toMatchObject({ code: EXIT.invalid, out: { error: expect.stringContaining('altered since release') } });
  });
});

describe('another folder', () => {
  it('is compared with, as the base branch of a pull request is', async () => {
    const [base, head] = [PROJECTS.released(), PROJECTS.released()];
    expect((await json('diff', head, '--against', base)).out.items).toEqual([]);
    edit(head, 'devices.json', (v) => { v.find((d: any) => d.name === 'EICAS').name = 'CAS-9'; });
    edit(head, 'signals.json', (v) => { v.find((s: any) => s.id === 'ICD-SIG-0612').rateHz = 10; });
    const { out } = await json('diff', head, '--against', base);
    expect(out.items.map((i: any) => i.key)).toEqual(['devices/ICD-DEV-0003', 'signals/ICD-SIG-0612']);
    expect((await json('diff', head, '--against', base, '--from', '2.4')).out.items.map((i: any) => i.key)).toEqual(['devices/ICD-DEV-0003', 'signals/ICD-SIG-0611', 'signals/ICD-SIG-0612']);
    const reach = (await json('impact', head, '--against', base)).out;
    // One device under its new name, not one gone and one new.
    expect(reach.rows.some((r: any) => r.device.name === 'EICAS')).toBe(false);
    expect(reach.rows.filter((r: any) => r.device.id === 'ICD-DEV-0003').length).toBeGreaterThan(0);
    expect(reach.rows.every((r: any) => r.route === 'Retained')).toBe(true);
  });
});

describe('files', () => {
  it('are never written to a data folder, whatever way leads there', async () => {
    const folder = PROJECTS.released();
    const elsewhere = scratch();
    link(folder, join(elsewhere, 'link'));
    const before = held(folder);
    for (const out of [folder, join(folder, 'new', 'deeper'), join(elsewhere, 'link'), join(elsewhere, 'link', 'x')]) for (const args of [['generate', folder], ['export', folder], ['export', folder, '--baseline', '2.4']]) expect((await run([...args, '--out', out, '--replace'])).code, out).toBe(EXIT.usage);
    // The folder of the package itself is the link.
    const b = (await projectIn(folder)).baselines[0];
    link(folder, join(elsewhere, packageFolder(b)));
    expect((await run(['export', folder, '--baseline', '2.4', '--out', elsewhere])).code).toBe(EXIT.usage);
    expect(held(folder)).toEqual(before);
    expect(readdirSync(elsewhere).sort()).toEqual([packageFolder(b), 'link'].sort());
  });

  it('of a release are those that Prepare a release writes', async () => {
    const folder = PROJECTS.released();
    const b = (await projectIn(folder)).baselines[0];
    const wanted = new Map<string, Uint8Array>();
    await writeRelease(b, releaseFiles(b, 'values'), [], {}, async (path, content) => { wanted.set(path, content); return { outcome: 'saved' }; }, () => {});
    const out = scratch();
    expect((await run(['export', folder, '--baseline', '2.4', '--out', out])).code).toBe(EXIT.ok);
    const files = held(join(out, packageFolder(b)));
    expect(Object.keys(files).filter((n) => n.endsWith(':')).sort()).toEqual([...wanted.keys()].map((n) => `${n}:`).sort());
    for (const [path, content] of wanted) expect(files[`${path}:`], path).toBe(Buffer.from(content).toString('base64'));
    // And the headers alone.
    const headers = (await json('generate', folder, '--baseline', '2.4')).out.headers.filter((h: any) => h.ready);
    expect(headers.length).toBeGreaterThan(0);
    for (const h of headers) expect(h.sha256, h.path).toBe(sha256(wanted.get(`headers/${h.path}`)!));
  });

  it('that are there with other content stay, unless --replace is given', async () => {
    const [folder, out] = [PROJECTS.sample(), scratch()];
    const args = ['generate', folder, '--bus', 'ANA-SPL', '--lang', 'c', '--out', out];
    expect((await json(...args)).out.headers).toMatchObject([{ path: 'icd_ana_spl.h', state: 'written' }]);
    expect((await json(...args)).out.headers).toMatchObject([{ state: 'unchanged' }]);
    writeFileSync(join(out, 'icd_ana_spl.h'), 'mine');
    expect(await json(...args)).toMatchObject({ code: EXIT.fault, out: { headers: [{ state: 'failed', reason: expect.stringContaining('not replaced') }] } });
    expect(readFileSync(join(out, 'icd_ana_spl.h'), 'utf8')).toBe('mine');
    expect((await json(...args, '--replace')).out.headers).toMatchObject([{ state: 'written' }]);
  });

  it('that are not ready are held back, or marked as a draft when asked for', async () => {
    const [folder, out] = [PROJECTS.sample(), scratch()];
    const args = ['generate', folder, '--bus', 'CAN-A', '--lang', 'c', '--out', out];
    expect(await json(...args)).toMatchObject({ code: EXIT.failing, out: { headers: [{ ready: false, state: 'skipped', reasons: expect.arrayContaining([expect.stringContaining('ICD-PHY-0303-F1')]) }] } });
    expect(readdirSync(out)).toEqual([]);
    expect((await run([...args, '--drafts'])).code).toBe(EXIT.failing);
    expect(readFileSync(join(out, 'icd_can_a.h'), 'utf8')).toMatch(/^\/\*\n \* INCOMPLETE\. NOT FOR INTEGRATION\./);
  });
});

describe('release verify', () => {
  const exported = async () => {
    const folder = PROJECTS.released();
    const out = scratch();
    await run(['export', folder, '--baseline', '2.4', '--out', out]);
    const release = join(out, readdirSync(out)[0]);
    const manifest = join(release, 'release-manifest.csv');
    const check = async (...more: string[]) => { const r = await json('release', 'verify', release, '--project', folder, ...more); return { ...r, keys: (r.out.findings ?? []).map((f: any) => f.key) }; };
    return { folder, release, manifest, check, pins: join(release, 'icd-pins-2.4.csv') };
  };
  it('finds nothing wrong with a release as it was exported, with either kind of struct', async () => {
    const x = await exported();
    expect(await x.check()).toMatchObject({ code: EXIT.ok, keys: [] });
    const out = scratch();
    await run(['export', x.folder, '--baseline', '2.4', '--members', 'raw', '--without', 'pins', '--out', out]);
    const r = await json('release', 'verify', join(out, readdirSync(out)[0]), '--project', x.folder);
    expect(r).toMatchObject({ code: EXIT.ok, out: { findings: [], summary: { omitted: expect.any(Number) } } });
    expect(r.out.files.find((f: any) => f.path === 'icd-pins-2.4.csv')).toMatchObject({ state: 'left out', reason: 'Not selected' });
  });
  it('makes wire codecs again with whatever options they were exported', async () => {
    const p = released();
    const [last, ...before] = p.baselines;
    const snapshot = structuredClone(last.snapshot!);
    const can = snapshot.realizations.find((r) => r.id === 'ICD-PHY-0301')!;
    Object.assign(can.frames[0].layout!, { byteOrder: 'little', bitNumbering: 'lsb0' });
    snapshot.realizations = snapshot.realizations.filter((r) => r.bus !== can.bus || r === can);
    const b = { ...last, snapshot, checksum: checksum(snapshot) };
    const folder = folderOf({ ...p, baselines: [b, ...before] });
    for (const options of [{ outOfRange: 'refuse', label: 'sent' }, { outOfRange: 'clip', label: 'number' }] as const) {
      const release = scratch();
      await writeRelease(b, releaseFiles(b, 'values', options), [], {}, async (path, content) => { put(release, { [path]: content }); return { outcome: 'saved' }; }, () => {});
      expect(existsSync(join(release, 'codecs/icd_can_a_codec.c'))).toBe(true);
      expect(await json('release', 'verify', release, '--project', folder)).toMatchObject({ code: EXIT.ok, out: { findings: [] } });
      const source = join(release, 'codecs/icd_can_a_codec.c');
      const [old, other] = [readFileSync(source, 'utf8'), `${readFileSync(source, 'utf8')} `];
      const manifest = join(release, 'release-manifest.csv');
      writeFileSync(source, other);
      writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(sha256(old), sha256(other)));
      expect((await json('release', 'verify', release, '--project', folder)).out.findings.map((f: any) => f.key)).toEqual(['release-not-reproduced:codecs/icd_can_a_codec.c']);
    }
  });
  it('finds a file that was changed, is gone, or was put there', async () => {
    const x = await exported();
    writeFileSync(x.pins, `${readFileSync(x.pins, 'utf8')} `);
    expect(await x.check()).toMatchObject({ code: EXIT.failing, keys: ['release-changed:icd-pins-2.4.csv'] });
    rmSync(x.pins);
    expect((await x.check()).keys).toEqual(['release-missing:icd-pins-2.4.csv']);
    put(x.release, { 'headers/extra.h': 'x' });
    expect((await x.check()).keys).toEqual(['release-missing:icd-pins-2.4.csv', 'release-unlisted:headers/extra.h']);
    link(scratch(), x.pins);
    expect((await x.check()).keys).toEqual(['release-link:icd-pins-2.4.csv', 'release-unlisted:headers/extra.h']);
  });
  it('warns when the file and its line in the manifest were changed together', async () => {
    const x = await exported();
    const old = sha256(readFileSync(x.pins));
    writeFileSync(x.pins, 'other pins');
    writeFileSync(x.manifest, readFileSync(x.manifest, 'utf8').replace(old, sha256('other pins')));
    expect(await x.check()).toMatchObject({ code: EXIT.ok, keys: ['release-not-reproduced:icd-pins-2.4.csv'] });
    expect((await x.check('--fail-on', 'error,warning')).code).toBe(EXIT.failing);
  });
  it('finds a manifest that was changed, or is of something else', async () => {
    const x = await exported();
    const text = readFileSync(x.manifest, 'utf8');
    const write = (how: (t: string) => string) => writeFileSync(x.manifest, how(text));
    write((t) => t.replace(/# Revision,[^\r]*/, '# Revision,r7'));
    expect((await x.check()).keys).toEqual(['release-identity:Revision']);
    write((t) => t.replace(/icd-pins[^\r]*\r\n/, ''));
    expect((await x.check()).keys).toEqual(['release-unlisted:icd-pins-2.4.csv', 'release-not-mentioned:icd-pins-2.4.csv'].sort((a, b) => (a.includes('unlisted') ? -1 : b.includes('unlisted') ? 1 : 0)));
    write((t) => t.replace(/# Baseline,[^\r]*/, '# Baseline,9.9'));
    expect((await x.check()).keys).toEqual(['release-baseline:release']);
    write((t) => `${t}../../secret,included,00,\r\n`);
    expect((await x.check()).keys).toEqual(['release-missing:../../secret']);
    write(() => 'nothing');
    expect((await x.check()).code).toBe(EXIT.invalid);
    rmSync(x.manifest);
    expect(await x.check()).toMatchObject({ code: EXIT.invalid, out: { error: expect.stringContaining('not a complete release') } });
  });
  it('finds a baseline that was altered since', async () => {
    const x = await exported();
    const p = released();
    const spoilt = { ...p.baselines[0], snapshot: { ...p.baselines[0].snapshot!, connectors: [] } };
    expect(exportProblem(spoilt)).toBeTruthy();
    const r = await json('release', 'verify', x.release, '--project', folderOf({ ...p, baselines: [spoilt, ...p.baselines.slice(1)] }));
    expect(r.out.findings.map((f: any) => f.key)).toEqual(['release-baseline-altered:release']);
  });
});

describe('docs/cli.md', () => {
  const docs = readFileSync('docs/cli.md', 'utf8');
  it('names every option, exit code and class', () => {
    for (const [name, c] of Object.entries(COMMANDS)) {
      expect(docs, name).toContain(`icd-workbench ${c.usage}`);
      expect(HELP).toContain(c.usage);
      for (const x of Object.keys(c.classes)) expect(docs, `${name} ${x}`).toContain(`\`${x}\``);
    }
    for (const code of Object.values(EXIT)) expect(docs).toMatch(new RegExp(`^\\| ${code} \\|`, 'm'));
  });
  it('names every field of the JSON', async () => {
    const folder = PROJECTS.released();
    const out = scratch();
    await run(['export', folder, '--baseline', '2.4', '--out', out]);
    const release = join(out, readdirSync(out)[0]);
    put(release, { 'x.txt': 'x' });
    const fields = new Set<string>();
    // What is below a value of the project itself is described in data-format.md, and counts go by verdict.
    const walk = (v: unknown): void => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (!/^(Verified|Failed|Estimated|Unassessed|N\/A)$/.test(k)) fields.add(k); if (k !== 'before' && k !== 'after') walk(x); } };
    for (const args of [['validate', PROJECTS.sample()], ['timing', PROJECTS.sample()], ['diff', PROJECTS.sample()], ['impact', PROJECTS.sample()], ['generate', PROJECTS.sample()], ['export', folder, '--baseline', '2.4'], ['release', 'verify', release, '--project', folder], ['validate', 'nowhere']]) walk((await json(...args)).out);
    expect([...fields].filter((f) => !docs.includes(`\`${f}\``))).toEqual([]);
  });
});

it('leaves an older folder in the form it has', async () => {
  const folder = fixture('format1/sample');
  const before = held(folder);
  await run(['validate', folder]);
  await run(['export', folder, '--out', scratch()]);
  expect(held(folder)).toEqual(before);
});
